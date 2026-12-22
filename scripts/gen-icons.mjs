// One-off: node scripts/gen-icons.mjs renders src/app/icon.svg into public/icons and src/app/apple-icon.png (uses sharp, installed with next).
import sharp from "sharp";
import { readFileSync } from "node:fs";

const svg = readFileSync("src/app/icon.svg");
const background = "#a596ff";
const render = (size) => sharp(svg, { density: (72 * size) / 32 }).resize(size, size);

await render(192).png().toFile("public/icons/icon-192.png");
await render(512).png().toFile("public/icons/icon-512.png");
await render(180).flatten({ background }).png().toFile("src/app/apple-icon.png");
const inner = await render(360).png().toBuffer();
await sharp({ create: { width: 512, height: 512, channels: 4, background } })
  .composite([{ input: inner, gravity: "center" }])
  .png()
  .toFile("public/icons/maskable-512.png");
