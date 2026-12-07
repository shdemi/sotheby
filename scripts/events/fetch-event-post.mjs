#!/usr/bin/env node
/**
 * Fetch a single Reverse: 1999 event post from X (Twitter) or BiliBili:
 *   1. Downloads the primary (1st) Full HD image directly into `images/events/`.
 *   2. Parses patch version, event title, dates, and description from post text
 *      with zero AI tokens.
 *   3. Matches & updates `content/patch_overviews/<patch>.json` (setting `banner`
 *      and filling missing dates), or adds a new event with `--add`.
 *
 * Usage:
 *   node scripts/events/fetch-event-post.mjs <url>
 *   node scripts/events/fetch-event-post.mjs <url> --patch 4.0
 *   node scripts/events/fetch-event-post.mjs <url> --match "Log in to get an Unowned 6-star Character"
 *   node scripts/events/fetch-event-post.mjs <url> --add --category "Sign-In"
 *   node scripts/events/fetch-event-post.mjs <url> --dry-run
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeWebp } from "../images/webp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const EVENTS_IMG_DIR = path.join(ROOT, "images", "events");
const OVERVIEWS_DIR = path.join(ROOT, "content", "patch_overviews");

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/* ------------------------------------------------------------------ *
 * CLI parsing
 * ------------------------------------------------------------------ */

function parseArgs(argv) {
  const opts = {
    url: null,
    patch: null,
    server: "auto",
    match: null,
    add: false,
    category: null,
    title: null,
    imageIndex: 1,
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--patch" || a === "-p") opts.patch = argv[++i];
    else if (a === "--server" || a === "-s") opts.server = (argv[++i] || "auto").toLowerCase();
    else if (a === "--match" || a === "-m") opts.match = argv[++i];
    else if (a === "--add") opts.add = true;
    else if (a === "--category" || a === "-c") opts.category = argv[++i];
    else if (a === "--title" || a === "-t") opts.title = argv[++i];
    else if (a === "--image-index" || a === "-i") opts.imageIndex = Math.max(1, Number(argv[++i]) || 1);
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--help" || a === "-h") {
      printHelp();
      process.exit(0);
    } else if (a.startsWith("-")) {
      console.error(`Unknown option: ${a}`);
      process.exit(1);
    } else if (!opts.url) {
      opts.url = a;
    }
  }

  if (!opts.url) {
    printHelp();
    process.exit(1);
  }
  return opts;
}

function printHelp() {
  console.log(`Usage:
  node scripts/events/fetch-event-post.mjs <url> [options]

Options:
  --patch, -p <ver>        Patch version (auto-detected from post hashtags if omitted)
  --server, -s <cn|global> Server tag (default: auto-detected from platform/author)
  --match, -m <title>      Explicitly target an event title in content/patch_overviews/<ver>.json
  --add                    Append as a new event if no existing event matches
  --category, -c <cat>     Category when adding a new event (auto-inferred if omitted)
  --title, -t <text>       Custom title when adding a new event
  --image-index, -i <n>    1-based image index to use as banner (default: 1)
  --dry-run                Preview parsed info & match without writing files
  --help, -h               Show this help`);
}

/* ------------------------------------------------------------------ *
 * Image helpers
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
  const atIdx = s.indexOf("@");
  if (atIdx > 0 && s.includes("hdslb.com")) s = s.slice(0, atIdx);
  return s;
}

function detectImageFormat(buf, contentType = "", fallbackUrl = "") {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    return "webp";
  }
  const ct = String(contentType).toLowerCase();
  if (ct.includes("png")) return "png";
  if (ct.includes("webp")) return "webp";
  if (ct.includes("jpeg") || ct.includes("jpg")) return "jpg";
  const m = fallbackUrl.match(/[.?&](?:format=)?(png|jpg|jpeg|webp)\b/i);
  if (m) return m[1].toLowerCase() === "jpeg" ? "jpg" : m[1].toLowerCase();
  return "jpg";
}

function readImageDimensions(buf, ext) {
  try {
    if (ext === "png" && buf.length >= 24) {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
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
        return {
          w: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)),
          h: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)),
        };
      }
      if (chunk === "VP8 ") return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (chunk === "VP8L") {
        const bits = buf.readUInt32LE(21);
        return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Fetch post metadata + image URLs (X / BiliBili)
 * ------------------------------------------------------------------ */

async function fetchTwitterPost(rawUrl) {
  const m = rawUrl.match(
    /(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com)\/([^/]+)\/status\/(\d+)/i
  );
  if (!m) throw new Error(`Invalid X/Twitter URL: ${rawUrl}`);
  const [, user, id] = m;

  const fxUrl =
    user && user !== "i"
      ? `https://api.fxtwitter.com/${user}/status/${id}`
      : `https://api.fxtwitter.com/status/${id}`;
  const fxRes = await fetch(fxUrl, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (fxRes.ok) {
    const json = await fxRes.json();
    const t = json?.tweet;
    if (t) {
      const imgs = [];
      for (const p of t.media?.photos || []) if (p?.url) imgs.push(toOrigTwitterUrl(p.url));
      for (const a of t.media?.all || []) if (a?.type === "photo" && a.url) imgs.push(toOrigTwitterUrl(a.url));
      return {
        platform: "x",
        postId: id,
        author: t.author?.screen_name || user,
        createdAt: t.created_at || "",
        text: t.text || "",
        images: [...new Set(imgs)],
        referer: "https://x.com/",
      };
    }
  }

  const vxRes = await fetch(`https://api.vxtwitter.com/${user}/status/${id}`, {
    headers: { "User-Agent": UA, Accept: "application/json" },
  });
  if (!vxRes.ok) throw new Error(`Failed to fetch X post (${fxRes.status}/${vxRes.status})`);
  const vx = await vxRes.json();
  return {
    platform: "x",
    postId: id,
    author: vx.user_screen_name || user,
    createdAt: vx.date || "",
    text: vx.text || "",
    images: (vx.media_extended || []).filter((x) => x.type === "image").map((x) => toOrigTwitterUrl(x.url)),
    referer: "https://x.com/",
  };
}

async function fetchBiliPost(rawUrl) {
  let url = rawUrl;
  if (/b23\.tv\//i.test(url)) {
    const r = await fetch(url, { redirect: "follow", headers: { "User-Agent": UA } });
    url = r.url || url;
  }
  const m = url.match(/(?:t\.bilibili\.com|bilibili\.com\/(?:opus|dynamic))\/(\d+)/i);
  if (!m) throw new Error(`Unsupported BiliBili URL: ${url}`);
  const id = m[1];

  const headers = {
    "User-Agent": UA,
    Referer: "https://www.bilibili.com/",
    Accept: "application/json, text/plain, */*",
  };
  if (process.env.BILIBILI_COOKIE) headers.Cookie = process.env.BILIBILI_COOKIE;

  const res = await fetch(
    `https://api.bilibili.com/x/polymer/web-dynamic/v1/detail?id=${id}&features=itemOpusStyle`,
    { headers }
  );
  if (!res.ok) throw new Error(`BiliBili HTTP ${res.status}`);
  const json = await res.json();
  const item = json?.data?.item;
  if (!item) throw new Error(`BiliBili post not found (code=${json?.code})`);

  const author = item.modules?.module_author?.name || "bilibili";
  const ts = item.modules?.module_author?.pub_ts;
  const createdAt = ts ? new Date(ts * 1000).toISOString() : "";
  const dyn = item.modules?.module_dynamic;
  const major = dyn?.major;
  const text = [major?.opus?.title, dyn?.desc?.text, major?.opus?.summary?.text].filter(Boolean).join("\n");

  const imgs = [];
  for (const p of major?.opus?.pics || []) if (p?.url) imgs.push(toOrigBiliUrl(p.url));
  for (const it of major?.draw?.items || []) if (it?.src) imgs.push(toOrigBiliUrl(it.src));

  return {
    platform: "bili",
    postId: id,
    author,
    createdAt,
    text,
    images: [...new Set(imgs)],
    referer: "https://www.bilibili.com/",
  };
}

/* ------------------------------------------------------------------ *
 * Text parser (version, title, dates, category) — 0 AI tokens
 * ------------------------------------------------------------------ */

function normalizePostText(raw) {
  // @Reverse1999_GL uses Unicode Lisu letter tone mya ti (ꓸ) as a period in hashtags/sentences
  return String(raw || "").replace(/ꓸ/g, ".").trim();
}

function parseVersion(text) {
  const m =
    text.match(/#Reverse1999Ver(\d+\.\d+)/i) ||
    text.match(/#重返未来(\d+\.\d+)版本/i) ||
    text.match(/\bVersion\s+(\d+\.\d+)\b/i) ||
    text.match(/(\d+\.\d+)版本/);
  return m ? m[1] : null;
}

function parseDates(text, createdAt) {
  const baseYear = createdAt && !Number.isNaN(Date.parse(createdAt))
    ? new Date(createdAt).getUTCFullYear()
    : new Date().getUTCFullYear();

  // Extract raw duration line if labeled
  let durationText = "";
  const durMatch = text.match(/(?:▼?\s*(?:Event Time|Duration|Availability|活动时间)\s*[:：]?\s*\n?)([^\n#]+)/i);
  if (durMatch) durationText = durMatch[1].trim();

  // 1. Full YYYY-MM-DD dates
  const isoDates = [...text.matchAll(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g)].map(
    (m) => `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`
  );
  if (isoDates.length >= 2) {
    return { start: isoDates[0], end: isoDates[isoDates.length - 1], durationText };
  }
  if (isoDates.length === 1) {
    return { start: isoDates[0], end: null, durationText };
  }

  // 2. MM/DD dates (e.g. 11/5 10:00 ~ 12/7 4:59)
  const mdMatches = [...text.matchAll(/\b(\d{1,2})\/(\d{1,2})\b/g)].map((m) => ({
    m: Number(m[1]),
    d: Number(m[2]),
  }));
  if (mdMatches.length >= 1) {
    const s = mdMatches[0];
    const start = `${baseYear}-${String(s.m).padStart(2, "0")}-${String(s.d).padStart(2, "0")}`;
    let end = null;
    if (mdMatches.length >= 2) {
      const e = mdMatches[mdMatches.length - 1];
      const endYear = e.m < s.m ? baseYear + 1 : baseYear;
      end = `${endYear}-${String(e.m).padStart(2, "0")}-${String(e.d).padStart(2, "0")}`;
    }
    return { start, end, durationText };
  }

  return { start: "", end: null, durationText };
}

function parsePostMetadata(post) {
  const text = normalizePostText(post.text);
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const version = parseVersion(text);
  const headline = (lines[0] || "").replace(/#\S+/g, "").trim();
  const brackets = [...text.matchAll(/\[([^\]]{2,80})\]|「([^」]{2,80})」/g)]
    .map((m) => (m[1] || m[2] || "").trim())
    .filter(Boolean);

  const { start, end, durationText } = parseDates(text, post.createdAt);

  // Description: lines before ▼Event Time and without hashtags
  const descLines = [];
  for (const l of lines.slice(1)) {
    if (/^▼|^#|^(?:Event Time|Duration|Availability|活动时间)/i.test(l)) break;
    descLines.push(l);
  }
  const description = descLines.join(" ").trim();

  const lower = text.toLowerCase();
  let category = "Side Event";
  if (/character story/.test(lower)) category = "Character Story";
  else if (/anecdote/.test(lower)) category = "Anecdote";
  else if (/sign[- ]?in|log[- ]?in|free unowned|special gifts/.test(lower)) category = "Sign-In";
  else if (/rerun/.test(lower)) category = "Event Rerun";
  else if (/warm[- ]?up/.test(lower)) category = "Warm Up";
  else if (/mane's bulletin|uttu|critter crash|focused flashback|roar jukebox|garment|wilderness/.test(lower)) {
    category = "Time-Limited";
  }

  return { version, headline, brackets, start, end, durationText, description, category, text };
}

/* ------------------------------------------------------------------ *
 * Fuzzy matching against content/patch_overviews/<ver>.json
 * ------------------------------------------------------------------ */

const STOP_WORDS = new Set([
  "the", "a", "an", "of", "in", "on", "to", "for", "and", "or", "with", "at", "by", "from",
  "event", "events", "version", "new", "coming", "soon", "join", "claim", "get", "your",
]);

function norm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .trim();
}

function tokens(s) {
  return norm(s)
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function slugify(s) {
  return (
    String(s || "event")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 56) || "event"
  );
}

function scoreCandidate(ev, meta) {
  const evTitle = norm(ev.title);
  const evSub = norm(ev.subtitle);
  const evDesc = norm(ev.description);
  const evZh = norm(ev.nameZh);
  const evAll = `${evTitle} ${evSub} ${evDesc} ${evZh}`;

  let score = 0;

  // Strong boost if any bracketed name in post appears in event title/subtitle/description
  for (const b of meta.brackets) {
    const nb = norm(b);
    if (!nb || nb.length < 4) continue;
    if (evTitle === nb || evSub === nb || evZh === nb) score += 100;
    else if (evTitle.includes(nb) || evSub.includes(nb)) score += 60;
    else if (evDesc.includes(nb)) score += 35;
  }

  // Headline & post token overlap with event title/subtitle
  const postTokens = new Set([...tokens(meta.headline), ...meta.brackets.flatMap(tokens)]);
  const titleTokens = tokens(`${ev.title || ""} ${ev.subtitle || ""}`);
  let overlap = 0;
  for (const t of titleTokens) {
    if (postTokens.has(t)) overlap++;
  }
  if (titleTokens.length && overlap) {
    score += Math.round((overlap / titleTokens.length) * 50) + overlap * 8;
  }

  // Bonus if key phrases match (e.g. "unowned 6 star", "wondrous invitation")
  const postAll = norm(meta.text);
  for (const phrase of ["unowned 6 star", "wondrous invitation", "roar jukebox", "mane s bulletin", "critter crash", "focused flashback"]) {
    if (postAll.includes(phrase) && evAll.includes(phrase)) score += 45;
  }

  return score;
}

/* ------------------------------------------------------------------ *
 * Main
 * ------------------------------------------------------------------ */

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  const post = /(?:bilibili\.com|b23\.tv)/i.test(opts.url)
    ? await fetchBiliPost(opts.url)
    : await fetchTwitterPost(opts.url);

  if (!post.images.length) {
    throw new Error("No images found in this post.");
  }

  const meta = parsePostMetadata(post);
  const version = opts.patch || meta.version;
  if (!version) {
    throw new Error("Could not auto-detect patch version from post text. Pass --patch <ver> (e.g. --patch 4.0).");
  }

  const server =
    opts.server !== "auto"
      ? opts.server
      : post.platform === "bili"
        ? "cn"
        : /_gl$/i.test(post.author)
          ? "global"
          : "global";

  const imgIdx = Math.min(opts.imageIndex - 1, post.images.length - 1);
  const imgUrl = post.images[imgIdx];

  console.log(`Post:     ${opts.url} (@${post.author})`);
  console.log(`Patch:    ${version} (${server.toUpperCase()})`);
  console.log(`Headline: ${meta.headline}`);
  if (meta.brackets.length) console.log(`Names:    ${meta.brackets.join(" | ")}`);
  if (meta.start) console.log(`Dates:    ${meta.start} -> ${meta.end || "(open)"}`);
  console.log(`Image:    [${imgIdx + 1}/${post.images.length}] ${imgUrl}`);

  const overviewPath = path.join(OVERVIEWS_DIR, `${version}.json`);
  let doc = fs.existsSync(overviewPath)
    ? JSON.parse(fs.readFileSync(overviewPath, "utf8"))
    : { version, title: `Version ${version}`, server, events: [] };
  if (!Array.isArray(doc.events)) doc.events = [];

  // Match against existing events
  let matchedEvent = null;
  let ranked = [];

  if (opts.match) {
    const q = norm(opts.match);
    matchedEvent =
      doc.events.find((e) => norm(e.title) === q || norm(e.subtitle) === q) ||
      doc.events.find((e) => norm(e.title).includes(q) || norm(e.subtitle).includes(q));
    if (!matchedEvent) {
      throw new Error(`No event matched --match "${opts.match}" in content/patch_overviews/${version}.json`);
    }
  } else if (doc.events.length) {
    ranked = doc.events
      .map((ev) => ({ ev, score: scoreCandidate(ev, meta) }))
      .sort((a, b) => b.score - a.score);
    const top = ranked[0];
    const second = ranked[1];
    if (top && top.score >= 45 && (!second || top.score - second.score >= 12)) {
      matchedEvent = top.ev;
    }
  }

  const fileSlug = slugify(opts.title || matchedEvent?.title || meta.brackets[0] || meta.headline);
  const bannerField = server === "cn" ? "bannerCn" : "banner";
  const serverTag = server === "cn" ? "cn" : "gl";

  // Download Full HD image
  let relBanner = "";
  if (!opts.dryRun) {
    const res = await fetch(imgUrl, { headers: { "User-Agent": UA, Referer: post.referer } });
    if (!res.ok) throw new Error(`HTTP ${res.status} downloading image`);
    const buf = Buffer.from(await res.arrayBuffer());
    const ext = detectImageFormat(buf, res.headers.get("content-type") || "", imgUrl);
    const dims = readImageDimensions(buf, ext);
    fs.mkdirSync(EVENTS_IMG_DIR, { recursive: true });
    const fileName = `v${version.replace(/\./g, "_")}_${serverTag}_${fileSlug}.webp`;
    const destPath = path.join(EVENTS_IMG_DIR, fileName);
    writeWebp(buf, destPath);
    relBanner = `images/events/${fileName}`;
    console.log(
      `\nSaved HD banner: ${relBanner} (${dims ? `${dims.w}x${dims.h}` : "?"}, ${(buf.length / 1024).toFixed(1)} KB)`
    );
  } else {
    relBanner = `images/events/v${version.replace(/\./g, "_")}_${serverTag}_${fileSlug}.webp`;
    console.log(`\n[Dry run] Would save HD banner: ${relBanner}`);
  }

  // Update overview JSON
  if (matchedEvent) {
    console.log(`Matched event:   "${matchedEvent.title}" (field: ${bannerField})`);
    if (!opts.dryRun) {
      matchedEvent[bannerField] = relBanner;
      if (!matchedEvent.start && meta.start) matchedEvent.start = meta.start;
      if (!matchedEvent.end && meta.end) matchedEvent.end = meta.end;
      if (!matchedEvent.duration_text && meta.durationText) matchedEvent.duration_text = meta.durationText;
      fs.mkdirSync(OVERVIEWS_DIR, { recursive: true });
      fs.writeFileSync(overviewPath, JSON.stringify(doc, null, 2) + "\n", "utf8");
      console.log(`Updated:         content/patch_overviews/${version}.json`);
      console.log(`Next step:       npm run sync`);
    }
    return;
  }

  if (opts.add) {
    const newEvent = {
      category: opts.category || meta.category,
      title: opts.title || meta.brackets[0] || meta.headline,
      ...(meta.brackets[0] && meta.headline !== meta.brackets[0] ? { subtitle: meta.headline } : {}),
      start: meta.start || "",
      end: meta.end || null,
      duration_text: meta.durationText || "",
      description: meta.description || meta.headline,
      [bannerField]: relBanner,
      rewards: [],
    };
    console.log(`Adding new event: "${newEvent.title}" [${newEvent.category}]`);
    if (!opts.dryRun) {
      doc.events.push(newEvent);
      fs.mkdirSync(OVERVIEWS_DIR, { recursive: true });
      fs.writeFileSync(overviewPath, JSON.stringify(doc, null, 2) + "\n", "utf8");
      console.log(`Updated:         content/patch_overviews/${version}.json`);
      console.log(`Next step:       npm run sync`);
    }
    return;
  }

  console.log(`\nNo confident auto-match in content/patch_overviews/${version}.json.`);
  if (ranked.length) {
    console.log("Top candidates:");
    for (const r of ranked.slice(0, 5)) {
      console.log(`  [score=${r.score}] "${r.ev.title}"${r.ev.subtitle ? ` (${r.ev.subtitle})` : ""}`);
    }
  }
  console.log(`Re-run with --match "<exact title>" to attach this banner, or --add to create a new event.`);
}

main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
