// The sea: a swell that rolls across the whole 72-pixel screen, its surface riding higher or lower
// with the tide. Two waves of different lengths travel in opposite directions, so the surface
// never quite repeats itself to the eye.
//
// Only the band the surface moves through is a bitmap, redrawn on every step. The deep water under
// it never changes and is a gradient rectangle, sent once.

import type { Element } from "./frame.ts";

const WIDTH = 72;

/** Rows the surface can reach. Above is sky, below is the deep. */
const BAND_TOP = 5;
const BAND_ROWS = 5;
const DEEP_TOP = BAND_TOP + BAND_ROWS;
const DEEP_ROWS = 16 - DEEP_TOP;

/** Mean surface row at the lowest and the highest tide. */
const LOW_ROW = 8.4;
const HIGH_ROW = 7;

/** The long swell moves a pixel a step; the short chop drifts back at half that. */
const SWELL_LEN = 24;
const CHOP_LEN = 36;

/** Steps until both waves are back where they started. */
export const SEA_STEPS = 72;

const swell: number[] = [];
const chop: number[] = [];
for (let i = 0; i < SWELL_LEN; i++) swell.push(1.0 * Math.sin((2 * Math.PI * i) / SWELL_LEN));
for (let i = 0; i < CHOP_LEN; i++) chop.push(0.5 * Math.sin((4 * Math.PI * i) / CHOP_LEN));

/** The swell is this close to its top where the foam sits. */
const FOAM = 0.85;

const HEADER =
  `! XPM2\n${WIDTH} ${BAND_ROWS} 5 1\n` +
  ". c none\n" +
  "f c #E6FFFF\n" + // foam on the crests
  "a c #00D9FF\n" + // the lit surface
  "b c #0086E6\n" +
  "c c #003C9E\n"; // meets the top of the deep

const DEEP_COLORS = ["#003C9EFF", "#000A2EFF"];

/** By rows below the surface. */
const BODY = "abbc";

const surface: number[] = [];
const crest: boolean[] = [];

/** The band the surface moves through, for a tide level of 0..1. */
export function wave(level: number, step: number): Element {
  const mean = LOW_ROW - level * (LOW_ROW - HIGH_ROW);
  const back = step >> 1;

  for (let x = 0; x < WIDTH; x++) {
    const lift = swell[(x + step) % SWELL_LEN]!;
    surface[x] = Math.round(mean - lift - chop[(x + CHOP_LEN * 2 - back) % CHOP_LEN]!) - BAND_TOP;
    crest[x] = lift > FOAM;
  }

  let data = HEADER;
  for (let y = 0; y < BAND_ROWS; y++) {
    let line = "";
    for (let x = 0; x < WIDTH; x++) {
      const depth = y - surface[x]!;
      line += depth < 0 ? "." : depth === 0 && crest[x] ? "f" : depth > 3 ? "c" : BODY.charAt(depth);
    }
    data += y === BAND_ROWS - 1 ? line : `${line}\n`;
  }

  return { id: "wave", type: "xpmbitmap", data, x: 0, y: BAND_TOP, z_index: 1 };
}

/** The water under the band, darkening towards the bottom so text stays readable on it. */
export const DEEP: Element = {
  id: "deep",
  type: "rectangle",
  x: 0,
  y: DEEP_TOP,
  width: WIDTH,
  height: DEEP_ROWS,
  fill: "gradient_v",
  fill_colors: DEEP_COLORS,
  border_width: 0,
  z_index: 0,
};

/** 5×5 markers: a triangle pointing up for a high tide, down for a low one. */
export const ARROW_UP = "! XPM2\n5 5 2 1\n. c none\nx c #00D9FF\n.....\n..x..\n.xxx.\nxxxxx\n.....";
export const ARROW_DOWN = "! XPM2\n5 5 2 1\n. c none\nx c #FFC266\n.....\nxxxxx\n.xxx.\n..x..\n.....";
