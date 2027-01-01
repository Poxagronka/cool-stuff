# Wishlists — rules

**R1.** `/w/<token>` is the one address of a wishlist, for the owner and for a
guest. The page is the same for both; the owner gets one floating dock on top,
and its markup is not sent to anybody else. `/w` is on the open list, so its
handlers look the viewer up themselves. A private list, an unknown token, the
pictures and the state of a private list all answer the same 404. Everything
that changes a list lives under `/wishlists/` and `/api/wishlists`, behind the
door, with the owner checked in the sql.

**R2.** The token survives private and back. A board mints a new one (accounts
R13); a wishlist does not, because its link has already been sent to the people
the list is for, and closing it for an hour must not break that link.

**R3.** The dock sends the state it wants (`on=1` or `on=0`) and never "flip".
With a flip, a double click on "Make private" or one click in a stale tab
published the list. The older `flip_board` still has that pattern.

**R4.** A reservation is one conditional `UPDATE ... WHERE guest_hash = ''` whose
rowcount is the answer, so two guests cannot both win. All that is stored is the
sha256 of a random cookie: no account, no name, no address. The same browser can
undo it, and the owner can clear a stuck one from the gift form. The cookie path
is `/`: with `/w` the browser left it out of the owner's edit calls, and the
owner's own reservation turned into somebody else's on the page. The page sends
reservations one after another, because two first ones in parallel mint two
cookies and the browser keeps only the last.

**R5.** A gift goes to the vault through the ordinary pipeline, as a link from
the chat `SITE_CHAT` (R13) with the wish id as its message id. One fetch, one model call, one note.
The note never names the member or the list. A link the vault already has makes
no second note, and a gift that folds into an older note neither rewrites it nor
can take it away. `vault` in the json is derived from the rows, not stored, and
only the owner gets it.

**R6.** "Out of the collection" removes the note, the entry and the link row, so
the chat posting the same link later makes a normal new note. The note stays in
the git history of the vault: hiding is not erasing. A removed gift leaves its
note, unless it was hidden. The wish to take a note away is a row in `wish_leaving`,
written in the transaction that removes the gift, so a restart cannot forget it.

**R7.** A gift has no triage gate, so the private-host check runs on every
address the link goes through: as typed, as declared by the page, and where the
redirects ended (`Meta.landed`). Checking only the typed one let a short link
carry a payment page into the vault.

**R8.** There is no queue. A wish that says `loading` is picked up by whoever
opens the list next, so a restart or a suspend heals itself. One deadline covers
the whole reading. What the owner has typed meanwhile is never overwritten.
A refusal (silence, a challenge, 403, 429, 5xx) is not an answer: the gift keeps
`wish.retry_at`, and whoever opens the list after that moment starts the reading
again, the first time after ten minutes and then about twice as late each time.
A gift on its way back into the vault stays on its way after a refusal, and there
the wait is a day at most. It once switched itself off again without a word.

**R9.** The page polls only while a card is loading (`poll.js`): every 1.5
seconds at first, after 90 seconds up to 30 seconds apart, and never after 15
minutes without progress. Any endless poll keeps the machine awake (deployment
R5). A gift can wait for the lock of the pipeline longer than its own time limit,
so 90 seconds is not the end. A gift that waits for `retry_at` is `ready` and is
not polled.
Reservations of other people arrive when the tab becomes visible.

**R10.** Uploaded pictures and covers are rows in the database, 1 MB each and
200 MB together, because the volume is 1 GB and the vault lives on it too. The
type comes from the first bytes. Board ids are reused by sqlite, so the cover
goes in the same transaction as the board, or the next board wears it.

**R11.** A cover is the member's picture, else a 2x2 collage of the first four
items with a picture, else the first picture alone, else the glyph. One helper
draws all of them.

**R12.** The landscape is decoration and the page is complete without it. It is
imported inside a try, and no WebGL2, a shader error or a lost context leaves a
working list. The loop stops in a hidden tab. Two traps in it: WebKit compiles
shaders in parallel only when `KHR_parallel_shader_compile` is asked for before
the first compile (1.7 s in one block became 86 ms), and a fixed canvas sized by
`100%` rescales the picture each time a phone's address bar moves, so it is
`100lvh`. WebGL without a gpu counts as none, because one frame takes seconds and
the page stops: `scene.js` asks with `failIfMajorPerformanceCaveat` and reads the
name of the renderer too, for a browser that ignores the wish.

**R13.** A gift is filed as a link of the chat `SITE_CHAT`, and no other source may
use that chat. Until 2026-12-30 it was 0, the chat `scripts/unpack.py` files lists
under. The first gift of the site had the address (0, 1), the same as 23 links of a
list unpacked in August: it showed the oldest of them (another shop, another
price) and then the clean-up deleted the links of all of them. A card with another
shop's picture is a sign of two links with one address, not of a bad page read.

**R14.** `link.id` is reused by sqlite after the newest link is deleted, and it is
also the cluster id. So `store_link` replaces an entry that has the id already: it
belongs to a link that is gone, and with `INSERT OR IGNORE` the next link anybody
posted would have been published as that one. A leftover about the same page hands
its `note_path` on, or the page gets a second note.

**R15.** The owner sets the backdrop: the coast, the time of day, the weather
and the fog, kept as one json in `wishlist.backdrop`. By default it is dynamic
(`auto`): the day goes round without a stop in 240 seconds from one of the six hours,
and `cycle.js` picks the weather with its fog at random after a first storm. The
wind changes inside the range of the weather, and a storm keeps all of it. The
scene moves the light by itself: `light` is a name, or a place on the circle from
0 (dawn) to 1, and `day` is the seconds for the circle. `cycle.js` counts
about the same time, and the scene that leaves tells it the true place, because
a long frame counts for 50 ms at most. Both stand still in a hidden tab. Custom sends a name with `day: 0`, and `wind: null`, the wind that
belongs to the weather. The stored settings wait for Custom. Settings without
`auto` are older than it and are read as Custom. `hand` is what the pointer moves:
`all`, the land and the fog, is the default, and `fog` is the fog only. It belongs to
the owner in Dynamic too, so it goes to a living scene even when nothing else does.
Settings without `hand` come from before it, or from a tab that was open during that
release, and `clean_backdrop` alone reads them as `all`. `wishes.SCENE` is the only list of the choices: the panel is
drawn from it, the route refuses what is not in it, and the script reads them
off the panel. The coast is also a folder, `static/wish/scenes/<coast>/`, with
its small picture `<coast>.jpg` beside it. The folder holds only the land. The
browser asks for the whole scene there, and `assets.coast_files` answers with the
file of the coast or else with the one from `scenes/engine/`. So the imports of
the engine and its worker stay relative, and one engine serves all the coasts.
A folder without `scene-coast.js` is not a coast, and a new one needs a restart.
Only another coast builds another scene, the rest goes into the living one
through `set()`. A destroyed scene takes the WebGL context of its canvas with
it, so every scene gets a new canvas. One scene lives at a time (`stage.js`):
the old one is released and destroyed before the next is built, because two at
once may cost the page its browser process. `release()` gives the last frame and
the dust, and the next scene starts from them. The saves go one at a time too, or
a quick second click leaves an older choice in the database.

**R16.** The first visit of every guest has a cold shader cache, and there the
opening of the scene pays twice (measured 2026-12-30 in WebKit on an M3 Pro).
Pipelines: Metal builds one inside the first draw that brings a program together
with a target, a blending, a mask and a layout of vertices. That is 10 to 150 ms
each and 1.2 s in all, one after another. One queue of the browser does it for all
canvases, so every one of them stands still meanwhile, whoever asks. But what one
context has built, the others get for nothing. So a worker (`scene-warm.js`) links
the programs of the opening on a context of its own and draws each look once
(`scene-rehearsal.js`), and only then the page draws its first grain, or its only
frame under reduced motion. A haze in css breathes there meanwhile. It comes after
half a second, so a second visit never shows it. Without an OffscreenCanvas, after an
error or after 8 seconds the page builds the programs itself while the grains whirl.
The worker comes again after a lost context. On a driver that has forgotten the programs
the first frame took 1.06 s, all pipelines at once, and when the context comes back in
the background that frame falls on the return of the guest. On a driver that has them the
scene is back 50 ms later because of the worker (2026-12-31).
A new pass needs a row in the rehearsal, and `tests/test_wishscene.py` plays the
opening to find a missing one. What the flight does not need goes through `later()` in
`scene.js`, also the look that the clouds take when the fog slider reaches 0. Only the
owner has that slider, so a guest never waits for this look.
Programs: a shader stage takes about 120 ms of processor time for each type of
texture in it (2D, 3D), whatever it does with it, and a few ms without one. So a
small variant of a shader that still reads a texture costs more than it saves. Metal
reads only so many shaders at once (`maximumConcurrentCompilationTaskCount`, 10 on
11 cores). A pipeline that is asked for when all these places are taken waits for
the whole queue. So `programs()` in `scene-gl.js` sends a few long shaders at a
time, never all of them, in the worker too.
Joined passes: two passes in one text are read for the price of one. `either()` in
`scene-glsl.js` joins them, and `HALVES` in `scene-draw.js` lists them: the map from
above and the rays, the points of the land and of the sea. Join two passes only when
both have the same target, blending, mask and layout of vertices, or their pipelines
stay two. And weigh the frame: a shader with both halves in it can be slower for good,
probably because it takes the registers of the hungrier one. These two pairs cost less
than 0.1 ms of 8, each (2026-12-31, M3 Pro). The surfaces of the land and of the sea in
one program cost 0.3 ms and saved a first visit almost nothing, so they stay two. The
clouds and the fog cost 0.1 ms and saved 0.3 s of reading.
With the two pairs the first grain comes 0.2 s earlier on the real page (median of 5
pairs of cold visits at 1440x900 and 5 at 390x800, earlier in 9 of the 10).
What a visit really reads and builds is in the log of the compiler service, each text
and each pipeline with its time: `/usr/bin/log show --start "<time>" --predicate
'process == "MTLCompilerService"'` (a bare `log` is a builtin of zsh). A cold visit of a
guest has 26 texts and 33 pipelines there before the first grain, a warm one has none.
Metal sometimes refuses a text that it has read before: twice in the night of
2026-12-31, once with the pairs and once without them, why is not known. So
`programs()` builds a refused program once more, with new shaders, and the console gets
the reason. After a second refusal the page shows the still picture.

**R17.** Every static file has the address `/static/<hash>/`, with one hash over
all the files (`assets.py`), and the browser keeps it for good. A page takes the
address from `assets.ROOT`, and a script imports by a relative path. The address of
another release, or one without a hash, answers with a 307 to the file of today: a
phone opens a tab again days later with the old page. The base of the imports of a
script is the address after the 307, so all of them come from one release. The
hash is made at the start, so a local server needs a restart after a change of a
script. The head of `/w/<token>` names all the scripts of its coast
(`modulepreload`): found one through the other they took nine rounds.

**R18.** A deadline that a hidden page has set is not over when it fires. WebKit holds
the timers of a hidden page back. When the page is seen again it runs a late one before
`visibilitychange`, and `document.hidden` is already false in it (`Page.cpp`,
`setActivityState`). So the five seconds in which a scene waits for a lost context
(`doubt()` in `scene.js`) ran out at the return: the guest got the still picture for
good, and the browser gave the context back 0.3 s later (2026-12-31, two of four returns
at 5.1 to 5.3 s after the loss). Start such a wait only on a page that is seen, and again
in `visibilitychange`.

**R19.** The fog under the hand is a fluid on the ground of the coast, in world units
(`scene-fluid.js`), and never in the plane of the screen. The first version was a flow
over the screen, and the owner of the site called it two-dimensional: it had no
perspective, and it went over rocks as if they were not there. Now the pointer finds a
place on the land, the solver runs on a map from above, and the march of the fog reads
from it how high the layer stands. The land that flies off takes its fog along
(`scene-away.js`): fog that stayed over the hole showed as upright walls and as stripes.

**R20.** Viscosity is not inertia. Asked for a more viscous fog, one makes it easily
heavier, and then it rolls on for longer: the opposite. Viscous means that motion dies
out fast: the fog takes over less of the speed of the hand, stops soon after it, tears no
thin eddies, and closes slowly. The owner of the site chose 3.5 on a slider where 1 was
the first design (2026-12-31). It is baked into the numbers of `scene-fluid-glsl.js`,
`scene-fluid.js` and `FOG` of each coast, and there is no setting for it.

**R21.** What a lightning strike leaves behind has narrow limits (2026-12-31). The shaders
have room for three traces and two fires, and `GAP` in `scene-storm.js`, `HAZE` in
`scene-impact.js` and the time of the fire hold that limit together: change one, check all.
The effect is drawn after the shade of the title, or white embers turn grey. The split of
the trunk has one home, `TRUNK` in `scene-wind.js`, for the script and the shader, or the
flames leave the wood. Judge the effect on a film: the first version passed every test and
showed no smoke at all.

**R22.** Under the hand the march of the fog costs more than the solver. Measured on
Headland in pairs of frames against `e8c54b8` (2026-12-31): the fourteen extra steps by
the hand took 2.0 to 3.4 ms, all passes of the solver 0.2 to 1 ms. Fewer steps show as
lines in the fog, so save on what one step reads, and only what the eye cannot miss.
Compare two builds in one run, frame by turns: between runs the numbers drift by more
than most changes give.

**R23.** The direction of the light has one home, the disc as the page shows it
(2027-01-01). `sky()` of a coast places the disc, `lane()` finds the water under it, and
`aim()` in `scene-day.js` turns that into the key: from the middle of the land to the range
under the disc. The disc is a lamp over a diorama. The ray from the eye to the disc is no
direction of light, because the camera of the cove looks down and that ray points under the
horizon. Only the height is a curve of the hour, and it has the shape of the arc of the disc.
Move a disc in `sky()`, and the shadows, the lit edge of the clouds and the beams follow. Do not
give any of them an angle of its own: the first version had one, and it stood up to 98 degrees
to the left while the disc hung near the middle. Starlight has no disc and keeps a fixed
direction. How hard the shadows are is `hardness()` in `scene-moods.js`, also in one place.
The march of a shadow steps over what is low and narrow: it starts 0.026 above the ground and its
first steps are 0.06 to 0.12 long at full quality. So `bakeLight()` gives every loose stone a skirt in the green channel,
where the firs are. Do not darken the sand beside a stone in the land, that shadow never turns.
The way of the beams is the `FAN` of a coast: the place they fall to and the angle between them.
