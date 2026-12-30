"""What two addresses have to share to be one link, and the keys already stored."""

import pytest

from tglinks import canon, db


def test_campaign_ids_do_not_split_a_product():
    one = "https://shop.example/p?campaign_id=1&ad_id=7&adset_id=3&adgroup_id=4&variant=2"
    assert canon.key(one) == "shop.example/p?variant=2"


@pytest.mark.parametrize("click", [
    "awc=1_2", "irclickid=a&irgwc=1", "ttclid=x", "gad_source=1&gad_campaignid=2",
    "_pos=1&_sid=ab&_ss=r", "_psq=a&_v=1.0", "_kx=a",
    "pr_prod_strat=jac&pr_rec_id=1&pr_rec_pid=2&pr_ref_pid=3&pr_seq=uniform",
    "tw_source=ig&tw_adid=1&fbadid=2",
])
def test_a_click_id_says_nothing_about_the_product(click):
    assert canon.key(f"https://shop.example/p?{click}") == "shop.example/p"


def test_cid_is_the_place_on_google_maps_and_a_tracker_elsewhere():
    assert canon.key("https://maps.google.com/?cid=1") != canon.key("https://maps.google.com/?cid=2")
    assert "cid=1" in canon.key("https://www.google.com/maps?cid=1")
    assert canon.key("https://shop.example/p?cid=1") == "shop.example/p"


def test_a_hash_route_is_a_page_and_an_anchor_is_not():
    assert canon.key("https://app.example/#/item/1") != canon.key("https://app.example/#/item/2")
    assert canon.key("https://app.example/#/") == canon.key("https://app.example/")
    assert canon.key("https://app.example/p#reviews") == canon.key("https://app.example/p")


@pytest.mark.parametrize("url, root", [
    ("https://shop.example/?utm_source=x", True),
    ("https://shop.example/en-pl", True),
    ("https://shop.example/?p=12", False),
    ("https://app.example/#/item/1", False),
])
def test_a_root_is_recognised_behind_its_trackers(url, root):
    assert canon.is_bare_root(url) is root


def put(conn, msg_id, raw, norm, resolved=None, rkey=None, cluster=1):
    conn.execute(
        "INSERT INTO link(raw_url, norm_key, resolved_url, resolved_key, cluster_id,"
        " chat_id, msg_id, first_seen_at) VALUES(?, ?, ?, ?, ?, 1, ?, '2026-01-01')",
        (raw, norm, resolved, rkey, cluster, msg_id),
    )


def keys(conn):
    return [tuple(r) for r in conn.execute(
        "SELECT norm_key, resolved_key, cluster_id FROM link ORDER BY id")]


def test_stored_keys_are_recomputed_once(tmp_path, monkeypatch):
    path = tmp_path / "links.db"
    conn = db.connect(path)
    ad = "https://shop.example/p?gclid=a&ad_id=7"
    put(conn, 1, ad, "shop.example/p?ad_id=7", ad, "shop.example/p?ad_id=7", cluster=1)
    put(conn, 2, "https://shop.example/p", "shop.example/p", cluster=2)
    conn.execute("PRAGMA user_version = 0")  # a file from before the keys changed
    conn.commit()
    conn.close()

    conn = db.connect(path)
    # the clusters stay apart: only the keys are brought up to date
    assert keys(conn) == [("shop.example/p", "shop.example/p", 1), ("shop.example/p", None, 2)]
    conn.close()

    def never(url):
        raise AssertionError("recomputed on a later start")

    monkeypatch.setattr(canon, "key", never)
    db.connect(path).close()


@pytest.mark.parametrize("name", ["ad_id", "campaign_id"])
def test_an_ad_id_is_the_page_itself_unless_an_advertisement_was_clicked(name):
    page = "https://ads.example/view.php"
    assert canon.key(f"{page}?{name}=101") != canon.key(f"{page}?{name}=202")
    assert canon.normalise(f"{page}?{name}=101") == f"{page}?{name}=101"
    for click in ("utm_source=ig", "gclid=x", "fbclid=x", "UTM_Source=ig"):
        assert canon.key(f"{page}?{name}=101&{click}") == "ads.example/view.php"


BROKEN = ["http://a:b", "http://localhost:99999/x", "https://[cdn]/a.jpg",
          "https://shop.example:undefined/p/1"]


@pytest.mark.parametrize("url", BROKEN)
def test_an_address_that_cannot_be_read_is_no_address(url):
    assert (canon.normalise(url), canon.key(url), canon.domain(url)) == ("", "", "")
    assert not canon.is_bare_root(url)
    assert canon.absolute(url, "https://shop.example/p") == ""


def test_a_broken_key_in_the_database_does_not_stop_the_start(tmp_path):
    path = tmp_path / "links.db"
    conn = db.connect(path)
    put(conn, 1, "http://a:b", "a:b")
    conn.execute("PRAGMA user_version = 0")
    conn.commit()
    conn.close()
    db.connect(path).close()


@pytest.mark.parametrize(("src", "shown"), [
    ("https://shop.test/cdn/shop/files/a.jpg?v=17&width=1946",
     "https://shop.test/cdn/shop/files/a.jpg?v=17&width=800"),
    ("https://cdn.shopify.com/s/files/1/a.jpg", "https://cdn.shopify.com/s/files/1/a.jpg?width=800"),
    ("https://shop.test/cdn/shop/files/a.jpg?width=400&v=17", None),
    ("https://shop.test/a.jpg?width=1946", None),
    ("/w/tok-1/img/7?v=ab12", None),
    ("https://[cdn]/cdn/shop/a.jpg", None),
    ("", None),
])
def test_a_shopify_picture_is_asked_for_at_card_size(src, shown):
    assert canon.fitted(src) == (shown or src)
