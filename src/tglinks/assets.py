"""The static files: the address of each, how it is sent, and what a wishlist needs at once.

The address holds a hash of all of them. A browser keeps such a file for good and never asks
again, and a page can only get the files of its own release: after the next one its address
is gone, so a tab that was left open gets a 404 and not half of another version.
"""

import hashlib
import re
from functools import cache
from pathlib import Path
from posixpath import dirname, join, normpath

from starlette.middleware.gzip import GZipMiddleware
from starlette.staticfiles import StaticFiles

FOLDER = Path(__file__).parent / "static"
SCENES = FOLDER / "wish" / "scenes"
ENGINE = SCENES / "engine"
IMPORT = re.compile(r'^(?:import|export)\b[^;"]*"(\.[^"]+)"', re.M)


def _version() -> str:
    digest = hashlib.sha256()
    for file in sorted(f for f in FOLDER.rglob("*") if f.is_file()):
        digest.update(f"{file.relative_to(FOLDER)}\0".encode() + file.read_bytes())
    return digest.hexdigest()[:12]


ROOT = f"/static/{_version()}"


class Lasting(StaticFiles):
    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["cache-control"] = "public, max-age=31536000, immutable"
        return response


def coast_files(folder: Path) -> Lasting:
    """A coast is its own land. The rest of the scene, and the worker, is asked for
    beside it and comes from the engine that all the coasts share."""
    files = Lasting(directory=folder)
    files.all_directories.append(folder.parent / ENGINE.name)
    return files


def mount(app) -> None:
    for land in SCENES.glob("*/scene-coast.js"):
        app.mount(f"{ROOT}/wish/scenes/{land.parent.name}", GZipMiddleware(coast_files(land.parent)))
    app.mount(ROOT, GZipMiddleware(Lasting(directory=FOLDER)))


@cache
def modules(*names: str) -> list[str]:
    """These scripts and all that they import. A browser finds an import only when it has read
    the file before it, and the scene lies five such rounds deep."""
    found: dict[str, None] = {}
    todo = list(names)
    while todo:
        name = todo.pop(0)
        if name in found:
            continue
        found[name] = None
        file = FOLDER / name
        text = (file if file.is_file() else ENGINE / file.name).read_text()
        todo += [normpath(join(dirname(name), path)) for path in IMPORT.findall(text)]
    return list(found)
