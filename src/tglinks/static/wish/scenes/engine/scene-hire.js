// the workers of a coast. it imports nothing, so that a page can put them to work while the
// scene itself is still on its way.
export function hire({ seed, reduced }) {
  const small = Math.min(innerWidth, innerHeight) < 700, request = { seed, small, flying: !reduced };
  const workers = [];
  let leave;
  const gone = new Promise((_, reject) => { leave = reject; });
  const ask = request => new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./scene-worker.js", import.meta.url), { type: "module" });
    const fail = e => { e.preventDefault(); reject(e); };
    workers.push(worker);
    worker.onerror = worker.onmessageerror = fail;
    worker.onmessage = ({ data }) => data?.error ? reject(data.error) : resolve(data);
    worker.postMessage(request);
  });
  const coast = ask(request);
  // a second one makes the waves meanwhile, and has nothing to do after that
  const tiles = ask({ tiles: true, small }).then(made => { workers.pop()?.terminate(); return made; });
  const made = Promise.race([gone, Promise.all([coast, tiles])]);
  made.catch(() => {}); // the one who waits for the coast hears of it
  return {
    request, workers, made,
    dismiss() {
      for (const worker of workers.splice(0)) worker.terminate();
      leave(new Error("dismissed"));
    },
  };
}
