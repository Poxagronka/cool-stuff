"""The ssrf guard on the fetch side, driven offline.

Nothing here talks to the network: literal addresses need no dns, and the one
hostname that appears has its resolution stubbed.
"""

import asyncio
import ipaddress

import httpx
import pytest

from tglinks import enrich

PRIVATE = [
    "http://127.0.0.1/",
    "http://127.0.0.1:8443/admin",
    "http://[::1]/admin",
    "http://[::ffff:127.0.0.1]/admin",
    "http://192.168.1.14/router",
    "http://10.0.0.5:9200/_cat/indices",
    "http://169.254.169.254/latest/meta-data/",
    "http://[fd00::1]/",
    "http://0.0.0.0:8000/",
]

NOT_HTTP = [
    "file:///etc/passwd",
    "ftp://192.0.2.10/pub",
    "gopher://192.0.2.10:70/_x",
    "data:text/html,<title>hi</title>",
]


def run(coro):
    return asyncio.run(coro)


def guarded_client(handler):
    """The client enrich builds, with the calls landing in handler instead."""
    return httpx.AsyncClient(
        follow_redirects=True,
        max_redirects=enrich.MAX_HOPS,
        transport=enrich.GuardedTransport(httpx.MockTransport(handler)),
    )


@pytest.mark.parametrize("url", PRIVATE)
def test_an_address_inside_the_network_is_refused(url):
    with pytest.raises(enrich.BlockedURL):
        run(enrich.check_url(url))


@pytest.mark.parametrize("url", NOT_HTTP)
def test_only_http_and_https_are_allowed(url):
    with pytest.raises(enrich.BlockedURL):
        run(enrich.check_url(url))


def test_a_public_address_goes_through():
    run(enrich.check_url("http://93.184.216.34/index.html"))


def test_nothing_reaches_a_private_target():
    seen = []

    def handler(request):
        seen.append(str(request.url))
        return httpx.Response(200, text="<html></html>")

    async def go():
        async with guarded_client(handler) as client:
            return await client.get("http://127.0.0.1:8443/admin")

    with pytest.raises(enrich.BlockedURL):
        run(go())
    assert seen == []


def stub_dns(monkeypatch, table):
    async def fake(host):
        # a literal address resolves to itself, same as getaddrinfo would
        return [ipaddress.ip_address(addr) for addr in table.get(host, [host])]

    monkeypatch.setattr(enrich, "_resolve", fake)


def test_a_hostname_pointing_at_loopback_is_refused(monkeypatch):
    stub_dns(monkeypatch, {"lab.example.com": ["127.0.0.1"]})
    with pytest.raises(enrich.BlockedURL):
        run(enrich.check_url("https://lab.example.com/admin"))


def test_a_public_host_cannot_redirect_into_the_network(monkeypatch):
    stub_dns(monkeypatch, {"short.example.com": ["93.184.216.34"]})
    seen = []

    def handler(request):
        seen.append(str(request.url))
        return httpx.Response(302, headers={"location": "http://169.254.169.254/latest/"})

    async def go():
        async with guarded_client(handler) as client:
            return await client.get("https://short.example.com/x")

    with pytest.raises(enrich.BlockedURL):
        run(go())
    # the first hop was allowed, the metadata service was never asked
    assert seen == ["https://short.example.com/x"]


def test_a_redirect_between_public_hosts_still_works(monkeypatch):
    stub_dns(monkeypatch, {
        "short.example.com": ["93.184.216.34"],
        "arcteryx.example.com": ["93.184.216.35"],
    })

    def handler(request):
        if request.url.host == "short.example.com":
            return httpx.Response(302, headers={"location": "https://arcteryx.example.com/beta"})
        return httpx.Response(200, text="<html><title>Beta LT</title></html>")

    async def go():
        async with guarded_client(handler) as client:
            return await client.get("https://short.example.com/x")

    assert "Beta LT" in run(go()).text


def test_a_blocked_link_degrades_like_a_dead_one():
    """enrich must hand back the same empty Meta an unreachable url gives."""
    meta = run(enrich.enrich("http://127.0.0.1:8443/admin"))
    assert not meta.ok()
    assert meta.http_status == 0
    assert meta.url == "http://127.0.0.1:8443/admin"


# ---------- which address a read page is filed under ----------


def page(url, og="", landed="", title="Shoe"):
    return enrich.Meta(url=url, title=title, landed=landed, fields={"og:url": og} if og else {})


SHOP = "https://shop.example"


@pytest.mark.parametrize("url, og", [
    (f"{SHOP}/p?variant=2", f"{SHOP}/p"),             # another variant
    (f"{SHOP}/p/blue-shoe", f"{SHOP}/p/red-shoe"),    # another product
    (f"{SHOP}/p/blue-shoe", f"{SHOP}/collections/all"),
    (f"{SHOP}/p", f"{SHOP}/?utm_source=x"),           # the root behind a tracker
    (f"{SHOP}/p", f"{SHOP}/en"),
])
def test_a_declared_address_of_something_else_is_not_believed(url, og):
    assert enrich.final_url(url, page(url, og)) == url


@pytest.mark.parametrize("url, og", [
    (f"{SHOP}/collections/new/products/shoe", f"{SHOP}/products/shoe"),
    (f"{SHOP}/p/shoe-1234567.html?utm_source=x", f"{SHOP}/p/1234567"),
    (f"{SHOP}/p/shoe?variant=2", f"{SHOP}/p/shoe?variant=2"),
    (f"{SHOP}/p/shoe", "https://www.shop.example/p/shoe"),
])
def test_a_declared_address_of_the_same_thing_is_taken(url, og):
    assert enrich.final_url(url, page(url, og)) == og


def test_a_short_link_is_filed_under_the_product_it_leads_to():
    short = "https://short.example/x"
    landed = f"{SHOP}/c/new/p/shoe?utm_source=x&variant=2"
    assert enrich.final_url(short, page(short, landed=landed)) == f"{SHOP}/c/new/p/shoe?variant=2"
    # and the page there may still name a cleaner address of itself
    og = f"{SHOP}/p/shoe?variant=2"
    assert enrich.final_url(short, page(short, og, landed)) == og


@pytest.mark.parametrize("landed", [
    f"{SHOP}/", f"{SHOP}/?utm_source=dead", f"{SHOP}/en-pl",
    "https://www.tiktok.com/?_r=1",   # every dead tiktok ends here
    f"{SHOP}/account/login?next=/p/shoe", "https://accounts.google.com/v3/signin/identifier",
    "https://consent.google.com/m?continue=x", f"{SHOP}/404", f"{SHOP}/password",
    "",
])
def test_a_redirect_to_no_particular_page_leaves_the_posted_address(landed):
    short = "https://short.example/x"
    assert enrich.final_url(short, page(short, landed=landed)) == short


@pytest.mark.parametrize("inside", ["https://host:port/x", "https://"])
def test_a_redirect_to_a_broken_address_leaves_the_posted_one(inside):
    """Two of these would share the empty address, and the second note would fold into the first."""
    short = "https://bit.ly/x"
    landed = f"https://big.example/click/away?url={inside}"
    assert enrich.final_url(short, page(short, landed=landed)) == short


def test_a_challenge_page_says_nothing_about_the_destination():
    short = "https://short.example/x"
    meta = page(short, landed=f"{SHOP}/p/shoe", title="Just a moment...")
    assert enrich.final_url(short, meta) == short


@pytest.mark.parametrize("landed", [
    "https://eu.shop.example/en-de/p/shoe",   # moved to the server's country
    "https://shop.pl/p/shoe",
    f"{SHOP}/collections/all",                # sold out, sent to the shelf
])
def test_a_shop_moving_the_reader_about_is_not_a_short_link(landed):
    url = f"{SHOP}/p/shoe"
    assert enrich.final_url(url, page(url, landed=landed)) == url


# ---------- the two cheap tiers ----------


def ladder(monkeypatch, chrome, crawlers):
    async def nothing(*_):
        return None

    monkeypatch.setattr(enrich, "tier_site", nothing)
    monkeypatch.setattr(enrich, "tier_impersonate", nothing)
    monkeypatch.setattr(enrich, "tier_chrome", chrome)
    monkeypatch.setattr(enrich, "tier_crawlers", crawlers)
    return run(asyncio.wait_for(enrich.enrich(f"{SHOP}/p"), 1))


def test_the_first_good_answer_does_not_wait_for_the_other_tier(monkeypatch):
    dropped = []

    async def quick(client, url):
        return enrich.Meta(url=url, title="Shoe", tier="chrome")

    async def stuck(client, url):
        try:
            await asyncio.sleep(30)
        except asyncio.CancelledError:
            dropped.append(url)
            raise

    assert ladder(monkeypatch, quick, stuck).tier == "chrome"
    assert ladder(monkeypatch, stuck, quick).title == "Shoe"
    assert len(dropped) == 2


def test_a_useless_or_failed_answer_still_waits_for_the_other_tier(monkeypatch):
    async def refused(client, url):
        return enrich.Meta(url=url, http_status=403)

    async def broken(client, url):
        raise ValueError("bad charset")

    async def late(client, url):
        await asyncio.sleep(0.01)
        return enrich.Meta(url=url, title="Shoe")

    async def nothing(client, url):
        return None

    assert ladder(monkeypatch, refused, late).title == "Shoe"
    assert ladder(monkeypatch, broken, late).title == "Shoe"
    assert ladder(monkeypatch, refused, nothing).http_status == 403


def test_a_host_that_hangs_is_not_asked_by_every_crawler():
    asked = []

    def handler(request):
        asked.append(request.headers["user-agent"])
        raise httpx.ReadTimeout("silence")

    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await enrich.tier_crawlers(client, f"{SHOP}/p")

    assert run(go()) is None
    assert len(asked) == 1


@pytest.mark.parametrize("og", ["https://shop.example:undefined/p/1", "https://[cdn]/p"])
def test_a_declared_address_that_cannot_be_read_is_not_there(og):
    for url in (f"{SHOP}/p/1", SHOP):
        assert enrich.final_url(url, page(url, og)) == url
