/**
 * `data/events.json` — Global + CN + predicted (+84d) events for the Timeline.
 * Reads `data/event_history.json` (snapshot from Fandom + HuijiWiki) and
 * enriches EN/CN names from St-Pavlov's `activity.json` where matched.
 */
import fs from "node:fs";
import path from "node:path";
import { MAPS, ROOT } from "../config.mjs";
import { table } from "../sources.mjs";
import { readJson } from "../util.mjs";
import { addDays, normName } from "./banners.mjs";

const HISTORY_FILE = path.join(ROOT, "data", "event_history.json");
const NAMES_MAP_FILE = path.join(MAPS, "event-names.json");
const LAG_DAYS = 84;

function slug(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function eventsData() {
  if (!fs.existsSync(HISTORY_FILE)) {
    return { fetchedAt: null, predictedLagDays: LAG_DAYS, events: [] };
  }
  const snap = readJson(HISTORY_FILE);
  const nameOverrides = fs.existsSync(NAMES_MAP_FILE) ? readJson(NAMES_MAP_FILE) : {};
  const byEn = new Map();
  const byZh = new Map();
  for (const row of [...table("global", "activity"), ...table("cn", "activity")]) {
    const en = normName(row.nameEn);
    const zh = String(row.name || "").trim();
    if (en && !byEn.has(en)) byEn.set(en, row);
    if (zh && !byZh.has(zh)) byZh.set(zh, row);
  }

  const cnBannerByName = new Map();
  for (const r of snap.cn || []) {
    if (!r.banner) continue;
    const key = normName(r.name);
    if (key && !cnBannerByName.has(key)) cnBannerByName.set(key, r.banner);
  }

  const normalize = (row, server, idx) => {
    // A window whose end precedes its start is corrupt source data. Treating it as
    // open-ended would draw a bar that runs to the end of the board, so drop the row
    // entirely instead of inventing a date.
    if (row.start && row.end && row.end < row.start) return null;
    const end = row.end && row.start && row.end >= row.start ? row.end : null;
    const act = byZh.get(String(row.nameZh || "").trim()) || byEn.get(normName(row.name));
    const zhKey = String(row.nameZh || row.name || "").trim();
    const enFromMap = nameOverrides[zhKey] || "";
    const enFromAct = act && act.nameEn ? act.nameEn : "";
    let name = enFromMap || row.name || enFromAct || row.nameZh || "";
    if (/[\u4e00-\u9fff]/.test(name) && enFromAct) name = enFromAct;
    const nameZh = row.nameZh || (act && act.name) || "";
    const banner = row.banner || cnBannerByName.get(normName(name)) || "";
    return {
      id: `${server}:event:${row.start}:${slug(name)}:${idx}`,
      server,
      kind: "event",
      category: row.category || "Event",
      name,
      nameZh,
      version: String(row.version || "").trim(),
      start: row.start,
      end,
      ...(banner ? { banner } : {}),
      predicted: false,
    };
  };

  const globalRows = (snap.global || []).map((r, i) => normalize(r, "global", i)).filter(Boolean);
  const cnRows = (snap.cn || []).map((r, i) => normalize(r, "cn", i)).filter(Boolean);

  const globalVerStart = new Map();
  const cnVerStart = new Map();
  for (const r of globalRows) {
    if (r.category === "Version Event" && r.version && r.start && !globalVerStart.has(r.version)) {
      globalVerStart.set(r.version, r.start);
    }
  }
  for (const r of cnRows) {
    if (r.category === "Version Event" && r.version && r.start && !cnVerStart.has(r.version)) {
      cnVerStart.set(r.version, r.start);
    }
  }
  const patchLag = new Map();
  for (const [ver, gStart] of globalVerStart) {
    const cStart = cnVerStart.get(ver);
    if (!cStart) continue;
    const diff = Math.round((Date.parse(gStart) - Date.parse(cStart)) / 86400000);
    if (diff > 0 && diff < 250) patchLag.set(ver, diff);
  }

  const verNum = (v) => {
    const m = String(v || "").match(/^(\d+)\.(\d+)$/);
    return m ? Number(m[1]) * 100 + Number(m[2]) : null;
  };

  const globalKeys = new Set(globalRows.map((r) => `${r.category}|${normName(r.name)}`));
  const horizon = globalRows.reduce((max, r) => (r.start > max ? r.start : max), "");
  const predicted = [];
  for (let i = 0; i < cnRows.length; i++) {
    const r = cnRows[i];
    if (!r.start) continue;
    const vn = verNum(r.version);
    const isPastOrCurrentGlobalPatch = vn !== null && vn <= 309;
    const key = `${r.category}|${normName(r.name)}`;
    const lag = patchLag.get(r.version) || LAG_DAYS;
    const start = addDays(r.start, lag);

    if (isPastOrCurrentGlobalPatch) {
      // Any CN event from version <= 3.9 missing from Fandom Global (e.g. Event Rerun, Sign-In)
      if (globalKeys.has(key)) continue;
      globalKeys.add(key);
      predicted.push({
        id: `global:cn-backfill:event:${r.start}:${slug(r.name)}:${i}`,
        server: "global",
        kind: "event",
        category: r.category,
        name: r.name,
        nameZh: r.nameZh,
        version: r.version,
        start,
        end: r.end ? addDays(r.end, lag) : null,
        ...(r.banner ? { banner: r.banner } : {}),
        predicted: vn === 309,
      });
      continue;
    }

    if (horizon && start <= horizon) continue;
    predicted.push({
      id: `global:pred:event:${r.start}:${slug(r.name)}:${i}`,
      server: "global",
      kind: "event",
      category: r.category,
      name: r.name,
      nameZh: r.nameZh,
      version: r.version,
      start,
      end: r.end ? addDays(r.end, LAG_DAYS) : null,
      ...(r.banner ? { banner: r.banner } : {}),
      predicted: true,
      lagDays: LAG_DAYS,
      cnStart: r.start,
      cnEnd: r.end,
    });
  }

  const events = [...globalRows, ...cnRows, ...predicted].sort((a, b) => {
    if (a.start !== b.start) return a.start < b.start ? -1 : 1;
    if (a.server !== b.server) return a.server < b.server ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return {
    fetchedAt: snap.fetchedAt || null,
    predictedLagDays: LAG_DAYS,
    events,
  };
}
