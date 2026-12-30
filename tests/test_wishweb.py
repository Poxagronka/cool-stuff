"""The wishlist page: what a guest is sent, what only the owner is, and the escaping."""

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from tglinks import boards, boardstyle, boardweb, wishes, wishweb

STATIC = Path(wishweb.__file__).parent / "static" / "wish"
SHARE = "https://links.test/w/tok-1"
EVIL = '</script><img src=x onerror="alert(1)">'
# anything that would let a guest see that the page has an owner's side
OWNER_ONLY = ("wish-dock", "wish-tools", "wish-pencil", "wish-dialog", "/wishlists/", "<dialog",
              "data-cover",
              "Rename", "Delete list", "wish-backdrop")


def wish(**over):
    return wishweb.BLANK | {
        "id": 7, "url": "https://shop.test/a?b=1&c=2", "domain": "shop.test", "title": "Lamp",
        "price": "$20", "image": "https://shop.test/lamp.jpg", "tags": ["home"],
    } | over


def page(*items, public=1, mine=False, name="Birthday", backdrop=wishes.BACKDROP, **rest):
    row = {"id": 3, "owner": 1, "name": name, "public": public, "token": "tok-1",
           "backdrop": json.dumps(backdrop)}
    return wishweb.list_page(row, "Darina", list(items), mine, SHARE, **rest)


def island(text):
    return json.loads(text.split('id="wish-data">')[1].split("</script>")[0])


def card(text):
    return text.split('id="wish-7"')[1].split("</article>")[0]


def test_nothing_on_the_page_is_taken_as_markup():
    hostile = wish(title=EVIL, description=EVIL, price=EVIL, domain=EVIL, tags=[EVIL])
    for mine in (False, True):
        text = page(hostile, name=EVIL, mine=mine)
        assert "<img src=x" not in text
        assert island(text)["items"][0]["title"] == EVIL


@pytest.mark.parametrize("url", [
    "javascript:alert(1)", "data:text/html,x", "//evil.test/x", "/w/../me", "/w/t/img/1?v=x\" y"])
def test_only_a_web_url_or_a_stored_picture_becomes_an_address(url):
    drawn = card(page(wish(url=url, image=url)))
    assert "href=" not in drawn and "<img" not in drawn


def test_a_stored_picture_is_shown():
    assert 'src="/w/tok-1/img/7?v=ab12"' in page(wish(image="/w/tok-1/img/7?v=ab12"))


def test_a_guest_is_sent_no_edit_controls():
    text = page(wish())
    assert not [part for part in OWNER_ONLY if part in text]
    assert "/u/Darina" not in text and island(text)["id"] is None
    own = page(wish(), mine=True)
    assert all(part in own for part in OWNER_ONLY)


def test_a_member_gets_the_way_back_and_still_no_controls():
    text = page(wish(), member=True)
    assert 'href="/u/Darina"' in text
    assert not [part for part in OWNER_ONLY if part in text]


@pytest.mark.parametrize(("state", "action", "label", "off"), [
    ({}, "reserve", "Reserve", False),
    ({"reserved": True}, "reserve", "Reserved", True),
    ({"reserved": True, "mine": True}, "release", "Undo", False),
])
def test_reserving_is_a_real_form(state, action, label, off):
    drawn = card(page(wish(**state)))
    assert f'method="post" action="/w/tok-1/{action}/7"' in drawn
    button = drawn.split("<button")[1].split("</button>")[0]
    assert button.endswith(f">{label}") and (" disabled" in button) is off


def test_the_dock_says_what_the_list_is():
    public, private = page(mine=True), page(mine=True, public=0)
    # each press names the state it wants, so a second one cannot turn it back
    assert 'name="on" value="0" title="Make private" aria-label="Public. Make private"' in public
    assert 'name="on" value="1" title="Make public" aria-label="Private. Make public"' in private
    assert f'data-copy="{SHARE}"' in public and f'data-copy="{SHARE}"' in private


def test_the_backdrop_panel_offers_every_choice_and_marks_the_chosen_ones():
    look = {"coast": "headland", "auto": False, "light": "moon", "weather": "snow", "fog": 0}
    text = page(mine=True, backdrop=look)
    panel = text.split('id="wish-backdrop"')[1].split("</form>")[0]
    for name, (_, options) in wishes.SCENE.items():
        assert re.findall(rf'name="{name}" value="(\w+)"', panel) == list(options)
    assert re.findall(r'value="(\w+)"[^>]* checked', panel) == ["headland", "false", "moon", "snow"]
    assert re.search(r'type="range" name="fog"[^>]* value="0" aria-valuetext="Off"', panel)
    default = page(mine=True)
    assert '>40%<' in default and re.search(r'name="auto" value="true"[^>]* checked', default)
    for mine in (True, False):
        assert island(page(mine=mine, backdrop=look))["backdrop"] == look


def test_the_dynamic_round_starts_in_the_storm_and_visits_every_choice():
    stages = re.findall(r'light: "(\w+)", weather: "(\w+)", fog: (\d+)',
                        (STATIC / "cycle.js").read_text())
    assert len(stages) == 8 and stages[0] == ("overcast", "storm", "40")
    for at, name in enumerate(("light", "weather")):
        assert {stage[at] for stage in stages} == set(wishes.SCENE[name][1])
    assert all(0 <= int(fog) <= 100 for *_, fog in stages)


def test_only_a_public_list_has_a_link_preview():
    items = [wish(image="/w/tok-1/img/7?v=ab"), wish(id=8, image="https://shop.test/b.jpg")]
    text = page(*items)
    assert '<meta property="og:title" content="Birthday">' in text
    assert 'content="A wishlist by Darina, 2 gifts"' in text
    assert '<meta property="og:image" content="https://links.test/w/tok-1/img/7?v=ab">' in text
    text = page(wish(image="javascript:alert(1)"), items[1])
    assert '<meta property="og:image" content="https://shop.test/b.jpg">' in text
    assert "og:" not in page(*items, public=0, mine=True)


def test_a_custom_cover_wins_and_is_previewed_from_outside():
    path = "/w/tok-1/cover?v=ab12"
    text = page(*[wish(id=n) for n in range(1, 6)], cover=path)
    assert '<meta property="og:image" content="https://links.test/w/tok-1/cover?v=ab12">' in text
    head = text.split('class="board-cover')[1].split("</header>")[0]
    assert head.count("<img") == 1 and f'src="{path}"' in head
    assert island(text)["cover"] == path


def test_a_cover_is_removed_by_a_plain_form_and_only_when_there_is_one():
    form = 'action="/wishlists/3/cover/remove"'
    assert form in page(mine=True, cover="/w/tok-1/cover?v=ab")
    assert form not in page(mine=True)
    assert "cover/remove" not in page(cover="/w/tok-1/cover?v=ab")


def test_without_script_only_the_forms_that_work_are_shown():
    text = page(mine=True)
    quiet = "".join(re.findall(r"<noscript>.*?</noscript>", text))
    assert ".wish-tools { display: grid; }" in quiet
    assert ".wish-tools .wish-add { display: none; }" in quiet


def test_the_form_takes_as_much_as_the_server_keeps():
    text = page(mine=True)
    for name, cap in wishes.LIMITS.items():
        assert re.search(rf'name="{name}"[^>]*maxlength="{cap}"', text)


def test_a_refused_name_is_explained():
    assert 'id="wish-taken"' in page(mine=True, taken=True)
    assert 'id="wish-taken"' not in page(mine=True)


def test_the_members_page_lists_the_wishlists():
    row = {"id": 3, "name": "<b>Home</b>", "token": "tok-1", "public": 0, "count": 7,
           "reserved": 3, "covers": ["javascript:alert(1)"]}
    own, other = wishweb.section([row], True), wishweb.section([row | {"public": 1}], False)
    assert 'href="/w/tok-1"' in own and "7 gifts / 3 reserved" in own and "Private" in own
    assert "&lt;b&gt;Home" in own and "javascript:" not in own
    assert 'action="/wishlists/new"' in own and ">+ New wishlist<" in own
    assert "<form" not in other and "board-badge" not in other
    assert wishweb.section([], False) == "" and "No wishlists yet." in wishweb.section([], True)


def test_the_wishlists_come_before_the_boards(tmp_path):
    from tglinks import db
    conn = db.connect(tmp_path / "t.db")
    boards.setup(conn)
    text = boardweb.user_page(conn, {}, {"id": 1, "name": "Darina"}, True,
                              wishweb.section([], True))
    assert text.index(">Wishlists<") < text.index(">Boards<")
    assert text.count('class="board-editor"') == 2


def test_no_placeholder_is_left_unfilled():
    text = re.sub(r"<style>.*?</style>", "", page(wish(), mine=True), flags=re.S)
    assert not re.findall(r"%\(\w+\)s|\{[a-z_]+\}", text)


def test_the_page_asks_only_for_static_files_that_exist():
    # a scene that is not drawn yet has no small picture, and its tile stays plain
    for name in re.findall(r"/static/wish/(?!scenes/)([\w.-]+)", page(mine=True)):
        assert (STATIC / name).is_file()


@pytest.mark.skipif(not shutil.which("node"), reason="no node here")
def test_the_scripts_parse(tmp_path):
    inline = tmp_path / "boards.js"
    inline.write_text(re.search(r"<script>(.*)</script>", boardstyle.SCRIPT, re.S)[1])
    for path in (STATIC / "page.js", STATIC / "edit.js", STATIC / "backdrop.js", STATIC / "cycle.js",
                 STATIC.parent / "upload.js", inline):
        done = subprocess.run(["node", "--check", str(path)], capture_output=True, text=True)
        assert done.returncode == 0, done.stderr
