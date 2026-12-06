// Rasterises out/<name>.svg into core-backend/internal/emails/art/<name>.png at 2x,
// because Gmail and Outlook don't display SVG in email. Run build.mjs first.
//
//   node tools/email-art/render.mjs [--chrome "<path to chrome or edge>"]

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { FIGURES, HEIGHT, WIDTH } from "./build.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEST = resolve(HERE, "../../core-backend/internal/emails/art");
const SCALE = 2;

const flag = process.argv.indexOf("--chrome");
const candidates = [
  flag > 0 ? process.argv[flag + 1] : null,
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);
const chrome = candidates.find((path) => existsSync(path));
if (!chrome) {
  console.error("No Chrome or Edge found; pass --chrome <path> or set CHROME_PATH.");
  process.exit(1);
}

mkdirSync(DEST, { recursive: true });
for (const name of Object.keys(FIGURES)) {
  const svg = join(HERE, "out", `${name}.svg`);
  const png = join(DEST, `${name}.png`);
  const run = spawnSync(chrome, [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    `--window-size=${WIDTH},${HEIGHT}`,
    `--force-device-scale-factor=${SCALE}`,
    "--default-background-color=ffffffff",
    `--screenshot=${png}`,
    pathToFileURL(svg).href,
  ]);
  if (run.status !== 0 || !existsSync(png)) {
    console.error(`failed to render ${name}:`, run.stderr?.toString());
    process.exit(1);
  }
  console.log(`${name}.png`, `${Math.round(statSync(png).size / 1024)} KB`);
}
