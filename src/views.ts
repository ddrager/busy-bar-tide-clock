// What is on the 72×16 screen: the sea across the middle, the next high tide in the sky above it
// and the next low tide in the deep water below.
//
//   ┌──────────────────────────┐      ┌──────────────────────────┐
//   │ ▲ 7:30p            8.2ft │      │ ▲ High             5h25m │
//   │ ~~~~~~~~~~~~~~~~~~~~~~~~ │      │ ~~~~~~~~~~~~~~~~~~~~~~~~ │
//   │ ▼ 3:16p            6.8ft │      │ ▼ Low              1h11m │
//   └──────────────────────────┘      └──────────────────────────┘
//     times and heights                 countdowns
//
// Whichever tide comes first is drawn at full brightness, the later one dimmed.

import { registerFontMaps, textWidth } from "@busy-app/busy-lib";
import { small } from "@busy-app/busy-lib/fonts";
import type { Element } from "./frame.ts";
import { ARROW_DOWN, ARROW_UP, DEEP, wave } from "./sea.ts";
import type { Settings } from "./settings.ts";
import { nextIndex, waterLevel, type Table, type Tide } from "./tides.ts";

registerFontMaps(small);

export const PAGES = 2;

const WIDTH = 72;

/** The small font draws its capitals on rows 2..6 of its line. */
const INK_TOP = 2;

/**
 * Capitals on rows 0..4 at the top and 10..14 at the bottom, which leaves the last row for the
 * tail of a "p". The sea has the rows between.
 */
const ROW_Y = [-INK_TOP, 10 - INK_TOP];

const ARROW_X = 1;
const TEXT_X = ARROW_X + 7;
const RIGHT = WIDTH - 1;

const WHITE = "#FFFFFFFF";
const DIM = "#8FA3B8FF";
const AQUA = "#00D9FFFF";
const AQUA_DIM = "#0090B4FF";
const SAND = "#FFC266FF";
const SAND_DIM = "#B4854AFF";

const pad = (n: number) => (n < 10 ? "0" : "") + n;

function clock(ms: number, clock24: boolean): string {
  const d = new Date(ms);
  const h = d.getHours();
  const m = pad(d.getMinutes());
  return clock24 ? `${pad(h)}:${m}` : `${h % 12 || 12}:${m}${h < 12 ? "a" : "p"}`;
}

function height(h: number, metric: boolean): string {
  return `${Math.abs(h) < 0.05 ? "0.0" : h.toFixed(1)}${metric ? "m" : "ft"}`;
}

function until(ms: number): string {
  const minutes = Math.max(0, Math.ceil(ms / 60000));
  if (minutes === 0) return "now";
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h${pad(minutes % 60)}m`;
}

function text(id: string, value: string, color: string, x: number, row: number): Element {
  return { id, type: "text", text: value, font: "small", color, x, y: ROW_Y[row]!, z_index: 2 };
}

/** Flush right: the last advance ends in a clear column that may hang past the edge. */
function textRight(id: string, value: string, color: string, row: number): Element {
  return text(id, value, color, RIGHT - textWidth(value, "small") + 1, row);
}

function arrow(id: string, high: boolean, row: number): Element {
  return {
    id,
    type: "xpmbitmap",
    data: high ? ARROW_UP : ARROW_DOWN,
    x: ARROW_X,
    y: ROW_Y[row]! + INK_TOP,
    z_index: 2,
  };
}

/** One tide on its row: the high tide on top, the low tide at the bottom. */
function line(
  out: Element[],
  tide: Tide,
  bright: boolean,
  approx: boolean,
  settings: Settings,
  page: number,
  now: number,
): void {
  const row = tide.high ? 0 : 1;
  const tint = tide.high ? (bright ? AQUA : AQUA_DIM) : bright ? SAND : SAND_DIM;
  const plain = bright ? WHITE : DIM;

  out.push(arrow(`arrow${row}`, tide.high, row));
  if (page === 0) {
    out.push(
      // "~" marks a time from the Open-Meteo model, which can be most of an hour out.
      text(`left${row}`, (approx ? "~" : "") + clock(tide.t, settings.clock24), plain, TEXT_X, row),
      textRight(`right${row}`, height(tide.h, settings.metric), tint, row),
    );
  } else {
    out.push(
      text(`left${row}`, tide.high ? "High" : "Low", tint, TEXT_X, row),
      textRight(`right${row}`, until(tide.t - now), plain, row),
    );
  }
}

/** The tide screen, or null when the table has nothing ahead of `now`. */
export function tideView(
  table: Table,
  settings: Settings,
  page: number,
  step: number,
  now: number,
): Element[] | null {
  const tides = table.tides;
  const i = nextIndex(tides, now);
  if (i < 0) return null;

  const out: Element[] = [DEEP, wave(waterLevel(tides, now), step)];

  // The next tide, and the first one after it that turns the other way.
  const next = tides[i]!;
  line(out, next, true, table.approx, settings, page, now);
  for (let k = i + 1; k < tides.length; k++) {
    if (tides[k]!.high !== next.high) {
      line(out, tides[k]!, false, table.approx, settings, page, now);
      break;
    }
  }

  return out;
}

/** Two lines around a mid-tide sea: loading and errors. */
export function noteView(top: string, bottom: string, step: number): Element[] {
  return [DEEP, wave(0.5, step), text("left0", top, AQUA, 2, 0), text("left1", bottom, WHITE, 2, 1)];
}
