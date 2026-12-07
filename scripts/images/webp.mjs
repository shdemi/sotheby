/**
 * Timeline pictures are WebP: same size in pixels, quality 86. Needs Python with Pillow.
 *
 *   import { toWebp, webpPath } from "../images/webp.mjs";
 *   toWebp([[sourceFile, targetFile], ...]);   // absolute paths
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CODE = `
import json, os, sys
from PIL import Image
for src, dest in json.load(sys.stdin):
    with Image.open(src) as im:
        alpha = im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info
        out = im.convert("RGBA" if alpha else "RGB")
        out.save(dest + ".tmp", "WEBP", quality=86, method=6, use_sharp_yuv=True)
    os.replace(dest + ".tmp", dest)
`;

/** `a/b.png` -> `a/b.webp` */
export const webpPath = (file) => String(file).replace(/\.(png|jpe?g)$/i, ".webp");

export function toWebp(pairs) {
  if (!pairs.length) return;
  for (const [, dest] of pairs) fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    execFileSync("python", ["-X", "utf8", "-P", "-c", CODE], { input: JSON.stringify(pairs), stdio: ["pipe", "inherit", "pipe"] });
  } catch (err) {
    throw new Error(`WebP conversion failed (it needs Python with Pillow: pip install pillow)\n${err.stderr || err.message}`);
  }
}

/** Writes a downloaded picture as WebP. A picture that is WebP already is written as it is. */
export function writeWebp(buf, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (buf.toString("latin1", 0, 4) === "RIFF") return fs.writeFileSync(dest, buf);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "webp-"));
  try {
    const src = path.join(dir, "source");
    fs.writeFileSync(src, buf);
    toWebp([[src, dest]]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
