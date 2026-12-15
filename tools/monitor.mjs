// Watches a running app over the HTTP API for stalls.
//
//   node tools/monitor.mjs [--addr 10.0.4.20] [--seconds 120] [--press 7]
//
// Polls the front screen several times a second. The sea moves once a second, so a longer gap
// between changes of its rows is a stall. Every --press seconds it sends OK and times how long the
// text rows take to change. Prints one line per stall and per press, then a summary.
import { BusyBar } from "@busy-app/busy-lib";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const bar = new BusyBar({ addr: opt("addr", "10.0.4.20") });
const seconds = Number(opt("seconds", 120));
const pressEvery = Number(opt("press", 7)) * 1000;
const STALL_MS = Number(opt("stall", 1700));

const rows = (f, a, b) => Buffer.from(f.buffer, f.byteOffset + a * 288, (b - a) * 288).toString("latin1");
const t0 = Date.now();
const at = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(6);

let sea = "", text = "", lastSea = Date.now(), pressedAt = 0, nextPress = Date.now() + pressEvery;
const stalls = [], delays = [];
let polls = 0, slowPolls = 0;

while (Date.now() - t0 < seconds * 1000) {
  const started = Date.now();
  let frame;
  try {
    frame = await bar.DisplayScreenFrameGet({ display: 0 }, { dataType: "binary", format: "rgba", timeout: 4000 });
  } catch (e) { console.log(at(), "poll failed:", e.message); continue; }
  const now = Date.now();
  polls++;
  if (now - started > 500) { slowPolls++; console.log(at(), `slow poll ${now - started} ms`); }

  const s = rows(frame, 5, 10), t = rows(frame, 0, 5) + rows(frame, 10, 15);
  if (s !== sea) {
    const gap = now - lastSea;
    if (sea && gap > STALL_MS) { stalls.push(gap); console.log(at(), `sea stalled ${gap} ms`); }
    sea = s; lastSea = now;
  }
  if (t !== text) {
    if (pressedAt) { const d = now - pressedAt; delays.push(d); console.log(at(), `OK took ${d} ms to show`); pressedAt = 0; }
    text = t;
  }
  if (pressedAt && now - pressedAt > 6000) { delays.push(Infinity); console.log(at(), "OK never showed (6 s)"); pressedAt = 0; }
  if (pressEvery > 0 && !pressedAt && now >= nextPress) {
    nextPress = now + pressEvery;
    pressedAt = Date.now();
    bar.InputSend({ key: "ok" }).catch((e) => console.log(at(), "press failed:", e.message));
  }
  await new Promise((r) => setTimeout(r, 120));
}
const fin = delays.filter(Number.isFinite);
console.log(`\n${polls} polls (${slowPolls} slow), ${stalls.length} stalls` + (stalls.length ? `, longest ${Math.max(...stalls)} ms` : "") +
  `; ${delays.length} presses` + (fin.length ? `, median ${fin.sort((a, b) => a - b)[fin.length >> 1]} ms, worst ${delays.includes(Infinity) ? "never" : Math.max(...fin) + " ms"}` : ""));
