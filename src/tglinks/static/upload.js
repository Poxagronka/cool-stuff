// sending things to the server, shared by the board pages and the wishlist:
// a gift's picture and both kinds of cover are shrunk here before they travel.

const BYTES = 1_000_000;

/** The answer and its status. A dead network is a status of 0, never a throw. */
export async function send(path, body, type = "application/json") {
  const headers = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = type;
  try {
    const r = await fetch(path, {
      method: "POST", headers,
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
    });
    // a session that ended is answered with a page and not with json
    const answer = await r.json().catch(() => ({}));
    const detail = typeof answer.detail === "string" ? answer.detail : "";
    return { ok: r.ok, status: r.status, item: answer.item, detail };
  } catch {
    return { ok: false, status: 0, detail: "" };
  }
}

/** Why a request failed, in words for a person. */
export function why(answer) {
  if (answer.status === 429) return "Too many tries. Wait a minute.";
  if (answer.status === 0) return "Could not reach the server.";
  if (answer.detail) return answer.detail;
  if (answer.status === 401 || answer.status === 403) return "You are signed out. Reload the page.";
  return "That did not work. Try again.";
}

/** A photo off a phone is many megabytes, and a card shows 400 pixels of it. */
export async function shrink(file, { side = 1200, square = false } = {}) {
  const bitmap = await createImageBitmap(file);
  // a cover keeps the middle of the picture, a gift keeps all of it
  const short = Math.min(bitmap.width, bitmap.height);
  const w = square ? short : bitmap.width, h = square ? short : bitmap.height;
  const scale = Math.min(1, side / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const pen = canvas.getContext("2d");
  // jpeg has no transparency, and a cut-out product belongs on white, not black
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(bitmap, (bitmap.width - w) / 2, (bitmap.height - h) / 2, w, h,
    0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const type of ["image/webp", "image/jpeg"]) {
    for (const quality of [.86, .7, .5]) {
      const blob = await new Promise(done => canvas.toBlob(done, type, quality));
      // safari answers a request for webp with a png
      if (blob?.type === type && blob.size < BYTES) return blob;
    }
  }
  throw new Error("too big");
}
