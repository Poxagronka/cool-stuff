"""Covers of boards and wishlists: who sees one, who sets one, and when it goes."""

import pytest
import test_wishroutes
from test_wishroutes import PNG, browser, new_list, new_wish, scenario

from tglinks import accounts, boards, covers, wishpics

# the same site the wishlist routes are tested on
conn = test_wishroutes.conn


@scenario
async def test_a_cover_is_seen_by_whoever_sees_the_page(conn):
    owner, other, guest = browser(conn, "Darina"), browser(conn, "Sasha"), browser()
    token, list_id = await new_list(owner, public=False)
    board = boards.create(conn, accounts.by_name(conn, "Darina")["id"], "Shoes")
    for base in (f"/wishlists/{list_id}", f"/boards/{board['id']}"):
        for who, status in ((guest, 403), (other, 404)):
            assert (await who.post(f"{base}/cover", content=PNG)).status_code == status
            assert (await who.post(f"{base}/cover/remove")).status_code == status
        assert (await owner.post(f"{base}/cover", content=b"<svg/>")).status_code == 415
        shown = (await owner.post(f"{base}/cover", content=PNG)).json()["cover"]
        assert (await guest.get(shown)).status_code == 404
        assert (await other.get(shown)).status_code == 404
        assert (await owner.get(shown)).content == PNG
        assert shown in (await owner.get("/u/Darina")).text
        await owner.post(f"{base}/public", data={"on": "1"})
        if "boards" in base:
            # a published board gets a new token, and the cover moves with it
            assert (await guest.get(shown)).status_code == 404
            shown = f"/b/{boards.board_by_id(conn, board['id'])['token']}/cover"
        got = await guest.get(shown)
        assert got.content == PNG and got.headers["x-content-type-options"] == "nosniff"
        assert shown in (await guest.get(shown.split("/cover")[0])).text
        gone = await owner.post(f"{base}/cover/remove")
        assert gone.status_code == 303
        assert (await owner.get(gone.headers["location"])).status_code == 200
        assert (await guest.get(shown)).status_code == 404


@scenario
async def test_a_cover_goes_with_its_board(conn):
    """Sqlite gives the id of a deleted board to the next one."""
    owner = browser(conn, "Darina")
    me = accounts.by_name(conn, "Darina")["id"]
    _, list_id = await new_list(owner)
    first = boards.create(conn, me, "Shoes")
    for base in (f"/boards/{first['id']}", f"/wishlists/{list_id}"):
        await owner.post(f"{base}/cover", content=PNG)
        await owner.post(f"{base}/delete")
    assert conn.execute("SELECT COUNT(*) FROM cover").fetchone()[0] == 0
    again = boards.create(conn, me, "Coats")
    assert again["id"] == first["id"] and covers.of(conn, "board", again["id"]) == ""


@scenario
async def test_a_list_made_private_hides_its_cover(conn):
    owner, guest = browser(conn, "Darina"), browser()
    _, list_id = await new_list(owner)
    shown = (await owner.post(f"/wishlists/{list_id}/cover", content=PNG)).json()["cover"]
    for on, status in (("0", 404), ("1", 200)):
        await owner.post(f"/wishlists/{list_id}/public", data={"on": on})
        assert (await guest.get(shown)).status_code == status


@scenario
async def test_the_size_and_the_room_for_a_cover(conn):
    owner = browser(conn, "Darina")
    _, list_id = await new_list(owner)
    path = f"/wishlists/{list_id}/cover"
    big = await owner.post(path, content=PNG + b"0" * covers.PICTURE_MAX)
    assert big.status_code == 413 and big.json()["detail"] == "The picture is too large."
    # the pictures of the gifts and the covers share one total
    wish = await new_wish(owner, list_id)
    await owner.post(f"/wishlists/{list_id}/wish/{wish['id']}/picture", content=PNG)
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(covers, "PICTURES_MAX", len(PNG))
        assert (await owner.post(path, content=PNG)).status_code == 413
    assert (await owner.post(path, content=PNG)).status_code == 200


@scenario
async def test_without_a_cover_the_first_four_pictures_stand_in(conn):
    owner = browser(conn, "Darina")
    _, list_id = await new_list(owner)
    for n in range(6):
        wish = await new_wish(owner, list_id, f"https://shop.example/{n}")
        if n != 4:
            await owner.post(f"/wishlists/{list_id}/wish/{wish['id']}",
                             json={"image": f"https://cdn.example/{n}.jpg"})
    row, = wishpics.shelf(conn, accounts.by_name(conn, "Darina")["id"], only_public=False)
    assert row["covers"] == [f"https://cdn.example/{n}.jpg" for n in (5, 3, 2, 1)]
