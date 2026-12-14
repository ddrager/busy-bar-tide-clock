// Saves what is on the BUSY Bar's screens as catalog screenshots.
//
//   npm run screenshot                              USB (10.0.4.20)
//   npm run screenshot -- --addr 192.168.1.229      Wi-Fi
//   npm run screenshot -- --name front-2 --back     pick the file name, add the back screen
//
// Writes screenshots/<name>.png at the screen's own size (72×16 front, 160×80 back), which is what
// the Apps Catalog wants, and <name>@8x.png, an enlarged copy for the README.

import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
import { BusyBar } from "@busy-app/busy-lib";

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const addr = option("addr") ?? "10.0.4.20";
const name = option("name") ?? "front-1";
const bar = new BusyBar({ addr, HTTPAccessPassword: option("password") });

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
  return out;
}

/** 8-bit RGBA PNG. */
function png(rgba, width, height) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function enlarge(rgba, width, height, factor) {
  const out = new Uint8Array(width * factor * height * factor * 4);
  for (let y = 0; y < height * factor; y++) {
    for (let x = 0; x < width * factor; x++) {
      const from = (Math.floor(y / factor) * width + Math.floor(x / factor)) * 4;
      out.set(rgba.subarray(from, from + 4), (y * width * factor + x) * 4);
    }
  }
  return out;
}

async function capture(display, width, height, file) {
  const rgba = await bar.DisplayScreenFrameGet({ display }, { dataType: "binary", format: "rgba" });
  if (rgba.length !== width * height * 4) {
    throw new Error(`expected ${width}×${height} RGBA, got ${rgba.length} bytes`);
  }
  // The catalog wants opaque pixels; the device reports unlit ones however it likes.
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;

  const dir = option("out") ?? "screenshots";
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${file}.png`, png(rgba, width, height));
  writeFileSync(`${dir}/${file}@8x.png`, png(enlarge(rgba, width, height, 8), width * 8, height * 8));
  console.log(`${dir}/${file}.png`);
}

await capture(0, 72, 16, name);
if (args.includes("--back")) await capture(1, 160, 80, name.replace("front", "back"));
