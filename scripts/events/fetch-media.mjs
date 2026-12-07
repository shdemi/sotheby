#!/usr/bin/env node
/**
 * Download original-resolution (Full HD / `orig`) images from X (Twitter)
 * and BiliBili posts into `images/media_fetch/<patch>/`.
 *
 * Usage:
 *   node scripts/events/fetch-media.mjs --patch 3.7 https://x.com/user/status/1234567890
 *   node scripts/events/fetch-media.mjs --patch 4.1 https://www.bilibili.com/opus/1262988393187377187
 *   node scripts/events/fetch-media.mjs --patch 3.7 --prefix overview <url>
 *   node scripts/events/fetch-media.mjs --patch 4.1 --slice 2500 <url>
 *   node scripts/events/fetch-media.mjs --patch 4.1 --no-slice <url>
 *   node scripts/events/fetch-media.mjs --slice-dir images/media_fetch/4.1
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const MEDIA_FETCH_ROOT = path.join(ROOT, "images", "media_fetch");

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/* ------------------------------------------------------------------ *
 * CLI parsing
 * ------------------------------------------------------------------ */

function parseArgs(argv) {
  const opts = {
    patch: null,
    out: null,
    prefix: null,
    sliceHeight: 2500,
    overlap: 800,
    keepOriginal: false,
    sliceDir: null,
    includeQuote: false,
    dryRun: false,
    urls: [],
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--patch" || arg === "-p") {
      opts.patch = argv[++i];
    } else if (arg === "--out" || arg === "-o") {
      opts.out = argv[++i];
    } else if (arg === "--prefix") {
      opts.prefix = argv[++i];
    } else if (arg === "--slice") {
      opts.sliceHeight = Math.max(0, Number(argv[++i]) || 0);
    } else if (arg === "--overlap") {
      opts.overlap = Math.max(0, Number(argv[++i]) || 0);
    } else if (arg === "--no-slice") {
      opts.sliceHeight = 0;
    } else if (arg === "--keep-original") {
      opts.keepOriginal = true;
    } else if (arg === "--slice-dir") {
      opts.sliceDir = argv[++i];
    } else if (arg === "--include-quote") {
      opts.includeQuote = true;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else if (arg.startsWith("-")) {
      console.error(`Unknown option: ${arg}`);
      process.exit(1);
    } else {
      opts.urls.push(arg);
    }
  }

  if (!opts.sliceDir && !opts.urls.length) {
    printHelp();
    process.exit(1);
  }
  if (!opts.sliceDir && !opts.out && !opts.patch) {
    console.error("Error: specify --patch <version> (e.g. --patch 3.7) or --out <dir>.");
    process.exit(1);
  }
  return opts;
}

function printHelp() {
  console.log(`Usage:
  node scripts/events/fetch-media.mjs --patch <version> [options] <url...>
  node scripts/events/fetch-media.mjs --slice-dir <dir> [--slice 2500] [--keep-original]

Options:
  --patch, -p <ver>   Target patch subfolder under images/media_fetch/<ver>/
  --out, -o <dir>     Custom output directory (overrides --patch)
  --prefix <name>     Custom filename prefix (default: <platform>_<postId>)
  --slice <px>        Auto-slice tall images into chunks of <px> height (default: 2500; 0 = off)
  --overlap <px>      Vertical overlap between consecutive slices (default: 800; prevents cutting banners in half)
  --no-slice          Disable automatic slicing of tall images
  --keep-original     Keep the original tall image alongside its slices
  --slice-dir <dir>   Slice existing tall images in <dir> without fetching URLs
  --include-quote     Also fetch images from quoted tweet on X
  --dry-run           List resolved Full HD image URLs without downloading
  --help, -h          Show this help

Supported links:
  - X / Twitter: x.com/<user>/status/<id>, twitter.com/<user>/status/<id>, X Articles
  - BiliBili:    t.bilibili.com/<id>, bilibili.com/opus/<id>, bilibili.com/read/cv<id>, b23.tv/<code>`);
}

/* ------------------------------------------------------------------ *
 * URL normalization & image header inspection
 * ------------------------------------------------------------------ */

function toOrigTwitterUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.hostname.endsWith("twimg.com") && u.pathname.includes("/media/")) {
      const m = u.pathname.match(/^(.*)\.(jpg|jpeg|png|webp)$/i);
      if (m) {
        u.pathname = m[1];
        const ext = m[2].toLowerCase() === "jpeg" ? "jpg" : m[2].toLowerCase();
        u.searchParams.set("format", ext);
      } else if (!u.searchParams.has("format")) {
        u.searchParams.set("format", "jpg");
      }
      u.searchParams.set("name", "orig");
      return u.toString();
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

function toOrigBiliUrl(rawUrl) {
  let s = String(rawUrl || "").trim();
  if (!s) return "";
  if (s.startsWith("//")) s = "https:" + s;
  if (s.startsWith("http://")) s = "https://" + s.slice(7);
  // Strip hdslb resize/webp suffix like @1048w_...webp to get the original upload
  const atIdx = s.indexOf("@");
  if (atIdx > 0 && s.includes("hdslb.com")) {
    s = s.slice(0, atIdx);
  }
  return s;
}

function detectImageFormat(buf, contentType = "", fallbackUrl = "") {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpg";
  }
  if (
    buf.length >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  if (buf.length >= 6 && buf.toString("ascii", 0, 4) === "GIF8") {
    return "gif";
  }
  const ct = String(contentType).toLowerCase();
  if (ct.includes("png")) return "png";
  if (ct.includes("jpeg") || ct.includes("jpg")) return "jpg";
  if (ct.includes("webp")) return "webp";
  if (ct.includes("gif")) return "gif";

  const m = fallbackUrl.match(/[.?&](?:format=)?(png|jpg|jpeg|webp|gif)\b/i);
  if (m) return m[1].toLowerCase() === "jpeg" ? "jpg" : m[1].toLowerCase();
  return "jpg";
}

function readImageDimensions(buf, ext) {
  try {
    if (ext === "png" && buf.length >= 24) {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    }
    if (ext === "gif" && buf.length >= 10) {
      return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    }
    if (ext === "jpg") {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = buf[i + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          i += 2;
          continue;
        }
        const len = buf.readUInt16BE(i + 2);
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        }
        if (len < 2) break;
        i += 2 + len;
      }
    }
    if (ext === "webp" && buf.length >= 30) {
      const chunk = buf.toString("ascii", 12, 16);
      if (chunk === "VP8X") {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return { w, h };
      }
      if (chunk === "VP8 " && buf.length >= 30) {
        const w = buf.readUInt16LE(26) & 0x3fff;
        const h = buf.readUInt16LE(28) & 0x3fff;
        return { w, h };
      }
      if (chunk === "VP8L" && buf.length >= 25) {
        const bits = buf.readUInt32LE(21);
        const w = (bits & 0x3fff) + 1;
        const h = ((bits >> 14) & 0x3fff) + 1;
        return { w, h };
      }
    }
  } catch {
    // Ignore dimension parse failures
  }
  return null;
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/* ------------------------------------------------------------------ *
 * Vertical image slicer (Windows .NET System.Drawing, 1:1 pixel copy)
 * ------------------------------------------------------------------ */

function sliceTallImage(filePath, sliceHeight, { overlap = 800, keepOriginal = false } = {}) {
  const dir = path.dirname(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath, ext);
  const outExt = ext === ".png" ? ".png" : ".jpg";
  const sliceDir = path.join(dir, base);
  fs.mkdirSync(sliceDir, { recursive: true });
  const safeOverlap = Math.min(overlap, Math.floor(sliceHeight * 0.6));

  const psScript = `
$ProgressPreference = 'SilentlyContinue'
$SrcPath = $env:SLICE_SRC
$OutDir = $env:SLICE_DIR
$OutExt = $env:SLICE_EXT
$SliceH = [int]$env:SLICE_H
$StepH = [Math]::Max(1, $SliceH - [int]$env:SLICE_OVERLAP)
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile($SrcPath)
try {
  $w = $img.Width
  $h = $img.Height
  if ($h -le $SliceH) { exit 0 }

  $jpegCodec = $null
  $encParams = $null
  if ($OutExt -eq ".jpg") {
    $jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1
    $encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]95)
  }

  $y = 0
  $part = 1
  while ($y -lt $h) {
    $ch = [Math]::Min($SliceH, $h - $y)
    $pf = if ($OutExt -eq ".png") { [System.Drawing.Imaging.PixelFormat]::Format32bppArgb } else { [System.Drawing.Imaging.PixelFormat]::Format24bppRgb }
    $bmp = New-Object System.Drawing.Bitmap($w, $ch, $pf)
    $gfx = [System.Drawing.Graphics]::FromImage($bmp)
    try {
      $gfx.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
      $gfx.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
      $gfx.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
      $destRect = New-Object System.Drawing.Rectangle(0, 0, $w, $ch)
      $srcRect = New-Object System.Drawing.Rectangle(0, $y, $w, $ch)
      $gfx.DrawImage($img, $destRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
    } finally {
      $gfx.Dispose()
    }
    $partName = "p{0:D2}{1}" -f $part, $OutExt
    $destPath = Join-Path $OutDir $partName
    try {
      if ($OutExt -eq ".jpg") {
        $bmp.Save($destPath, $jpegCodec, $encParams)
      } else {
        $bmp.Save($destPath, [System.Drawing.Imaging.ImageFormat]::Png)
      }
    } finally {
      $bmp.Dispose()
    }
    $size = (Get-Item $destPath).Length
    Write-Output "$partName|$w|$ch|$size"
    if ($y + $ch -ge $h) { break }
    $y += $StepH
    $part++
  }
} finally {
  $img.Dispose()
}
`;

  const encoded = Buffer.from(psScript, "utf16le").toString("base64");
  const raw = execFileSync(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        SLICE_SRC: filePath,
        SLICE_DIR: sliceDir,
        SLICE_EXT: outExt,
        SLICE_H: String(sliceHeight),
        SLICE_OVERLAP: String(safeOverlap),
      },
    }
  );

  const parts = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [fileName, w, h, size] = line.split("|");
      return { fileName: `${base}/${fileName}`, w: Number(w), h: Number(h), size: Number(size) };
    });

  if (!parts.length) {
    fs.rmdirSync(sliceDir);
  } else if (!keepOriginal) {
    fs.unlinkSync(filePath);
  }
  return parts;
}

/* ------------------------------------------------------------------ *
 * X / Twitter extractor (FxTwitter primary, VxTwitter fallback)
 * ------------------------------------------------------------------ */

function parseTwitterUrl(rawUrl) {
  const m = rawUrl.match(
    /(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com)\/([^/]+)\/status\/(\d+)/i
  );
  if (m) return { user: m[1], id: m[2] };
  const m2 = rawUrl.match(/(?:x\.com|twitter\.com)\/i\/status\/(\d+)/i);
  if (m2) return { user: "i", id: m2[1] };
  return null;
}

function collectArticleImages(node, out) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectArticleImages(item, out);
    return;
  }
  if (typeof node.original_img_url === "string" && node.original_img_url.startsWith("http")) {
    out.push(node.original_img_url);
  }
  for (const val of Object.values(node)) {
    if (typeof val === "object" && val !== null) {
      collectArticleImages(val, out);
    }
  }
}

async function extractTwitter(rawUrl, { includeQuote }) {
  const parsed = parseTwitterUrl(rawUrl);
  if (!parsed) throw new Error(`Could not parse X/Twitter status URL: ${rawUrl}`);

  const fxEndpoint =
    parsed.user && parsed.user !== "i"
      ? `https://api.fxtwitter.com/${parsed.user}/status/${parsed.id}`
      : `https://api.fxtwitter.com/status/${parsed.id}`;

  let tweet = null;
  let sourceApi = "fxtwitter";

  const fxRes = await fetch(fxEndpoint, {
    headers: { "User-Agent": UA, Accept: "application/json" },
  });

  if (fxRes.ok) {
    const json = await fxRes.json();
    if (json && json.tweet) tweet = json.tweet;
  }

  if (!tweet) {
    sourceApi = "vxtwitter";
    const vxEndpoint = `https://api.vxtwitter.com/${parsed.user || "i"}/status/${parsed.id}`;
    const vxRes = await fetch(vxEndpoint, {
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
    if (!vxRes.ok) {
      throw new Error(`Both FxTwitter (${fxRes.status}) and VxTwitter (${vxRes.status}) failed for ${rawUrl}`);
    }
    const vx = await vxRes.json();
    const urls = (vx.media_extended || [])
      .filter((m) => m.type === "image")
      .map((m) => toOrigTwitterUrl(m.url));
    return {
      platform: "x",
      postId: parsed.id,
      author: vx.user_screen_name || parsed.user,
      title: (vx.text || "").split("\n")[0].slice(0, 90),
      images: [...new Set(urls)],
      referer: "https://x.com/",
      sourceApi,
    };
  }

  const rawImages = [];
  const collectFromTweet = (t) => {
    if (!t) return;
    if (Array.isArray(t.media?.photos)) {
      for (const p of t.media.photos) {
        if (p?.url) rawImages.push(p.url);
      }
    }
    if (Array.isArray(t.media?.all)) {
      for (const m of t.media.all) {
        if (m?.type === "photo" && m.url) rawImages.push(m.url);
      }
    }
    if (t.article) {
      collectArticleImages(t.article, rawImages);
    }
  };

  collectFromTweet(tweet);
  if (includeQuote && tweet.quote) {
    collectFromTweet(tweet.quote);
  } else if (!includeQuote && tweet.quote?.media?.photos?.length) {
    console.log(
      `  Note: quoted tweet by @${tweet.quote.author?.screen_name || "?"} has ${tweet.quote.media.photos.length} photo(s) (pass --include-quote to fetch them too).`
    );
  }

  const images = [...new Set(rawImages.map(toOrigTwitterUrl))];
  const title =
    tweet.article?.title ||
    String(tweet.text || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 90);

  return {
    platform: "x",
    postId: parsed.id,
    author: tweet.author?.screen_name || parsed.user,
    title,
    images,
    referer: "https://x.com/",
    sourceApi,
  };
}

/* ------------------------------------------------------------------ *
 * BiliBili extractor (Dynamic / Opus / Read Column / b23.tv)
 * ------------------------------------------------------------------ */

async function resolveRedirect(url) {
  const res = await fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": UA },
  });
  return res.url || url;
}

function biliHeaders() {
  const headers = {
    "User-Agent": UA,
    Referer: "https://www.bilibili.com/",
    Accept: "application/json, text/plain, */*",
  };
  if (process.env.BILIBILI_COOKIE) {
    headers.Cookie = process.env.BILIBILI_COOKIE;
  }
  return headers;
}

function collectBiliOpusImages(node, out) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectBiliOpusImages(item, out);
    return;
  }
  if (Array.isArray(node.pics)) {
    for (const p of node.pics) {
      if (p?.url) out.push(p.url);
    }
  }
  if (Array.isArray(node.items)) {
    for (const it of node.items) {
      if (typeof it?.src === "string" && it.src.includes("hdslb.com")) out.push(it.src);
    }
  }
  if (Array.isArray(node.covers)) {
    for (const c of node.covers) {
      if (typeof c === "string" && c.includes("hdslb.com")) out.push(c);
    }
  }
  for (const val of Object.values(node)) {
    if (typeof val === "object" && val !== null) {
      collectBiliOpusImages(val, out);
    }
  }
}

async function extractBilibiliDynamicOrOpus(id) {
  const apiUrl = `https://api.bilibili.com/x/polymer/web-dynamic/v1/detail?id=${id}&features=itemOpusStyle`;
  const res = await fetch(apiUrl, { headers: biliHeaders() });
  const rawImages = [];
  let author = "";
  let title = "";

  if (res.ok) {
    const json = await res.json();
    if (json.code === 0 && json.data?.item) {
      const item = json.data.item;
      author = item.modules?.module_author?.name || "";
      const dyn = item.modules?.module_dynamic;
      const major = dyn?.major;
      title =
        major?.opus?.title ||
        major?.article?.title ||
        dyn?.desc?.text ||
        major?.opus?.summary?.text ||
        "";
      collectBiliOpusImages(major, rawImages);
    }
  }

  // Fallback to opus HTML if API returned no images or hit risk control
  if (!rawImages.length) {
    const htmlRes = await fetch(`https://www.bilibili.com/opus/${id}`, {
      headers: { ...biliHeaders(), Accept: "text/html" },
    });
    if (htmlRes.ok) {
      const html = await htmlRes.text();
      const matches = html.match(/https?:\/\/i[0-2]\.hdslb\.com\/bfs\/(?:new_dyn|album|opus|article)\/[^"'\\\s)]+/g) || [];
      for (const m of matches) rawImages.push(m);
    }
  }

  const images = [...new Set(rawImages.map(toOrigBiliUrl).filter(Boolean))];
  return {
    platform: "bili",
    postId: id,
    author: author || "bilibili",
    title: String(title).replace(/\s+/g, " ").trim().slice(0, 90),
    images,
    referer: "https://www.bilibili.com/",
    sourceApi: "bilibili-dynamic",
  };
}

async function extractBilibiliRead(cvId) {
  const url = `https://www.bilibili.com/read/cv${cvId}`;
  const res = await fetch(url, {
    headers: { ...biliHeaders(), Accept: "text/html" },
  });
  if (!res.ok) throw new Error(`BiliBili read HTTP ${res.status} for ${url}`);
  const html = await res.text();

  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s*-\s*哔哩哔哩.*$/, "").trim() : "";

  const rawImages = [];
  const imgMatches =
    html.match(/(?:https?:)?\/\/i[0-2]\.hdslb\.com\/bfs\/(?:article|new_dyn|opus|album)\/[^"'\\\s<>)]+/g) || [];
  for (const m of imgMatches) {
    if (/watermark|banner_bg|default_banner/i.test(m)) continue;
    rawImages.push(m);
  }

  const images = [...new Set(rawImages.map(toOrigBiliUrl).filter(Boolean))];
  return {
    platform: "bili",
    postId: `cv${cvId}`,
    author: "bilibili",
    title: title.slice(0, 90),
    images,
    referer: "https://www.bilibili.com/",
    sourceApi: "bilibili-read",
  };
}

async function extractBilibili(rawUrl) {
  let url = rawUrl;
  if (/b23\.tv\//i.test(url)) {
    url = await resolveRedirect(url);
  }
  const readMatch = url.match(/bilibili\.com\/read\/cv(\d+)/i);
  if (readMatch) return extractBilibiliRead(readMatch[1]);

  const dynMatch = url.match(/(?:t\.bilibili\.com|bilibili\.com\/(?:opus|dynamic))\/(\d+)/i);
  if (dynMatch) return extractBilibiliDynamicOrOpus(dynMatch[1]);

  throw new Error(`Unsupported BiliBili URL format: ${url}`);
}

/* ------------------------------------------------------------------ *
 * Main download loop
 * ------------------------------------------------------------------ */

async function extractPost(rawUrl, opts) {
  if (/(?:x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com)\//i.test(rawUrl)) {
    return extractTwitter(rawUrl, opts);
  }
  if (/(?:bilibili\.com|b23\.tv)\//i.test(rawUrl)) {
    return extractBilibili(rawUrl);
  }
  throw new Error(`Unsupported URL (expected X/Twitter or BiliBili): ${rawUrl}`);
}

async function downloadImage(url, referer) {
  const res = await fetch(url, {
    headers: {
      "User-Agent": UA,
      Referer: referer,
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const contentType = res.headers.get("content-type") || "";
  return { buf, contentType };
}

function sanitizeSegment(s) {
  return String(s || "")
    .trim()
    .replace(/[<>:"/\\|?*]+/g, "_")
    .replace(/\s+/g, "_");
}

async function runSliceDir(opts) {
  const dir = path.resolve(ROOT, opts.sliceDir);
  if (!fs.existsSync(dir)) {
    throw new Error(`Directory not found: ${dir}`);
  }
  if (!opts.sliceHeight) {
    throw new Error("Specify a positive --slice height (default: 2500).");
  }
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && /\.(jpg|jpeg|png)$/i.test(e.name) && !/_p\d{2}\.(jpg|jpeg|png)$/i.test(e.name))
    .map((e) => e.name)
    .sort();

  let slicedCount = 0;
  let totalParts = 0;

  for (const name of entries) {
    const fullPath = path.join(dir, name);
    const buf = fs.readFileSync(fullPath);
    const ext = detectImageFormat(buf, "", name);
    const dims = readImageDimensions(buf, ext);
    if (!dims || dims.h <= opts.sliceHeight) {
      continue;
    }
    console.log(`Slicing ${name} (${dims.w}x${dims.h}) into <= ${opts.sliceHeight}px chunks...`);
    const parts = sliceTallImage(fullPath, opts.sliceHeight, {
      overlap: opts.overlap,
      keepOriginal: opts.keepOriginal,
    });
    slicedCount++;
    totalParts += parts.length;
    for (const p of parts) {
      console.log(`  -> ${p.fileName}  (${p.w}x${p.h}, ${formatBytes(p.size)})`);
    }
  }

  const relDir = path.relative(ROOT, dir).replace(/\\/g, "/");
  console.log(`\nDone! Sliced ${slicedCount} tall image(s) into ${totalParts} chunk(s) in ${relDir}/`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.sliceDir) {
    await runSliceDir(opts);
    return;
  }

  const outDir = opts.out
    ? path.resolve(ROOT, opts.out)
    : path.join(MEDIA_FETCH_ROOT, sanitizeSegment(opts.patch));

  if (!opts.dryRun) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  let totalSaved = 0;

  for (let uIdx = 0; uIdx < opts.urls.length; uIdx++) {
    const rawUrl = opts.urls[uIdx];
    console.log(`\nFetching post: ${rawUrl}`);
    const post = await extractPost(rawUrl, opts);
    console.log(
      `  Source: ${post.sourceApi} | Author: ${post.author} | Found: ${post.images.length} image(s)`
    );
    if (post.title) {
      console.log(`  Text:   ${post.title}`);
    }

    if (!post.images.length) {
      console.warn("  Warning: no images found in this post.");
      continue;
    }

    const basePrefix = opts.prefix
      ? opts.urls.length > 1
        ? `${sanitizeSegment(opts.prefix)}_${uIdx + 1}`
        : sanitizeSegment(opts.prefix)
      : `${post.platform}_${post.postId}`;

    for (let i = 0; i < post.images.length; i++) {
      const imgUrl = post.images[i];
      const idxStr = String(i + 1).padStart(2, "0");

      if (opts.dryRun) {
        console.log(`  [${i + 1}/${post.images.length}] ${imgUrl}`);
        continue;
      }

      const { buf, contentType } = await downloadImage(imgUrl, post.referer);
      const ext = detectImageFormat(buf, contentType, imgUrl);
      const dims = readImageDimensions(buf, ext);
      const fileName = `${basePrefix}_${idxStr}.${ext}`;
      const destPath = path.join(outDir, fileName);
      fs.writeFileSync(destPath, buf);

      const dimStr = dims ? `${dims.w}x${dims.h}` : "unknown";
      console.log(
        `  [${i + 1}/${post.images.length}] ${fileName}  (${dimStr}, ${formatBytes(buf.length)})`
      );

      if (opts.sliceHeight > 0 && dims && dims.h > opts.sliceHeight && (ext === "jpg" || ext === "png")) {
        const parts = sliceTallImage(destPath, opts.sliceHeight, {
          overlap: opts.overlap,
          keepOriginal: opts.keepOriginal,
        });
        totalSaved += parts.length + (opts.keepOriginal ? 1 : 0);
        for (const p of parts) {
          console.log(`      -> ${p.fileName}  (${p.w}x${p.h}, ${formatBytes(p.size)})`);
        }
      } else {
        totalSaved++;
      }
    }
  }

  const relOut = path.relative(ROOT, outDir).replace(/\\/g, "/");
  if (opts.dryRun) {
    console.log(`\nDry run complete. Target folder would be: ${relOut}/`);
  } else {
    console.log(`\nDone! Saved ${totalSaved} Full HD image(s) to ${relOut}/`);
  }
}

main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
