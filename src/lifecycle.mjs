// What has to be undone when dvk is stopped from outside (Ctrl+C, a CI timeout, a closed terminal):
// started services, teardown steps and the browser. Whoever starts one of those registers its
// closer here; a signal runs the closers that are still registered, then exits.
const SIGNALS = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
const REPEAT_MS = 1000;   // npm and npx pass a Ctrl+C on, so one key press can arrive twice

const open = new Set();
let stopping = 0;   // when the first signal arrived

/** True once a stop signal arrived: nothing new may be started. */
export const interrupted = () => stopping > 0;

/**
 * Wrap a cleanup function so that it runs at most once (every caller gets the same promise), also when
 * the process is stopped by a signal before anyone calls it. The signal handlers are only installed
 * while something is registered.
 * @param {() => Promise<void>|void} close
 * @returns {() => Promise<void>}
 */
export function closeOnExit(close) {
  let done;
  const once = () => (done ??= (async () => { try { await close(); } finally { forget(once); } })());
  if (!open.size) for (const s of Object.keys(SIGNALS)) process.on(s, onSignal);
  open.add(once);
  return once;
}

function forget(once) {
  open.delete(once);
  if (!open.size && !stopping) for (const s of Object.keys(SIGNALS)) process.off(s, onSignal);
}

async function onSignal(signal) {
  const code = SIGNALS[signal];
  if (stopping) { if (Date.now() - stopping > REPEAT_MS) process.exit(code); return; }
  stopping = Date.now();
  // the pipeline fails while its browser goes away and may exit on its own first: the code still says "stopped"
  process.once("exit", () => { process.exitCode = code; });
  // the reader of a pipe (`dvk build | tee log`) got the same Ctrl+C and is gone
  for (const s of [process.stdout, process.stderr]) s.on("error", () => {});
  console.error("\ninterrupted: stopping services and running teardown (Ctrl+C again to quit at once)");
  await Promise.allSettled([...open].map((close) => close()));
  process.exit(code);
}
