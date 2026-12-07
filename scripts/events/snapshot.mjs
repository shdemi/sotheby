/**
 * Build `data/event_history.json` from:
 *   1. Fandom Wiki (`reverse1999.fandom.com/wiki/Events`) -> Global events
 *   2. Local HuijiWiki HTML (`data/huiji_holder/a.htm`)   -> CN events
 *
 * Usage: node scripts/events/snapshot.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toWebp, webpPath } from "../images/webp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HUIJI_FILE = path.join(ROOT, "data", "huiji_holder", "a.htm");
const OUT_FILE = path.join(ROOT, "data", "event_history.json");

const FANDOM_API =
  "https://reverse1999.fandom.com/api.php?action=query&titles=Events&prop=revisions&rvprop=content&rvslots=main&format=json";

const MONTHS = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};

const pad2 = (n) => String(n).padStart(2, "0");
const toIso = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;

function cleanWikiText(raw) {
  return String(raw || "")
    .replace(/\[\[File:[^\]]+\]\]/gi, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/'''?/g, "")
    .replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, "$1")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseFandomDatePart(part, fallbackYear) {
  const s = String(part || "")
    .replace(/\(UTC[^)]*\)/gi, "")
    .replace(/\b\d{1,2}:\d{2}\b/g, "")
    .replace(/(\d+)(st|nd|rd|th)\b/gi, "$1")
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const m = s.match(/([A-Za-z]+)\s+(\d{1,2})(?:\s+(\d{4}))?/);
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (!month) return null;
  const day = Number(m[2]);
  const year = m[3] ? Number(m[3]) : fallbackYear;
  return { year, month, day };
}

function parseFandomRange(raw) {
  const text = cleanWikiText(raw);
  const parts = text.split(/\s*[-–—]\s*/);
  if (parts.length < 2) {
    const single = parseFandomDatePart(text, null);
    if (!single || !single.year) return { start: null, end: null };
    return { start: toIso(single.year, single.month, single.day), end: null };
  }
  const endObj = parseFandomDatePart(parts[1], null);
  const startObj = parseFandomDatePart(parts[0], endObj ? endObj.year : null);
  if (!startObj || !startObj.year) return { start: null, end: null };
  let sy = startObj.year;
  if (endObj && endObj.year && sy === endObj.year && startObj.month === 12 && endObj.month <= 2) {
    sy -= 1;
  }
  const start = toIso(sy, startObj.month, startObj.day);
  const end = endObj && endObj.year ? toIso(endObj.year, endObj.month, endObj.day) : null;
  return { start, end };
}

const FANDOM_CATEGORIES = {
  "Version Events": "Version Event",
  "Character Story Events": "Character Story",
  "Side Events": "Side Event",
  "Time-Limited Events": "Time-Limited",
  "Warm Up Events": "Warm Up",
};

function stripCellAttrs(rawCell) {
  const s = String(rawCell || "").trim();
  const m = s.match(/^(?:(?:rowspan|colspan|style|class|align|valign|width|bgcolor)\s*=\s*(?:"[^"]*"|'[^']*'|\S+)\s*)+\|(.*)$/is);
  return m ? m[1] : s;
}

function extractRowspan(rawCell) {
  const m = String(rawCell || "").match(/\browspan\s*=\s*"?(\d+)"?/i);
  return m ? Math.max(1, Number(m[1])) : 1;
}

function extractFandomFile(rawCell) {
  const m = String(rawCell || "").match(/\[\[File:([^|\]]+)/i);
  return m ? m[1].trim() : "";
}

async function resolveAndDownloadFandomFiles(fileNames) {
  const unique = [...new Set(fileNames.filter(Boolean))];
  const result = new Map();
  if (!unique.length) return result;

  const destDir = path.join(ROOT, "images", "events");
  fs.mkdirSync(destDir, { recursive: true });

  // Check which ones are already cached on disk first
  const toResolve = [];
  for (const fname of unique) {
    const safe = `fandom_${fname.replace(/[^A-Za-z0-9._-]+/g, "_")}`;
    const destRel = path.posix.join("images", "events", safe);
    const destAbs = path.join(ROOT, destRel);
    if (fs.existsSync(destAbs) || fs.existsSync(webpPath(destAbs))) {
      result.set(fname, destRel);
    } else {
      toResolve.push({ fname, safe, destRel, destAbs });
    }
  }

  // Batch query MediaWiki imageinfo (max 50 titles per request)
  const urlByTitle = new Map();
  for (let i = 0; i < toResolve.length; i += 50) {
    const batch = toResolve.slice(i, i + 50);
    const titles = batch.map((b) => `File:${b.fname}`).join("|");
    const apiUrl = `https://reverse1999.fandom.com/api.php?action=query&titles=${encodeURIComponent(
      titles
    )}&prop=imageinfo&iiprop=url&format=json`;
    try {
      const res = await fetch(apiUrl, {
        headers: { "User-Agent": "SothebysMansionBot/1.0 (+https://sothebymansion.com)" },
      });
      if (!res.ok) continue;
      const json = await res.json();
      const pages = Object.values((json && json.query && json.query.pages) || {});
      const normMap = new Map();
      for (const n of (json && json.query && json.query.normalized) || []) {
        normMap.set(n.to, n.from);
      }
      for (const p of pages) {
        const info = p.imageinfo && p.imageinfo[0];
        if (!info || !info.url) continue;
        const origTitle = normMap.get(p.title) || p.title;
        urlByTitle.set(p.title, info.url);
        urlByTitle.set(origTitle, info.url);
      }
    } catch {}
  }

  let downloaded = 0;
  for (const item of toResolve) {
    const imgUrl = urlByTitle.get(`File:${item.fname}`) || urlByTitle.get(`File:${item.fname.replace(/_/g, " ")}`);
    if (!imgUrl) continue;
    try {
      const r = await fetch(imgUrl, {
        headers: { "User-Agent": "SothebysMansionBot/1.0 (+https://sothebymansion.com)" },
      });
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      fs.writeFileSync(item.destAbs, buf);
      result.set(item.fname, item.destRel);
      downloaded++;
    } catch {}
  }
  console.log(`fandom event banners: ${result.size}/${unique.length} ready (${downloaded} downloaded)`);
  return result;
}

function parseFandomWikitext(wt) {
  const events = [];
  const lines = wt.split(/\r?\n/);
  let category = null;
  let inTable = false;
  let cells = [];
  let pendingVersion = "";
  let pendingVersionRows = 0;

  const flushRow = () => {
    if (!category || cells.length < 2) {
      cells = [];
      return;
    }
    const rawTitleCell = stripCellAttrs(cells[0]);
    const fandomFile = extractFandomFile(rawTitleCell);
    const name = cleanWikiText(rawTitleCell);
    const { start, end } = parseFandomRange(stripCellAttrs(cells[1]));
    let version = "";
    if (cells[2] !== undefined) {
      const span = extractRowspan(cells[2]);
      version = cleanWikiText(stripCellAttrs(cells[2]));
      if (span > 1) {
        pendingVersion = version;
        pendingVersionRows = span - 1;
      }
    } else if (pendingVersionRows > 0) {
      version = pendingVersion;
      pendingVersionRows -= 1;
    }
    if (name && start) {
      events.push({
        server: "global",
        category,
        name,
        nameZh: "",
        version,
        start,
        end,
        ...(fandomFile ? { _fandomFile: fandomFile } : {}),
      });
    }
    cells = [];
  };

  for (const line of lines) {
    const heading = line.match(/^==\s*([^=]+?)\s*==$/);
    if (heading) {
      flushRow();
      inTable = false;
      pendingVersion = "";
      pendingVersionRows = 0;
      category = FANDOM_CATEGORIES[heading[1].trim()] || null;
      continue;
    }
    if (!category) continue;
    if (line.startsWith("{|")) {
      inTable = true;
      cells = [];
      pendingVersion = "";
      pendingVersionRows = 0;
      continue;
    }
    if (line.startsWith("|}")) {
      flushRow();
      inTable = false;
      continue;
    }
    if (!inTable) continue;
    if (line.startsWith("|-")) {
      flushRow();
      continue;
    }
    if (line.startsWith("!")) continue;
    if (line.startsWith("|")) {
      const parts = line.slice(1).split("||");
      for (const p of parts) cells.push(p);
    }
  }
  flushRow();
  return events;
}

function cleanHtml(s) {
  return String(s || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function splitCnEnTitle(text) {
  // e.g. "亚特兰蒂斯谋杀案 A Death at Romenel Manor" or "《绿松石蛇俱乐部》 The Turquoise Serpent Club"
  const stripped = text.replace(/^(?:S\s*\d+|\d+\.\d+)\s+/i, "").trim();
  const m = stripped.match(/^(.*?[\u4e00-\u9fff！？」』】）—·：》0-9])\s+([A-Za-z0-9\u0400-\u04ff“"'].*)$/);
  if (m) return { nameZh: m[1].trim(), name: m[2].trim() };
  return { nameZh: stripped, name: stripped };
}

function parseHuijiTime(raw, contextYear) {
  const s = String(raw || "").trim();
  let version = "";
  let rest = s;
  const vm = s.match(/^((?:S\s*\d+|\d+\s*\.\s*\d+))\s+(.+)$/i);
  if (vm) {
    version = vm[1].replace(/\s+/g, "");
    rest = vm[2].trim();
  }
  const dm = rest.match(/^(?:(\d{2,4})\/)?(\d{1,2})\/(\d{1,2})\s*[-–—~]\s*(?:(\d{2,4})\/)?(\d{1,2})\/(\d{1,2})/) ||
    rest.match(/^(?:(\d{2,4})\/)?(\d{1,2})\/(\d{1,2})\s*[-–—~]\s*()(\d{2})(\d{2})\d*/);
  if (!dm) return { version, start: null, end: null, nextYear: contextYear };

  const normY = (y, fallback) => {
    if (!y) return fallback;
    const n = Number(y);
    return n < 100 ? 2000 + n : n;
  };
  const sm = Number(dm[2]);
  const sd = Number(dm[3]);
  const em = Number(dm[5]);
  const ed = Number(dm[6]);
  let sy = normY(dm[1], contextYear);
  let ey = normY(dm[4], sy);
  if (!sy) return { version, start: null, end: null, nextYear: contextYear };
  if (!dm[4] && sm === 12 && em <= 2) ey = sy + 1;
  if (sy > ey) {
    // Handle occasional sheet typo like 01/16 - 01/11
    if (sm === 1 && em === 1 && sd > ed) {
      return { version, start: toIso(sy, sm, sd), end: null, nextYear: ey };
    }
  }
  return { version, start: toIso(sy, sm, sd), end: toIso(ey, em, ed), nextYear: sy };
}

function extractHuijiBanner(rawHtml) {
  const imgs = [...String(rawHtml || "").matchAll(/<img[^>]+src="([^"]+)"[^>]*>/gi)].map((m) => m[1]);
  const pick =
    imgs.find((src) => /Banner_/i.test(src) && !/30px-/i.test(src)) ||
    imgs.find((src) => /(?:400px|600px)-/i.test(src) && !/Item|Achievement/i.test(src));
  if (!pick) return "";
  let decoded = pick;
  try {
    decoded = decodeURIComponent(pick);
  } catch {}
  const srcPath = path.join(ROOT, "data", "huiji_holder", decoded);
  if (!fs.existsSync(srcPath)) return "";
  const base = path.basename(decoded).replace(/[^A-Za-z0-9._\-\u4e00-\u9fff]+/g, "_");
  const destRel = path.posix.join("images", "events", base);
  const destAbs = path.join(ROOT, destRel);
  if (!fs.existsSync(destAbs) && !fs.existsSync(webpPath(destAbs))) {
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.copyFileSync(srcPath, destAbs);
  }
  return destRel;
}

function parseHuijiHtml(html) {
  if (!fs.existsSync(HUIJI_FILE)) return [];
  const tables = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)];
  const TABLE_SPECS = [
    { idx: 32, category: "Version Event", mode: "activity_time" },
    { idx: 33, category: "Time-Limited", mode: "activity_time" },
    { idx: 34, category: "Side Event", mode: "activity_time" },
    { idx: 35, category: "Side Event", mode: "ver_sub_time" },
    { idx: 36, category: "Side Event", mode: "ver_sub_time" },
    { idx: 37, category: "Side Event", mode: "ver_sub_time" },
    { idx: 38, category: "Side Event", mode: "ver_sub_time" },
    { idx: 39, category: "Side Event", mode: "ver_sub_time" },
    { idx: 40, category: "Side Event", mode: "ver_sub_time" },
    { idx: 42, category: "Warm Up", mode: "activity_time" },
    { idx: 44, category: "Sign-In", mode: "activity_time" },
    { idx: 45, category: "Event Rerun", mode: "activity_time" },
  ];

  const events = [];
  for (const spec of TABLE_SPECS) {
    const tbl = tables[spec.idx];
    if (!tbl) continue;
    const rows = [...tbl[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
    let contextYear = 2026;
    for (const r of rows) {
      const rawCells = [...r[1].matchAll(/<(t[hd])\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((c) => c[2]);
      const cells = rawCells.map((c) => cleanHtml(c));
      if (!cells.length) continue;
      if (cells.length === 1) {
        const ym = cells[0].match(/^(\d{4})年$/);
        if (ym) contextYear = Number(ym[1]);
        continue;
      }
      if (cells[0] === "活动" || cells[0] === "版本" || cells[0] === "重映剧情" || cells[0] === "常驻活动") continue;

      let titleRaw = "";
      let timeRaw = "";
      let verOverride = "";
      if (spec.mode === "ver_sub_time") {
        if (cells.length < 3) continue;
        verOverride = cells[0].replace(/\s+/g, "");
        titleRaw = cells[1];
        timeRaw = cells[2];
      } else {
        if (cells.length < 2) continue;
        titleRaw = cells[0];
        timeRaw = cells[1];
      }

      const parsed = parseHuijiTime(timeRaw, contextYear);
      if (!parsed.start) continue;
      contextYear = parsed.nextYear || contextYear;
      const { nameZh, name } = splitCnEnTitle(titleRaw);
      const banner = extractHuijiBanner(r[1]);
      events.push({
        server: "cn",
        category: spec.category,
        name: name || nameZh,
        nameZh,
        version: verOverride || parsed.version || "",
        start: parsed.start,
        end: parsed.end,
        ...(banner ? { banner } : {}),
      });
    }
  }
  return events;
}

const fandomRes = await fetch(FANDOM_API, {
  headers: { "User-Agent": "SothebysMansionBot/1.0 (+https://sothebymansion.com)" },
});
if (!fandomRes.ok) throw new Error(`Fandom HTTP ${fandomRes.status}`);
function parseHuijiPatchFile(filePath, version) {
  if (!fs.existsSync(filePath)) return [];
  const html = fs.readFileSync(filePath, "utf8");
  const matches = [...html.matchAll(/(?:<h[234][^>]*>([\s\S]*?)<\/h[234]>|<div class="infopad"[^>]*>([\s\S]*?)<\/div>)/gi)];
  let lastHeading = "";
  let lastHeadingIdx = 0;
  const events = [];
  for (const m of matches) {
    if (m[1]) {
      lastHeading = cleanHtml(m[1]);
      lastHeadingIdx = m.index;
      continue;
    }
    if (!m[2] || !/活动时间/.test(m[2]) || !lastHeading) continue;
    const text = cleanHtml(m[2]);
    const dm = text.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})(?:\s+\d{1,2}:\d{2})?\s*[-–—~]\s*(?:(\d{4})\/)?(\d{1,2})\/(\d{1,2})/);
    if (!dm) continue;
    const sy = Number(dm[1]);
    const sm = Number(dm[2]);
    const sd = Number(dm[3]);
    let ey = dm[4] ? Number(dm[4]) : sy;
    const em = Number(dm[5]);
    const ed = Number(dm[6]);
    if (!dm[4] && sm === 12 && em <= 2) ey = sy + 1;
    const start = toIso(sy, sm, sd);
    const end = toIso(ey, em, ed);
    if (start > end) continue;

    let category = "Side Event";
    if (/焦点闪回|趋光性|UTTU/i.test(lastHeading)) category = "Time-Limited";
    else if (/登录送|签到/i.test(lastHeading)) category = "Sign-In";

    const sectionSlice = html.slice(lastHeadingIdx, m.index);
    const banner = extractHuijiBanner(sectionSlice);

    events.push({
      server: "cn",
      category,
      name: lastHeading,
      nameZh: lastHeading,
      version,
      start,
      end,
      ...(banner ? { banner } : {}),
    });
  }
  return events;
}

function copyMeruiImage(fileName) {
  const srcPath = path.join(ROOT, "data", "huiji_holder", "4.0_merui_files", fileName);
  if (!fs.existsSync(srcPath)) return "";
  const destRel = path.posix.join("images", "events", `merui40_${fileName}`);
  const destAbs = path.join(ROOT, destRel);
  if (!fs.existsSync(destAbs)) {
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.copyFileSync(srcPath, destAbs);
  }
  return destRel;
}

function enrichFromMerui40(cnEvents) {
  const meruiHtmlPath = path.join(ROOT, "data", "huiji_holder", "4.0_merui.htm");
  if (!fs.existsSync(meruiHtmlPath)) return cnEvents;

  const lilyaStoryImg = copyMeruiImage("story3_V-AT.webp");
  const drakeStoryImg = copyMeruiImage("story4_V-AT.webp");
  const critterImg = copyMeruiImage("crittercrash_V-AT.webp");
  const manesImg = copyMeruiImage("manes_V-AT.webp");
  const roarImg = copyMeruiImage("roar1_V-AT.webp");
  const jukeboxImg = copyMeruiImage("roar2_V-AT.webp");
  const doubleImg = copyMeruiImage("double_V-AT.webp");
  const garmentImg = copyMeruiImage("garment_discount_V-AT.webp");
  const loginImg = copyMeruiImage("login1_V-AT.webp");
  const greetingsImg = copyMeruiImage("greetings_V-AT.webp");

  const out = cnEvents
    .map((ev) => {
      if (ev.version === "4.0" && !ev.banner) {
        const key = ev.nameZh || ev.name || "";
        if (/小怪物翻斗棋|Critter/i.test(key) && critterImg) return { ...ev, banner: critterImg };
        if (/鬃毛邮报|Mane/i.test(key) && manesImg) return { ...ev, banner: manesImg };
        if (/吼吼点唱机/i.test(key) && roarImg) return { ...ev, banner: roarImg };
        if (/吼吼狂欢夜/i.test(key) && jukeboxImg) return { ...ev, banner: jukeboxImg };
        if (/双重解析|Double Analysis/i.test(key) && doubleImg) return { ...ev, banner: doubleImg };
        if (/成衣订购/i.test(key) && garmentImg) return { ...ev, banner: garmentImg };
        if (/登录送十连/i.test(key) && loginImg) return { ...ev, banner: loginImg };
        if (/箱装友谊/i.test(key) && greetingsImg) return { ...ev, banner: greetingsImg };
      }
      return ev;
    })
    // Drop minor 4.0 sub-events not featured in 4.0_merui.htm (those without a banner)
    .filter((ev) => ev.version !== "4.0" || Boolean(ev.banner));

  const hasName = new Set(out.map((e) => e.name));
  if (!hasName.has("To The Sky Once Young")) {
    out.push({
      server: "cn",
      category: "Character Story",
      name: "To The Sky Once Young",
      nameZh: "致曾年轻的天空",
      version: "4.0",
      start: "2026-09-24",
      end: "2026-11-05",
      ...(lilyaStoryImg ? { banner: lilyaStoryImg } : {}),
    });
  }
  if (!hasName.has("The Unsworn")) {
    out.push({
      server: "cn",
      category: "Character Story",
      name: "The Unsworn",
      nameZh: "未誓者",
      version: "4.0",
      start: "2026-10-15",
      end: "2026-11-05",
      ...(drakeStoryImg ? { banner: drakeStoryImg } : {}),
    });
  }
  return out;
}

const fandomJson = await fandomRes.json();
const wt = Object.values(fandomJson.query.pages)[0].revisions[0].slots.main["*"];
const globalEventsRaw = parseFandomWikitext(wt);
const fandomBannerMap = await resolveAndDownloadFandomFiles(globalEventsRaw.map((e) => e._fandomFile));
const globalEvents = globalEventsRaw.map(({ _fandomFile, ...ev }) => {
  const banner = _fandomFile ? fandomBannerMap.get(_fandomFile) : "";
  return banner ? { ...ev, banner } : ev;
});
const cnBaseEvents = fs.existsSync(HUIJI_FILE) ? parseHuijiHtml(fs.readFileSync(HUIJI_FILE, "utf8")) : [];
const cnSeen = new Set(cnBaseEvents.map((e) => `${e.start}|${e.nameZh}`));
const cnPatchEvents = [
  ...parseHuijiPatchFile(path.join(ROOT, "data", "huiji_holder", "4.0.htm"), "4.0"),
  ...parseHuijiPatchFile(path.join(ROOT, "data", "huiji_holder", "4.1.htm"), "4.1"),
].filter((e) => !cnSeen.has(`${e.start}|${e.nameZh}`));
const cnEvents = enrichFromMerui40([...cnBaseEvents, ...cnPatchEvents]);

// The site shows the WebP copy of each picture.
const pairs = new Map();
for (const ev of [...globalEvents, ...cnEvents]) {
  if (!ev.banner) continue;
  const src = path.join(ROOT, ev.banner);
  const dest = webpPath(src);
  if (dest !== src && !fs.existsSync(dest)) pairs.set(src, dest);
  ev.banner = webpPath(ev.banner);
}
toWebp([...pairs]);

const snapshot = {
  fetchedAt: new Date().toISOString(),
  sources: [
    "https://reverse1999.fandom.com/wiki/Events",
    "data/huiji_holder/a.htm",
  ],
  global: globalEvents,
  cn: cnEvents,
};

fs.writeFileSync(OUT_FILE, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
console.log(`wrote ${OUT_FILE}: ${globalEvents.length} global, ${cnEvents.length} cn`);
