"""Metadata enrichment ladder. Everything here is free: no proxies, no paid api.

tier 0  telegram's own link preview, if the message carried one
tier 1  oembed for the sites that offer it
tier 2  plain fetch with a full chrome header set, aborted at </head>
tier 3  social-crawler user agents, tried in order
tier 4  curl_cffi tls impersonation

Tier 5 (headless browser) and tier 6 (paid unlocker) are deliberately absent:
they cost money or a lot of cpu, and cover only a few percent of links.
"""

import asyncio
import html
import ipaddress
import re
import socket
from dataclasses import dataclass, field
from urllib.parse import parse_qsl, quote, urljoin, urlsplit

import httpx
from selectolax.parser import HTMLParser

from . import canon, pagetext, sites
from .config import HTTP_TIMEOUT

ALLOWED_SCHEMES = ("http", "https")
REDIRECT_CODES = (301, 302, 303, 307, 308)
MAX_HOPS = 5


class BlockedURL(httpx.TransportError):
    """A url that points somewhere inside our own network.

    It subclasses httpx's transport error on purpose: as far as the ladder is
    concerned a blocked link is simply unreachable, and every tier already
    knows how to degrade on that. Nothing new has to be caught anywhere.
    """


def _is_internal(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    # ::ffff:127.0.0.1 is the same machine wearing a v6 hat, so unwrap first
    mapped = getattr(ip, "ipv4_mapped", None)
    if mapped is not None:
        ip = mapped
    return (
        ip.is_private  # covers rfc1918, unique-local fc00::/7 and 169.254/16
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
    )


async def _resolve(host: str) -> list[ipaddress.IPv4Address | ipaddress.IPv6Address]:
    """Addresses behind a hostname, without stalling the loop on dns."""
    loop = asyncio.get_running_loop()
    infos = await loop.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    # a v6 tuple can carry a zone suffix, and ip_address will not take one
    return [ipaddress.ip_address(info[4][0].split("%")[0]) for info in infos]


async def check_url(url: str) -> None:
    """Refuse anything that is not a public http(s) destination.

    Saved messages carry whatever the owner sent themselves, including links
    to the box this runs on. Fetching those would hand an internal page to the
    triage model, so the check has to sit on the resolved address rather than
    on the hostname: a public name can point at 127.0.0.1 just as easily.
    """
    parts = urlsplit(url)
    if parts.scheme.lower() not in ALLOWED_SCHEMES:
        raise BlockedURL(f"scheme not allowed: {url}")
    host = parts.hostname or ""
    if not host:
        raise BlockedURL(f"no host to resolve: {url}")
    try:
        addrs = await _resolve(host)
    except (OSError, UnicodeError, ValueError) as exc:
        raise BlockedURL(f"cannot resolve {host}") from exc
    # every answer has to be public: one internal address in the set is enough
    # for a resolver to hand it out on the next lookup
    if not addrs or any(_is_internal(addr) for addr in addrs):
        raise BlockedURL(f"internal address behind {host}")


class GuardedTransport(httpx.AsyncBaseTransport):
    """Checks the target of every request the client sends.

    httpx runs each redirect hop back through the transport, so sitting here
    means the whole chain is covered and no caller has to remember anything.
    """

    def __init__(self, inner: httpx.AsyncBaseTransport | None = None) -> None:
        self._inner = inner or httpx.AsyncHTTPTransport()

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        await check_url(str(request.url))
        return await self._inner.handle_async_request(request)

    async def aclose(self) -> None:
        await self._inner.aclose()


async def _cffi_get(session, url: str):
    """curl_cffi with the redirect chain walked by hand, one check per hop."""
    for _ in range(MAX_HOPS):
        await check_url(url)
        resp = await session.get(
            url, impersonate="chrome", timeout=HTTP_TIMEOUT, allow_redirects=False
        )
        location = resp.headers.get("location")
        if resp.status_code not in REDIRECT_CODES or not location:
            return resp
        url = urljoin(url, location)
    return None

CHROME_HEADERS = {
    "user-agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36"
    ),
    "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,*/*;q=0.8",
    "accept-language": "en-US,en;q=0.9,ru;q=0.8",
    # no br or zstd: httpx cannot decompress either without extra packages,
    # and the server takes us at our word — the body comes back as binary mush
    # that parses into empty metadata
    "accept-encoding": "gzip, deflate",
    "sec-ch-ua": '"Chromium";v="146", "Google Chrome";v="146", "Not?A_Brand";v="24"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"macOS"',
    "sec-fetch-dest": "document",
    "sec-fetch-mode": "navigate",
    "sec-fetch-site": "none",
    "sec-fetch-user": "?1",
    "upgrade-insecure-requests": "1",
}

# no single agent covers everything; whatsapp is the widest, so it leads
CRAWLER_AGENTS = [
    "WhatsApp/2.23.20.0",
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "Twitterbot/1.0",
    "TelegramBot (like TwitterBot)",
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
]

OEMBED = {
    "youtube.com": "https://www.youtube.com/oembed?format=json&url={u}",
    "youtu.be": "https://www.youtube.com/oembed?format=json&url={u}",
    "vimeo.com": "https://vimeo.com/api/oembed.json?url={u}",
    "x.com": "https://publish.x.com/oembed?url={u}",
    "tiktok.com": "https://www.tiktok.com/oembed?url={u}",
    "instagram.com": "https://graph.facebook.com/v25.0/instagram_oembed?url={u}",
    "reddit.com": "https://www.reddit.com/oembed?url={u}",
    "soundcloud.com": "https://soundcloud.com/oembed?format=json&url={u}",
    "open.spotify.com": "https://open.spotify.com/oembed?url={u}",
    "flickr.com": "https://www.flickr.com/services/oembed?format=json&url={u}",
    "bsky.app": "https://embed.bsky.app/oembed?url={u}",
    "figma.com": "https://www.figma.com/api/oembed?url={u}",
    "loom.com": "https://www.loom.com/v1/oembed?url={u}",
}

HEAD_END = re.compile(rb"</head\s*>", re.I)
MAX_BYTES = 512 * 1024

# challenge and interstitial pages return http 200 with a plausible title, so
# they pass a naive "did we get metadata" check. these markers catch them.
BLOCKED_MARKERS = re.compile(
    r"please wait|just a moment|verify you are|are you a robot|checking your browser"
    r"|attention required|access denied|enable javascript|security check"
    r"|доступ ограничен|проверка браузера",
    re.I,
)
TAGS = re.compile(r"<[^>]+>")

# a redirect that ends on one of these did not reach the page behind the link
WALLS = re.compile(
    r"(?:^|[/._-])(?:log-?in|sign-?in|auth|sso|consent|captcha|challenge|checkpoint"
    r"|password|blocked|error|not-?found|404)(?:[/._-]|$)",
    re.I,
)


@dataclass
class Meta:
    url: str
    title: str = ""
    description: str = ""
    image: str = ""
    site_name: str = ""
    price: str = ""
    tier: str = ""
    http_status: int = 0
    # where the redirects ended. final_url decides whether that is the link itself
    # or only somewhere the reader was sent
    landed: str = ""
    fields: dict = field(default_factory=dict)

    def blocked(self) -> bool:
        return bool(BLOCKED_MARKERS.search(f"{self.title} {self.description}"))

    def ok(self) -> bool:
        return bool(self.title or self.description) and not self.blocked()


def _from_html(html: str, url: str) -> Meta:
    tree = HTMLParser(html)
    props: dict[str, str] = {}
    for node in tree.css("meta"):
        name = node.attributes.get("property") or node.attributes.get("name") or ""
        content = node.attributes.get("content") or ""
        if name and content and name not in props:
            props[name.lower()] = content.strip()

    amount = props.get("product:price:amount") or props.get("og:price:amount", "")
    currency = props.get("product:price:currency") or props.get("og:price:currency", "")
    title_node = tree.css_first("title")
    return Meta(
        url=url,
        title=props.get("og:title") or props.get("twitter:title")
        or (title_node.text(strip=True) if title_node else ""),
        description=props.get("og:description") or props.get("twitter:description")
        or props.get("description", ""),
        image=props.get("og:image") or props.get("twitter:image", ""),
        site_name=props.get("og:site_name", ""),
        price=f"{amount} {currency}" if amount and currency and currency not in amount else amount,
        fields=props,
    )


async def _fetch_head(client: httpx.AsyncClient, url: str, headers: dict) -> tuple[int, str, str]:
    """Stream the response and stop reading once </head> is in.

    Average full page is ~550 KB, average head ~47 KB. Worth the extra code.
    """
    buf = bytearray()
    async with client.stream("GET", url, headers=headers) as resp:
        if resp.status_code >= 400:
            return resp.status_code, "", str(resp.url)
        async for chunk in resp.aiter_bytes():
            buf.extend(chunk)
            if HEAD_END.search(buf) or len(buf) > MAX_BYTES:
                break
        text = buf.decode(resp.encoding or "utf-8", errors="replace")
        return resp.status_code, text, str(resp.url)


async def tier_oembed(client: httpx.AsyncClient, url: str) -> Meta | None:
    host = canon.domain(url)
    endpoint = OEMBED.get(host)
    if not endpoint:
        return None
    try:
        resp = await client.get(endpoint.format(u=quote(url, safe="")))
        if resp.status_code != 200 or "json" not in resp.headers.get("content-type", ""):
            return None
        data = resp.json()
    except (httpx.HTTPError, ValueError):
        return None
    # x, bluesky and mastodon have no title field: the post text lives in html
    body = TAGS.sub(" ", data.get("html", "") or "")
    body = html.unescape(re.sub(r"\s+", " ", body)).strip()
    author = data.get("author_name", "")
    return Meta(
        url=url,
        title=data.get("title") or author or host,
        description=body[:400] if body else author,
        image=data.get("thumbnail_url", ""),
        site_name=data.get("provider_name", host),
        tier="oembed",
        http_status=200,
        fields=data,
    )


async def tier_site(client: httpx.AsyncClient, url: str) -> Meta | None:
    """Sites with a known public endpoint, resolved before the generic ladder."""
    found = await sites.probe(client, url)
    if not found:
        return None
    return Meta(
        url=url,
        title=found.get("title", ""),
        description=found.get("description", ""),
        image=found.get("image", ""),
        site_name=found.get("site_name", ""),
        price=found.get("price", ""),
        tier="site",
        http_status=200,
        landed=found.get("landed", ""),
        fields={"page_text": found.get("text", "")},
    )


async def tier_chrome(client: httpx.AsyncClient, url: str) -> Meta | None:
    try:
        status, html, landed = await _fetch_head(client, url, CHROME_HEADERS)
    except httpx.HTTPError:
        return None
    if not html:
        return Meta(url=url, tier="chrome", http_status=status, landed=landed)
    meta = _from_html(html, url)
    meta.tier, meta.http_status, meta.landed = "chrome", status, landed
    return meta


async def tier_crawlers(client: httpx.AsyncClient, url: str) -> Meta | None:
    for agent in CRAWLER_AGENTS:
        headers = {**CHROME_HEADERS, "user-agent": agent}
        try:
            status, html, landed = await _fetch_head(client, url, headers)
        except httpx.TimeoutException:
            # a host that hangs on one agent hangs on the rest, a full timeout each
            return None
        except httpx.HTTPError:
            continue
        if not html:
            continue
        meta = _from_html(html, url)
        if meta.ok():
            meta.tier = f"crawler:{agent.split('/')[0]}"
            meta.http_status, meta.landed = status, landed
            return meta
    return None


async def tier_impersonate(url: str) -> Meta | None:
    try:
        from curl_cffi.requests import AsyncSession
    except ImportError:
        return None
    try:
        async with AsyncSession() as session:
            resp = await _cffi_get(session, url)
    except Exception:
        return None
    if resp is None or resp.status_code >= 400 or not resp.text:
        return None
    meta = _from_html(resp.text, url)
    meta.tier, meta.http_status = "curl_cffi", resp.status_code
    meta.landed = str(resp.url)
    return meta


async def enrich(url: str, preview: dict | None = None) -> Meta:
    """Walk the ladder until something usable comes back."""
    if preview and (preview.get("title") or preview.get("description")):
        return Meta(
            url=url,
            title=preview.get("title", ""),
            description=preview.get("description", ""),
            image=preview.get("image", ""),
            site_name=preview.get("site_name", ""),
            tier="tg_preview",
            http_status=200,
        )

    limits = httpx.Limits(max_connections=10)
    async with httpx.AsyncClient(
        follow_redirects=True,
        timeout=HTTP_TIMEOUT,
        limits=limits,
        http2=False,
        max_redirects=MAX_HOPS,
        transport=GuardedTransport(httpx.AsyncHTTPTransport(limits=limits)),
    ) as client:
        best = Meta(url=url)

        meta = await tier_site(client, url)
        if meta and meta.ok():
            return meta

        meta = await tier_oembed(client, url)
        if meta and meta.ok():
            return meta

        # tiers 2 and 3 are cheap, so race them instead of chaining
        racing = [asyncio.create_task(tier(client, url)) for tier in (tier_chrome, tier_crawlers)]
        try:
            waiting = set(racing)
            while waiting:
                done, waiting = await asyncio.wait(waiting, return_when=asyncio.FIRST_COMPLETED)
                # in the order of the list, so chrome wins when both are in
                for task in (t for t in racing if t in done):
                    res = None if task.exception() else task.result()
                    if res and res.ok():
                        return res
                    if res and res.http_status and not best.http_status:
                        best = res
        finally:
            # the loser must be gone before the client it reads through is closed
            for task in racing:
                task.cancel()
            await asyncio.gather(*racing, return_exceptions=True)

    meta = await tier_impersonate(url)
    if meta and meta.ok():
        return meta
    return best


async def full_page(url: str) -> str:
    """The whole document, for links whose head said nothing useful.

    Deliberately outside the ladder: the ladder stops at </head>, this asks
    for everything after it, so it only runs when the head turned out empty.
    Two callers want the body for different reasons — the text for a link with
    no description, the pictures for a link with no image — and they share the
    one fetch rather than asking a slow shop twice.
    """
    raw = ""
    try:
        from curl_cffi.requests import AsyncSession

        async with AsyncSession() as session:
            resp = await _cffi_get(session, url)
        if resp is not None and resp.status_code < 400:
            raw = resp.text
    except Exception:
        raw = ""

    if not raw:
        try:
            async with httpx.AsyncClient(
                follow_redirects=True,
                timeout=HTTP_TIMEOUT,
                max_redirects=MAX_HOPS,
                transport=GuardedTransport(),
            ) as client:
                resp = await client.get(url, headers=CHROME_HEADERS)
            if resp.status_code < 400:
                raw = resp.text
        except httpx.HTTPError:
            return ""

    if not raw or BLOCKED_MARKERS.search(raw[:4000]):
        return ""
    # a link straight to a jpeg decodes into replacement characters, and those
    # would go to the model as if they were text
    if raw[:2000].count("�") > 20 or "<" not in raw[:2000]:
        return ""
    return raw


async def body_text(url: str) -> str:
    """Readable text of the page, for links whose metadata says nothing."""
    raw = await full_page(url)
    return pagetext.extract(raw) if raw else ""


def _destination(url: str, meta: Meta) -> str:
    """The page a short link leads to, or the posted address for any other link."""
    landed = urlsplit(meta.landed)
    if not meta.ok() or not landed.hostname:
        return url
    # a wall or a front page is where a dead or a guarded link ends up. what a
    # redirect hangs on the front page is a tracker, known to canon or not
    if canon.is_bare_root(landed._replace(query="").geturl()) or WALLS.search(landed.hostname + landed.path):
        return url
    # a shop sends the reader to its shelf or to the store of the server's
    # country, and neither is a better address than the one that was posted
    posted, end = canon.domain(url), canon.domain(meta.landed)
    if end == posted or end.endswith(f".{posted}") or canon.same_page(url, meta.landed):
        return url
    return canon.normalise(meta.landed) if canon.key(meta.landed) else url


def final_url(url: str, meta: Meta) -> str:
    """The address a link is filed under: links that share it become one note.

    A wrong merge deletes a note and a missed one only leaves two, so og:url is
    taken only when it names the same page and drops nothing that identifies it.
    """
    base = _destination(url, meta)
    declared = str((meta.fields or {}).get("og:url") or "")
    if not declared.startswith("http") or canon.is_bare_root(declared):
        return base
    ours, theirs = urlsplit(canon.normalise(base)), urlsplit(canon.normalise(declared))
    if (
        ours.hostname == theirs.hostname
        and canon.same_page(base, declared)
        and set(parse_qsl(ours.query)) <= set(parse_qsl(theirs.query))
        and ours.fragment in ("", theirs.fragment)
    ):
        return declared
    return base
