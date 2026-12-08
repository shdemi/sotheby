#!/usr/bin/env node
/**
 * Sync Reverse: 1999 patch events from the official Bluepoch news site:
 *   1. Reads the site's JSON API and caches the post it uses in `data/bluepoch/raw/`.
 *   2. Parses a version overview post ("Ver. 3.9 [...] Preview") into events.
 *   3. Writes them into `content/patch_overviews/<patch>.json`. The page is the truth for
 *      every event that is not a summon banner: missing events are added, events the page
 *      does not have are removed, dates and pictures are replaced.
 *   4. Summon banners: the page's dates and characters go into the file's `banners` list, which
 *      `npm run sync` copies into data/banners.json. Their pictures stay ours.
 *   5. Rewards the site has no picture for get one from the local Myssal checkout (icons.mjs).
 *
 * Usage:
 *   node scripts/events/sync-bluepoch.mjs --list [--lang jp]
 *   node scripts/events/sync-bluepoch.mjs --post 315
 *   node scripts/events/sync-bluepoch.mjs --patch 4.0 --dry-run
 *   node scripts/events/sync-bluepoch.mjs --patch 3.7 --post 294
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeWebp } from "../images/webp.mjs";
import { iconFiller } from "./icons.mjs";
import { eventTag } from "./tags.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const EVENTS_IMG_DIR = path.join(ROOT, "images", "events");
const OVERVIEWS_DIR = path.join(ROOT, "content", "patch_overviews");
const BANNERS_FILE = path.join(ROOT, "data", "banners.json");
const RAW_DIR = path.join(ROOT, "data", "bluepoch", "raw");

const API = "https://re1999.bluepoch.com/activity/official/websites/information/query";
const GAME_IDS = { en: 60001, jp: 70001 };
const TYPE_NAMES = { 1: "Latest", 2: "Notice", 3: "Events", 4: "News" };
const PAGE_SIZE = 50;
const UTC_OFFSET = "-05:00";
const DEFAULT_HOUR = "05:00";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/* ------------------------------------------------------------------ *
 * CLI parsing
 * ------------------------------------------------------------------ */

function parseArgs(argv) {
  const opts = { list: false, post: null, postFile: null, patch: null, lang: "en", dryRun: false, keepExtra: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--list" || a === "-l") opts.list = true;
    else if (a === "--post") opts.post = argv[++i];
    else if (a === "--post-file") opts.postFile = argv[++i];
    else if (a === "--patch" || a === "-p") opts.patch = argv[++i];
    else if (a === "--lang") opts.lang = String(argv[++i] || "").toLowerCase();
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--keep-extra") opts.keepExtra = true;
    else if (a === "--help" || a === "-h") {
      printHelp();
      process.exit(0);
    } else {
      console.error(`Unknown option: ${a}`);
      process.exit(1);
    }
  }
  if (!opts.list && !opts.post && !opts.postFile && !opts.patch) {
    printHelp();
    process.exit(1);
  }
  if (!GAME_IDS[opts.lang]) throw new Error(`--lang must be one of: ${Object.keys(GAME_IDS).join(", ")}`);
  if (opts.post && !/^\d+$/.test(opts.post)) throw new Error("--post needs a numeric post id");
  if (opts.patch && !/^(\d+\.\d+|S\d{2})$/.test(opts.patch)) throw new Error("--patch needs a version such as 4.0 or S01");
  if (opts.patch && opts.lang !== "en") throw new Error("--patch only merges the English site; use --list or --post for jp");
  return opts;
}

function printHelp() {
  console.log(`Usage:
  node scripts/events/sync-bluepoch.mjs <--list | --post <id> | --patch <ver>> [options]

Options:
  --list, -l          Print every post: id, date, type, title
  --post <id>         Print one post's parsed sections (with --patch: merge that post)
  --patch, -p <ver>   Merge the version's overview post into content/patch_overviews/<ver>.json
  --lang <en|jp>      Site language (default: en; --patch is en only)
  --keep-extra        Keep events that are not on the page
  --dry-run           Print what would change without writing any file
  --help, -h          Show this help`);
}

/* ------------------------------------------------------------------ *
 * API + raw cache
 * ------------------------------------------------------------------ */

async function query(lang, page, id = "") {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": UA },
    body: JSON.stringify({
      gameId: GAME_IDS[lang],
      id,
      informationType: "",
      current: page,
      pageSize: PAGE_SIZE,
      isTop: "",
    }),
  });
  if (!res.ok) throw new Error(`Bluepoch API HTTP ${res.status}`);
  const json = await res.json();
  if (json.code !== 200 || !Array.isArray(json.data?.pageData)) {
    throw new Error(`Bluepoch API answered code=${json.code} msg=${json.msg}`);
  }
  return json.data;
}

async function fetchAllPosts(lang) {
  const posts = new Map();
  for (let page = 1; page <= 100; page++) {
    const data = await query(lang, page);
    for (const p of data.pageData) posts.set(p.id, p);
    if (!data.pageData.length || posts.size >= data.total) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  return [...posts.values()].sort((a, b) => (a.onlineTime < b.onlineTime ? 1 : -1));
}

function cachePost(post) {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  fs.writeFileSync(path.join(RAW_DIR, `${Number(post.id)}.json`), JSON.stringify(post, null, 2) + "\n", "utf8");
}

function findOverview(posts, patch) {
  const ver = new RegExp(`(^|[^\\d.])${patch.replace(".", "\\.")}(?![\\d.]*\\d)`);
  const hits = posts.filter(
    (p) => ver.test(p.title) && /\bPreview\b|\bContents? Overview\b/i.test(p.title) && !/maintenance/i.test(p.title)
  );
  if (hits.length === 1) return hits[0];
  const all = hits.length ? hits : posts.filter((p) => /\bPreview\b|\bContents? Overview\b/i.test(p.title));
  const lines = all.map((p) => `  ${p.id}  ${p.onlineTime.slice(0, 10)}  ${p.title}`);
  throw new Error(
    `${hits.length ? "Several posts" : "No post title"} matched version ${patch}. ` +
      `Re-run with --patch ${patch} --post <id>:\n${lines.join("\n")}`
  );
}

/* ------------------------------------------------------------------ *
 * Post HTML -> sections
 * ------------------------------------------------------------------ */

const DATE_LABELS = ["Duration", "Event Duration", "Event Time", "Story Mode", "Hard Mode", "Event Stages", "Event Shop", "Voting Period", "Results Announcement"];
const LABELS = [
  ...DATE_LABELS,
  "Eligibility",
  "Event Intro",
  "Summon Intro",
  "Garment Intro",
  "System Intro",
  "Main Rewards",
  "Rewards",
  "Reward Info",
  "Characters Available",
  "New Photomancy Character",
  "Designated Group",
  "Carnival Banner Reward",
  "Reminder",
  "Price",
  "Contents",
];
const LABEL_RE = new RegExp(`^(?:\\[(${LABELS.join("|")})\\]\\s*[:：]?|(${LABELS.join("|")})\\s*[:：])\\s*(.*)$`, "i");
const DATE_RE = /(?:(\d{4})-(\d{1,2})-(\d{1,2})|(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/]))(?:,?\s+(\d{1,2}:\d{2})(?::\d{2})?)?/g;

function extractDates(line, baseDate) {
  const out = [];
  for (const m of line.matchAll(DATE_RE)) {
    const hasYear = Boolean(m[1]);
    const month = Number(hasYear ? m[2] : m[4]);
    const day = Number(hasYear ? m[3] : m[5]);
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    let year = hasYear ? Number(m[1]) : baseDate.year;
    if (!hasYear && baseDate.month >= 10 && month <= 3) year += 1;
    if (!hasYear && out.length && month < out[0].month && year <= out[0].year) year = out[0].year + 1;
    out.push({
      day: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      hour: m[6] ? m[6].padStart(5, "0") : null,
      month,
      year,
    });
  }
  return out;
}

function postBaseDate(post) {
  const m = String(post?.onlineTime || post?.publishTime || post?.createTime || "").match(/^(\d{4})-(\d{1,2})/);
  return m ? { year: Number(m[1]), month: Number(m[2]) } : { year: new Date().getFullYear(), month: 1 };
}

function decodeEntities(s) {
  const named = { nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
  return s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== "#") return named[e.toLowerCase()] ?? m;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

/** Flat tokens in page order: { img }, { row: true } and { text }. */
function tokenize(html) {
  const text = String(html || "")
    .replace(/<img[^>]*?\ssrc="([^"]+)"[^>]*>/gi, "\n\u0001$1\n")
    .replace(/<\/tr>/gi, "\n\u0002\n")
    .replace(/<br\s*\/?>|<\/(?:p|td|div|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(text)
    .split("\n")
    .map((l) => l.replace(/[\s​﻿]+/g, " ").trim())
    .filter(Boolean)
    .map((l) => (l[0] === "\u0001" ? { img: l.slice(1) } : l[0] === "\u0002" ? { row: true } : { text: l }));
}

function parseLabel(line) {
  const m = line.match(LABEL_RE);
  if (!m) return null;
  const raw = (m[1] || m[2]).toLowerCase();
  return { name: LABELS.find((l) => l.toLowerCase() === raw), rest: m[3] };
}

const isTitleLike = (t) =>
  Boolean(t) && t.length <= 90 && !parseLabel(t) && !/^[※*]/.test(t) && !/[.:：!)]$/.test(t) && !/: /.test(t) && !/\d{4}-\d{1,2}-\d{1,2}/.test(t) && !/ x\d/.test(t);
const cleanTitle = (t) => t.replace(/^Event \d+:\s*/i, "").replace(/^New Arrivals in (?=\[)/i, "").replace(/^\[([^\]]+)\]$/, "$1").trim();

/** A mid-row heading: one or two short lines directly above an Eligibility / date label. */
function startsBlock(tokens, i) {
  if (/^Event \d+:\s*\[/i.test(tokens[i].text)) return true;
  if (!isTitleLike(tokens[i].text)) return false;
  let j = i + 1;
  if (tokens[j]?.text && isTitleLike(tokens[j].text)) j++;
  const label = tokens[j]?.text && parseLabel(tokens[j].text);
  return Boolean(label && label.rest && (label.name === "Eligibility" || DATE_LABELS.includes(label.name)));
}

function parseSections(html) {
  const tokens = tokenize(html);
  const sections = [];
  let img = null;
  let cur = null;
  let field = null;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.img) img = t.img;
    if (t.img || t.row) {
      cur = null;
      continue;
    }
    const label = parseLabel(t.text);
    const hasFields = cur && Object.keys(cur.fields).length > 0;
    if (!cur || (hasFields && !label && startsBlock(tokens, i))) {
      cur = { title: cleanTitle(t.text), heads: [], fields: {}, img, text: t.text };
      sections.push(cur);
      field = null;
      if (label) (cur.fields[label.name] ||= []).push(label.rest);
      continue;
    }
    cur.text += `\n${t.text}`;
    if (label) {
      field = label.name;
      (cur.fields[field] ||= []).push(...(label.rest ? [label.rest] : []));
    } else if (field) cur.fields[field].push(t.text);
    else cur.heads.push(cleanTitle(t.text));
  }
  return sections;
}

/* ------------------------------------------------------------------ *
 * Sections -> events
 * ------------------------------------------------------------------ */

function readDates(section, hourFor, baseDate) {
  // The shop usually stays open after the event itself, so it only counts when nothing else is dated.
  const names = DATE_LABELS.filter((l) => section.fields[l]);
  const main = names.filter((l) => l !== "Event Shop");
  const lines = (main.length ? main : names)
    .flatMap((l) => section.fields[l])
    .filter((l) => extractDates(l, baseDate).length > 0);
  const starts = [];
  const ends = [];
  let assumed = false;
  for (const line of lines) {
    const [s, e] = extractDates(line, baseDate);
    if (!s) continue;
    let hour = s.hour;
    if (!hour) {
      hour = hourFor(s.day);
      assumed = true;
    }
    starts.push(`${s.day}T${hour}:00${UTC_OFFSET}`);
    if (e) ends.push(`${e.day}T${e.hour || "23:59"}:00${UTC_OFFSET}`);
  }
  starts.sort();
  ends.sort();
  return {
    start: starts[0] || null,
    end: ends.at(-1) || null,
    durationText: lines.join(" | ").replace(/ - (?=\d{4}-|\d{1,2}\/\d{1,2})/g, " ▸ "),
    assumed,
    offZone: lines.length > 0 && !lines.some((l) => /UTC-5\b/.test(l)),
  };
}

function readRewards(section) {
  const text = (section.fields["Main Rewards"] || section.fields.Rewards || []).join(", ");
  return text
    .split(/,\s*(?![^[]*\])/)
    .map((s) => s.replace(/^and\s+/i, "").replace(/\.$/, "").trim())
    .filter((s) => s && !/^more$/i.test(s))
    .map((s) => {
      const m = s.match(/^(.*?)\s*[x×]\s*([\d,]+)$/);
      return { item: (m ? m[1] : s).replace(/^\[([^\]]+)\]$/, "$1"), count: m ? Number(m[2].replace(/,/g, "")) : null };
    });
}

/** "Unilog x2, Gluttony x1 (a remark)" -> rows, and what does not read as a list of items. */
function readItems(text) {
  const notes = [];
  const list = text.replace(/\s*\(([^)]*)\)/g, (m, inner) => (notes.push(inner.trim()), "")).replace(/\s*\.$/, (m) => (notes.length ? "" : m)).trim();
  if (/\.( |$)/.test(list)) return { items: [], note: [list, ...notes].join(" ") };
  const items = list.split(/,\s+/).filter(Boolean).map((s) => {
    const m = s.match(/^(.*?)\s*[x×]\s*([\d,]+)$/);
    return { item: m ? m[1] : s, count: m ? Number(m[2].replace(/,/g, "")) : null };
  });
  return { items, note: notes.join(" ") };
}

/** Everything the section sells: a pack with its price, limit and contents, or garments with their prices. */
function readPacks(section, dates) {
  const { Price, Contents } = section.fields;
  if (Price && Contents) {
    const free = Contents.filter((l) => /^※\s*Purchase to Claim for Free/i.test(l)).map((l) => l.replace(/^.*?[:：]\s*/, ""));
    const { items, note } = readItems(Contents.filter((l) => !/^※\s*Purchase to Claim/i.test(l)).join(" "));
    const limit = section.text.match(/purchased (?:only )?(once|twice|(?:three|four|five|six|ten) times)|total limit of (two|three|four|six)/i);
    const count = { once: 1, twice: 2, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10 }[limit && (limit[1] || limit[2]).toLowerCase().split(" ")[0]];
    const unlock = section.text.match(/\((Unlocks after[^\n]*?)\.?\)\n/i);
    return [{
      name: section.title,
      price: Price[0],
      ...(count ? { limit: count } : {}),
      start: dates.start,
      end: dates.end,
      ...(items.length ? { items } : {}),
      ...(free.length ? { free: readItems(free.join(", ")).items } : {}),
      ...(note || unlock || /two halves/.test(section.text)
        ? { note: [note, unlock && unlock[1], /two halves/.test(section.text) && "Sold in two halves, one purchase each."].filter(Boolean).join(" ") }
        : {}),
    }];
  }
  const who = new Map([...section.text.matchAll(/\[([^\]]+)\] - ([^\n\[,]+)/g)].map((m) => [m[1], m[2].trim()]));
  return [...section.text.matchAll(/^\[([^\]]+)\] Price:\s*(.+)$/gim)].map((m) => ({
    name: m[1],
    ...(who.has(m[1]) ? { character: who.get(m[1]) } : {}),
    price: m[2].trim(),
    start: dates.start,
    end: dates.end,
  }));
}

/** An event with more than one dated line: story, hard mode, shop. */
function readTimes(section, baseDate) {
  const names = DATE_LABELS.filter((l) => (section.fields[l] || []).some((x) => extractDates(x, baseDate).length > 0));
  if (names.length < 2) return [];
  return names.map((l) => ({
    label: l,
    text: section.fields[l].filter((x) => extractDates(x, baseDate).length > 0).join(" | ").replace(/ - (?=\d{4}-|\d{1,2}\/\d{1,2})/g, " ▸ "),
  }));
}

function inferCategory(s) {
  const t = `${s.title} ${s.heads.join(" ")}`.toLowerCase();
  if (/\bmain event\b/.test(t)) return "Version Event";
  if (/\bcharacter story\b/.test(t)) return "Character Story";
  if (/\banecdote\b/.test(t)) return "Anecdote";
  if (/\bsign-in event\b/.test(t)) return "Sign-In";
  if (/\bre-release\b|\bevent rerun\b/.test(t)) return "Event Rerun";
  if (/\bscouting trip\b|\bwarm[- ]?up\b/.test(t)) return "Warm Up";
  // The page does not always name the warm-up, but it always gives the same rewards.
  if (/^Clear Drop x400, Picrasma Candy/i.test((s.fields["Main Rewards"] || []).join(" "))) return "Warm Up";
  if (/mane's bulletin|focused flashback|roaring revelry|roar jukebox|garments?\b|wilderness|\bdouble \w+|party gameplay/.test(t)) {
    return "Time-Limited";
  }
  return "Side Event";
}

function toEntry(section, hourFor, baseDate) {
  const dates = readDates(section, hourFor, baseDate);
  const subtitle = section.heads.find((h) => isTitleLike(h)) || "";
  let kind = "event";
  if (section.fields.Price && section.fields.Contents) kind = "pack";
  else if (/\bBanner$/.test(subtitle) || section.fields["Summon Intro"]) kind = "banner";
  else if (!dates.start) kind = "undated";
  else if (!dates.end) kind = "system";
  let description = ["Event Intro", "System Intro", "Reward Info", "Garment Intro", "Characters Available", "Reminder"].flatMap((l) => section.fields[l] || []).filter((l) => !/\] Price:/.test(l)).join(" ");
  if (!description) {
    description = DATE_LABELS
      .flatMap((l) => section.fields[l] || [])
      .filter((l) => extractDates(l, baseDate).length === 0 && !/^\[[^\]]+\]$/.test(l.trim()))
      .join(" ");
  }
  return {
    kind,
    title: /^New Anecdote$/i.test(section.title) ? ((section.fields.Duration || section.fields["Event Time"] || []).join(" ").match(/\[([^\]]+)\]/) || [])[1] || section.title : section.title,
    subtitle,
    category: inferCategory(section),
    start: dates.start,
    end: dates.end,
    durationText: dates.durationText,
    assumed: dates.assumed,
    offZone: dates.offZone,
    eligibility: (section.fields.Eligibility || []).join(" "),
    description,
    packs: readPacks(section, dates),
    times: readTimes(section, baseDate),
    rewards: readRewards(section),
    img: section.img,
    text: section.text,
  };
}

function parseEntries(post, hourFor) {
  const baseDate = postBaseDate(post);
  let packImg = null;
  const seen = new Set();
  const out = [];
  for (const s of parseSections(post.content)) {
    if (/^New Packs$/i.test(s.title)) packImg = s.img;
    const entry = toEntry(s, hourFor, baseDate);
    if (packImg && s.img === packImg) entry.kind = "pack";
    // Two sections can share a title: the main event and its sign-in.
    entry.key = seen.has(norm(entry.title)) && entry.subtitle ? `${entry.title}: ${entry.subtitle}` : entry.title;
    if (entry.start) seen.add(norm(entry.title));
    out.push(entry);
  }
  // Undated garment shop sections (e.g. Steam news without [Event Time]) inherit the patch span.
  const span = out.find((e) => e.kind === "event" && e.start && e.end);
  if (span) {
    for (const e of out) {
      if (e.kind !== "undated" || !e.packs.length) continue;
      const series = e.text.match(/"([^"]+)" Series:/i)?.[1];
      e.kind = "event";
      e.category = "Time-Limited";
      e.title = series ? `Garment Shop: ${series}` : "Garment Shop";
      e.key = e.title;
      e.start = span.start;
      e.end = span.end;
      for (const p of e.packs) {
        p.start ||= span.start;
        p.end ||= span.end;
      }
    }
  }
  // "[A garment] can be obtained through [Musae's Arcade] for FREE": it belongs to that event, not to the shop.
  for (const e of out) {
    e.elsewhere = [];
    for (const m of e.text.matchAll(/^.*\[([^\]]+)\] (?=.*\bfree\b)(?:can be obtained through|for free in the) \[([^\]]+)\].*$/gim)) {
      const owner = out.find((x) => x !== e && x.kind === "event" && norm(x.title) === norm(m[2]));
      if (!owner) continue;
      e.elsewhere.push(m[0].replace(/^\[[^\]]+\]\s*[:：]\s*/, ""));
      if (!owner.rewards.some((r) => r.item.includes(m[1]))) owner.rewards.push({ item: `Garment [${m[1]}]`, count: null });
    }
    for (const line of e.elsewhere) e.description = e.description.replace(line, "").trim();
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Merge into content/patch_overviews/<patch>.json
 *
 * Bluepoch's page is the truth for every event that is not a summon banner. One entry in
 * the file may stand for several page sections: its `bluepoch` list names them, and the
 * first one that has a picture supplies the banner. Without the list, the title is used.
 * ------------------------------------------------------------------ */

function norm(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function slugify(s) {
  return norm(s).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 56) || "event";
}

const sectionNames = (ev) => (ev.bluepoch?.length ? ev.bluepoch : [ev.title]);

/** What the bytes really are: the file name is not proof. */
function isPicture(buf) {
  if (buf.length < 12) return false;
  if (buf.readUInt32BE(0) === 0x89504e47) return true;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  return buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP";
}

/** Saves each picture once. Bluepoch sometimes pastes the wrong one, so equal bytes under two URLs are refused. */
function pictureSaver(patch, dryRun) {
  const byUrl = new Map();
  const byHash = new Map();
  return async (url, title) => {
    if (byUrl.has(url)) return byUrl.get(url);
    const { protocol, hostname } = new URL(url);
    if (protocol !== "https:" || (!hostname.endsWith(".sl916.com") && hostname !== "clan.fastly.steamstatic.com")) {
      return { error: `picture host not allowed: ${hostname}` };
    }
    const base = `images/events/v${patch.replace(/\./g, "_")}_bp_${slugify(title)}`;
    let out;
    if (dryRun) out = { rel: `${base}.webp` };
    else {
      const res = await fetch(url, { headers: { "User-Agent": UA } });
      if (!res.ok) return { error: `HTTP ${res.status} for ${url}` };
      const buf = Buffer.from(await res.arrayBuffer());
      if (!isPicture(buf)) return { error: `not a picture: ${url}` };
      const hash = createHash("sha1").update(buf).digest("hex");
      if (byHash.has(hash)) return { error: `same picture as "${byHash.get(hash)}", not used` };
      byHash.set(hash, title);
      out = { rel: `${base}.webp` };
      writeWebp(buf, path.join(ROOT, out.rel));
    }
    byUrl.set(url, out);
    return out;
  };
}

/** The shop packs are one Timeline entry: the store sells two dozen of them. */
function packsEntry(entries) {
  const packs = entries.filter((e) => e.kind === "pack" && e.start && e.end);
  if (!packs.length) return null;
  return {
    kind: "event",
    key: "New Packs",
    title: "New Packs",
    subtitle: "",
    category: "Time-Limited",
    start: packs.map((e) => e.start).sort()[0],
    end: packs.map((e) => e.end).sort().at(-1),
    durationText: "",
    eligibility: "",
    description: "",
    packs: packs.flatMap((e) => e.packs),
    times: [],
    rewards: [],
    img: null,
    isShopPass: true,
  };
}

/** Writes the page's banner dates and characters into `doc.banners` and reports what differed. */
function checkBanners(entries, doc) {
  const published = fs.existsSync(BANNERS_FILE) ? JSON.parse(fs.readFileSync(BANNERS_FILE, "utf8")).banners : [];
  const out = [];
  const names = (list) => [...new Set(list.map((n) => norm(n.replace(/\s*\([^)]*\)$/, ""))))].sort();
  for (const e of entries.filter((x) => x.kind === "banner")) {
    const rateUp = (e.text.match(/RATE UP:([^\n]*)/) || [, ""])[1];
    const group = (e.text.match(/\[Designated Group\]\s*[:：]?\s*([^\n※]*)/) || [, ""])[1];
    const six = rateUp.split(/5-star/)[0];
    const bracketed = (s) => [...s.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);
    const raw = {
      six: rateUp ? bracketed(six) : group.split(/,|\band\b/).map((s) => s.replace(/[[\].]/g, "").trim()).filter(Boolean),
      five: bracketed(rateUp.slice(six.length)),
    };
    const page = { six: names(raw.six), five: names(raw.five) };
    const compare = (where, row) => {
      const diff = (what, ours, theirs) => {
        if (String(ours) !== String(theirs)) out.push(`${e.title} (${where}): ${what} ours ${ours || "none"}, page ${theirs || "none"}`);
      };
      diff("start", String(row.start).slice(0, 10), e.start.slice(0, 10));
      diff("end", String(row.end).slice(0, 10), e.end.slice(0, 10));
      if (page.six.length) diff("6-star", names(row.six).join(", "), page.six.join(", "));
      if (page.five.length) diff("5-star", names(row.five).join(", "), page.five.join(", "));
    };
    if (!e.start || !e.end) {
      out.push(`${e.title}: no dates on the page`);
      continue;
    }
    let inDoc = (doc.banners || []).find((b) => norm(b.title) === norm(e.title));
    if (!inDoc) (doc.banners ||= []).push((inDoc = { title: e.title, type: e.subtitle || "" }));
    else compare("patch file", { ...inDoc, six: inDoc.rate_up_6 || inDoc.designated_group || [], five: inDoc.rate_up_5 || [] });
    // The page wins: npm run sync copies this list into data/banners.json.
    inDoc.start = e.start;
    inDoc.end = e.end;
    if (page.six.length && String(names(inDoc.rate_up_6 || inDoc.designated_group || [])) !== String(page.six)) {
      inDoc[rateUp ? "rate_up_6" : "designated_group"] = raw.six;
      delete inDoc[rateUp ? "designated_group" : "rate_up_6"];
    }
    if (page.five.length && String(names(inDoc.rate_up_5 || [])) !== String(page.five)) inDoc.rate_up_5 = raw.five;
    // "2026-12-01 Update: Enigma, Brimley, Balloon Party": the reruns, named by their characters.
    for (const m of e.text.matchAll(/^(\d{4}-\d{2}-\d{2}) Update: (.+)$/gm)) {
      const [six, ...five] = m[2].split(/,\s*/).map((s) => s.trim());
      const same = (doc.reruns ||= []).find((r) => r.start === m[1] && r.rate_up_6[0] === six);
      if (same) same.rate_up_5 = five;
      else doc.reruns.push({ start: m[1], rate_up_6: [six], rate_up_5: five });
    }
    const days = (a) => Math.abs(new Date(a) - new Date(e.start.slice(0, 10))) / 86400000;
    const row = published
      .filter((b) => b.server === "global" && b.start && norm(b.name) === norm(e.title) && days(b.start) <= 21)
      .sort((a, b) => days(a.start) - days(b.start))[0];
    if (!row) out.push(`${e.title}: not in data/banners.json`);
    else compare(`data/banners.json${row.predicted ? ", predicted" : ""}`, { ...row, six: row.targets.map((x) => x.name), five: row.fiveStar.map((x) => x.name) });
  }
  return out;
}

/**
 * Which new events are parts of another one: sections under the same picture, everything the
 * shop sells, the Roar Jukebox with its bonus, and small log-in gifts under the sign-in.
 */
function groupFresh(fresh, matched) {
  const rows = [...matched].filter(([, list]) => list.length).map(([ev, list]) => ({ ev, entry: list[0], isNew: fresh.includes(list[0]) }));
  const out = [];
  const parts = new Set(rows.filter((r) => r.ev.group).map((r) => r.ev));
  const heads = new Set();
  const join = (list, head) => {
    if (!head || parts.has(head.ev)) return;
    for (const r of list) {
      if (r.ev === head.ev || !r.isNew || parts.has(r.ev) || heads.has(r.ev)) continue;
      parts.add(r.ev);
      heads.add(head.ev);
      out.push({ child: r.ev, parent: head.ev });
    }
  };
  const isPass = (r) => /^roar jukebox/i.test(r.ev.title) || /^roar jukebox$/i.test(r.ev.subtitle || "");
  for (const r of rows.filter((x) => x.entry.img)) join(rows.filter((x) => x.entry.img === r.entry.img), r);
  const pass = rows.filter((r) => isPass(r) || /^roaring revelry/i.test(r.ev.title));
  join(pass, pass.find(isPass));
  const shop = rows.filter((r) => r.ev.tag === "Shop" && !isPass(r) && r.ev.title !== "New Packs");
  join(shop, shop[0]);
  const gifts = rows.filter((r) => r.ev.tag === "Freebies");
  join(gifts, gifts.find((r) => r.ev.category === "Sign-In"));
  return out;
}

async function mergePatch(post, patch, { dryRun, keepExtra }) {
  const rel = `content/patch_overviews/${patch}.json`;
  const file = path.join(OVERVIEWS_DIR, `${patch}.json`);
  const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  const doc = before
    ? JSON.parse(before)
    : { version: patch, title: (post.title.match(/\[([^\]]+)\]/) || [, `Version ${patch}`])[1], server: "global", meta: {}, events: [] };
  if (!Array.isArray(doc.events)) throw new Error(`${rel} has no "events" list; merge it by hand.`);
  if (String(doc.server || "global").toLowerCase() !== "global") {
    throw new Error(`${rel} is a CN overview; its dates are CN dates. Merge it by hand.`);
  }
  doc.meta ||= {};

  // "After the version update" has no hour: reuse the hour the file already gives that day.
  const known = new Map();
  for (const e of doc.events) {
    const m = String(e.start || "").match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
    if (m && !known.has(m[1])) known.set(m[1], m[2]);
  }
  const assumed = new Map();
  const hourFor = (day) => {
    const hour = known.get(day) || DEFAULT_HOUR;
    assumed.set(day, `${day} ${hour} (${known.has(day) ? "patch file" : "default"})`);
    return hour;
  };

  const entries = parseEntries(post, hourFor);
  const icons = iconFiller(dryRun);
  for (const e of entries) for (const list of [e.rewards, ...e.packs.flatMap((p) => [p.items, p.free])]) icons.fill(list);
  const packs = packsEntry(entries);
  const dated = [...entries.filter((e) => e.kind === "event" || e.kind === "system"), ...(packs ? [packs] : [])];
  if (!dated.some((e) => e.kind === "event")) throw new Error(`No events found in post ${post.id}; nothing was changed.`);

  const review = [];
  const log = { added: [], grouped: [], changed: [], removed: [], pictures: [] };
  const systems = new Set((doc.systems || []).map((s) => norm(s.title)));
  const matched = new Map(doc.events.map((ev) => [ev, []]));
  const fresh = [];

  for (const entry of dated) {
    if (entry.offZone) review.push(`${entry.title}: time zone is not UTC-5: ${entry.durationText}`);
    const owner = doc.events.find((ev) => sectionNames(ev).some((n) => norm(n) === norm(entry.key)));
    if (owner) matched.get(owner).push(entry);
    else if (entry.kind === "event") fresh.push(entry);
    else if (!systems.has(norm(entry.title))) review.push(`${entry.title}: permanent, not added (page start ${entry.start})`);
  }

  for (const [ev, list] of matched) {
    if (!list.length) {
      (keepExtra ? review : log.removed).push(keepExtra ? `${ev.title}: not on the page, kept` : ev.title);
      continue;
    }
    const start = list.map((e) => e.start).sort()[0];
    const end = list.some((e) => !e.end) ? null : list.map((e) => e.end).sort().at(-1);
    if (ev.start !== start || (ev.end ?? null) !== end) {
      log.changed.push(`${ev.title}: ${ev.start} ▸ ${ev.end}  ->  ${start} ▸ ${end}`);
      Object.assign(ev, { start, end });
      if (list.length === 1 && list[0].durationText) ev.duration_text = list[0].durationText;
      else review.push(`${ev.title}: check duration_text by hand`);
    }
    for (const line of list.flatMap((e) => e.elsewhere || [])) ev.description = String(ev.description || "").replace(line, "").trim();
    if (list[0] === packs) delete ev.description;
    const sold = list.flatMap((e) => e.packs || []);
    if (JSON.stringify(sold) !== JSON.stringify(ev.packs || [])) log.changed.push(`${ev.title}: ${sold.length} prices read`);
    if (sold.length) ev.packs = sold;
    const times = list.flatMap((e) => e.times || []);
    if (times.length) ev.times = times;
  }
  if (!keepExtra) doc.events = doc.events.filter((ev) => matched.get(ev).length);

  for (const entry of fresh) {
    const ev = {
      category: entry.category,
      title: entry.key,
      tag: eventTag(entry),
      ...(entry.subtitle && !entry.key.includes(entry.subtitle) ? { subtitle: entry.subtitle } : {}),
      start: entry.start,
      end: entry.end,
      ...(entry.durationText ? { duration_text: entry.durationText } : {}),
      ...(entry.eligibility ? { eligibility: entry.eligibility } : {}),
      description: entry.description,
      ...(entry.isShopPass ? { isShopPass: true } : {}),
      rewards: entry.rewards,
      ...(entry.packs?.length ? { packs: entry.packs } : {}),
      ...(entry.times?.length ? { times: entry.times } : {}),
    };
    doc.events.push(ev);
    matched.set(ev, [entry]);
    log.added.push(`[${ev.tag}] ${ev.title}  ${ev.start} ▸ ${ev.end}`);
  }

  for (const { child, parent } of groupFresh(fresh, matched)) {
    child.group = parent.title;
    log.grouped.push(`${child.title}  ->  ${parent.title}`);
  }

  for (const ev of doc.events) icons.fill(ev.rewards);

  const save = pictureSaver(patch, dryRun);
  for (const ev of doc.events) {
    const wanted = sectionNames(ev).map(norm);
    const source = (matched.get(ev) || [])
      .filter((e) => e.img)
      .sort((a, b) => wanted.indexOf(norm(a.key)) - wanted.indexOf(norm(b.key)))[0];
    if (!source) {
      if (matched.get(ev)?.length) review.push(`${ev.title}: no picture on the page`);
      continue;
    }
    const pic = await save(source.img, source.key);
    if (pic.error) {
      review.push(`${ev.title}: ${pic.error}`);
      continue;
    }
    if (ev.banner !== pic.rel) log.pictures.push(`${ev.title}: ${ev.banner || "none"} -> ${pic.rel}`);
    ev.banner = pic.rel;
    if ("has_image" in ev) Object.assign(ev, { has_image: true, image_note: null });
  }
  if (doc.meta.missing_image_events) doc.meta.missing_image_events = doc.events.filter((e) => !e.banner).map((e) => e.title);
  delete doc.meta.image_swap_warnings;
  doc.meta.bluepoch_post = post.id;

  const print = (label, list) => {
    console.log(`${label}: ${list.length}`);
    for (const l of list) console.log(`  ${l}`);
  };
  console.log("");
  print("Events added", log.added);
  print("Events grouped (part -> event)", log.grouped);
  print("Events removed (not on the page)", log.removed);
  print("Dates and prices changed", log.changed);
  print("Pictures replaced", log.pictures);
  print("Summon banners: differences found (the page wins)", checkBanners(entries, doc));
  print("To review", review);
  print("Rewards without a picture", [...icons.missing]);
  print("Update hour assumed", [...assumed.values()]);

  let text = JSON.stringify(doc, null, 2) + "\n";
  if (before && before.includes("\r\n")) text = text.replace(/\n/g, "\r\n");
  if (text === before) console.log(`\nNo change: ${rel}`);
  else if (dryRun) console.log(`\n[Dry run] Would ${before ? "update" : "create"} ${rel}`);
  else {
    fs.mkdirSync(OVERVIEWS_DIR, { recursive: true });
    fs.writeFileSync(file, text, "utf8");
    console.log(`\n${before ? "Updated" : "Created"} ${rel}\nNext step: npm run sync`);
  }
}

/* ------------------------------------------------------------------ *
 * Main
 * ------------------------------------------------------------------ */

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  // Only --list reads every post; a patch is looked up in the newest page first.
  let posts;
  if (opts.postFile) posts = [JSON.parse(fs.readFileSync(opts.postFile, "utf8"))];
  else if (opts.list) posts = await fetchAllPosts(opts.lang);
  else posts = (await query(opts.lang, 1, opts.post || "")).pageData;

  if (opts.list) {
    for (const p of posts) {
      console.log(`${String(p.id).padStart(4)}  ${p.onlineTime}  ${(TYPE_NAMES[p.informationType] || "?").padEnd(6)}  ${p.title}`);
    }
    console.log(`${posts.length} posts (${opts.lang})`);
    return;
  }

  let post;
  if (opts.postFile) post = posts[0];
  else if (opts.post) post = posts.find((p) => String(p.id) === opts.post);
  else {
    try {
      post = findOverview(posts, opts.patch);
    } catch {
      post = findOverview(await fetchAllPosts(opts.lang), opts.patch);
    }
  }
  if (!post) throw new Error(`Post ${opts.post} is not on the ${opts.lang} site.`);
  console.log(`Post ${post.id} (${post.onlineTime}): ${post.title}`);
  if (!opts.dryRun) cachePost(post);

  if (opts.patch) {
    await mergePatch(post, opts.patch, opts);
    return;
  }
  for (const e of parseEntries(post, () => DEFAULT_HOUR)) {
    console.log(`[${e.kind === "event" ? e.category : e.kind}] ${e.title}${e.subtitle ? ` (${e.subtitle})` : ""}  ${e.start || "-"} ▸ ${e.end || "-"}`);
  }
}

main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
