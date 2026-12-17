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
import { eventTag } from "../../events/tags.mjs";
import { addDays, normName } from "./banners.mjs";

const HISTORY_FILE = path.join(ROOT, "data", "event_history.json");
const NAMES_MAP_FILE = path.join(MAPS, "event-names.json");
const OVERVIEWS_DIR = path.join(ROOT, "content", "patch_overviews");
const LAG_DAYS = 84;

const OVERVIEW_ALIAS_PAIRS = [
  ["sonata of a falcon", "10x free summons kestrel s aria"],
  ["version 4 0 log in events", "10x free summons kestrel s aria"],
  ["friendship in suitcase kindred spirit", "suitcase friendship inspiration from a true friend"],
  ["night of endless melodies mystery box carnival hub", "suitcase friendship inspiration from a true friend"],
  ["roar jukebox master tape", "roar jukebox collector s master"],
  ["log in to claim cut to fit garment", "garment sale selection"],
  ["days by the shore cut to fit garment", "garment sale selection"],
  ["roaring revelry", "roar carnival night"],
];

const OVERVIEW_ART_BY_TITLE = {
  "pa gur yv y porthaur": "images/events/merui40_cover_V-AT.webp",
  "free regulus theme garment": "images/events/merui40_greatest_chord.webp",
  "free regulus theme garment the greatest chord": "images/events/merui40_greatest_chord.webp",
  "log in to claim 37 s exclusive cocoon of myths": "images/events/merui40_days_by_shore.webp",
  "days by the shore cut to fit garment": "images/events/merui40_days_by_shore.webp",
  "luxurious gifts": "images/events/merui40_luxurious_gifts.webp",
  "night of endless melodies mystery box carnival hub": "images/events/merui40_luxurious_gifts.webp",
  "sign in event": "images/events/merui40_login2_V-AT.webp",
  "sign in event pa gur yv y porthaur": "images/events/merui40_login2_V-AT.webp",
  "version 4 0 log in events pa gur yv y porthaur sonata of a falcon": "images/events/merui40_login2_V-AT.webp",
  "log in to get an unowned 6 star character": "images/events/merui40_free_V-AT.webp",
  "critters fry day": "images/events/merui40_critterfryday_V-AT.webp",
  "auguries of innocence": "images/events/merui40_anecdote_V-AT.webp",
  "critter crash": "images/events/merui40_crittercrash_V-AT.webp",
  "mane s bulletin": "images/events/merui40_manes_V-AT.webp",
  "focused flashback": "images/events/merui40_flashback_V-AT.webp",
  "roar jukebox": "images/events/merui40_roar1_V-AT.webp",
  "roar jukebox the empty seat": "images/events/merui40_roar1_V-AT.webp",
  "roar jukebox master tape": "images/events/merui40_roar3_V-AT.webp",
  "for grace and glory": "images/events/merui40_wilderness_V-AT.webp",
  "utopia aglow card 0 to 21 garment shop": "images/events/merui40_wilderness_V-AT.webp",
  "version 4 0 garment shop reruns wilderness pack": "images/events/merui40_wilderness_V-AT.webp",
  "past garments back in store": "images/events/merui40_garmentrerun_V-AT.webp",
  "greetings from the suitcase": "images/events/greetings_from_the_suitcase.webp",
};

const KNOWN_EVENT_CATEGORIES = new Set([
  "Version Event",
  "Character Story",
  "Anecdote",
  "Side Event",
  "Time-Limited",
  "Warm Up",
  "Sign-In",
  "Event Rerun",
]);

function parseOverviewDates(ev, fallbackStart) {
  if (ev.start && /^\d{4}-\d{2}-\d{2}/.test(String(ev.start))) {
    const start = String(ev.start).slice(0, 10);
    const end = ev.end && /^\d{4}-\d{2}-\d{2}/.test(String(ev.end)) ? String(ev.end).slice(0, 10) : null;
    return { start, end };
  }
  const texts = [ev.duration, ev.duration_text, ev.event_shop_duration, ...(ev.sub_events || []).map((s) => s.duration)].filter(Boolean);
  const dates = [];
  for (const txt of texts) {
    const matches = String(txt).match(/\d{4}-\d{2}-\d{2}/g);
    if (matches) dates.push(...matches);
  }
  dates.sort();
  const isPermanent = /\bpermanent\b/i.test(String(ev.duration || ev.duration_text || ""));
  if (!dates.length) return { start: fallbackStart || "", end: null };
  const start = dates[0];
  const end = isPermanent || dates.length === 1 ? null : dates[dates.length - 1];
  return { start, end };
}

function classifyOverviewEvent(ev) {
  const t = `${ev.title || ""} ${ev.subtitle || ""}`.toLowerCase();
  if (/\bmain event\b|\bnew main story\b/.test(t)) return "Version Event";
  if (/\banecdote\b/.test(t)) return "Anecdote";
  if (/\bcharacter story\b/.test(t)) return "Character Story";
  if (/\bsign-in\b|\bsign in\b|\blog in to get 10 summons\b/.test(t)) return "Sign-In";
  if (/\bwarm[- ]?up\b/.test(t)) return "Warm Up";
  if (/\bevent rerun\b/.test(t)) return "Event Rerun";
  if (/\bmini-game\b|\bmane's bulletin\b|\bcritter crash\b|\bfocused flashback\b|\buttu\b|\bevent shop\b|\bgarments?\b|\broar jukebox\b|\bwilderness\b|\bbook of deeds\b/.test(t)) {
    return "Time-Limited";
  }
  return "Side Event";
}

function isShopOrPassEvent(ev) {
  if (typeof ev.isShopPass === "boolean") return ev.isShopPass;
  const t = `${ev.title || ev.name || ""} ${ev.subtitle || ""}`.toLowerCase();
  // Free festival Jukebox ("Master Tape" / "Free Festival") stays as a freebie event;
  // paid Battle Pass & paid Garment/Wilderness shops are flagged as Shop & Pass.
  if (/\bfree\b/.test(t) && /\broar jukebox\b/.test(t)) return false;
  if (/\broar jukebox\b|\bbattle pass\b|\bgarment shop\b|\bpast garments\b|\bwilderness\b|\bgarment sale\b|\bseries garments\b/.test(t)) {
    return true;
  }
  return false;
}

function inferEventPriority(ev, category) {
  if (Number.isFinite(Number(ev.priority))) return Number(ev.priority);
  if (isShopOrPassEvent(ev)) return 10;
  const t = `${ev.title || ev.name || ""} ${ev.subtitle || ""} ${ev.description || ev.details || ""}`.toLowerCase();
  if (category === "Version Event") return 100;
  if (category === "Sign-In") return 90;
  if (/\bhub\b|mystery box carnival|unowned 6|selectable.*6|free.*6|wondrous invitation|main event shop|silver jubilee|book of deeds/.test(t)) return 85;
  if (/\bfocused flashback\b|\bmane's bulletin\b|\buttu\b|\bdouble analysis\b|cocoon of myths/.test(t)) return 75;
  if (category === "Character Story" || category === "Anecdote") return 70;
  if (/\bfree\b.*\bgarment\b|\bfree\b.*\broar jukebox\b|master tape|days by the shore/.test(t)) return 65;
  if (/\bmini-game\b|\bcritter|\bsnowflake\b/.test(t)) return 55;
  if (/\bportrait of the past\b|\beuphoria and lucidity\b/.test(t)) return 45;
  if (/\bgreetings from the suitcase\b|\breturnee\b/.test(t)) return 30;
  if (/\broaring revelry\b|\broar carnival\b/.test(t)) return 25;
  return 50;
}

function splitTwoPartSignIn(ev, category, out, patchTitle) {
  const text = `${ev.title || ""} ${out.durationText || ""} ${out.details || ""}`;
  const isSignIn =
    category === "Sign-In" ||
    ((out.tag === "Freebies" || /sign-?in/i.test(ev.title || "")) && /two parts|part\s*i\b/i.test(text));
  if (!isSignIn) return;
  if ((out.subEvents || []).some((s) => /\b(Part\s*)?II\b/i.test(s.name || ""))) return;

  const chunks = String(out.durationText || "").split("|").map((s) => s.trim()).filter(Boolean);
  if (chunks.length !== 2) return;
  const ranges = chunks.map((c) => [...c.matchAll(/\d{4}-\d{2}-\d{2}/g)].map((m) => m[0]));
  if (ranges.some((r) => r.length < 2)) return;

  const rewards = Array.isArray(out.rewards) ? out.rewards : [];
  let total = rewards.find((r) => /^unilog$/i.test(String(r.item || "").trim()) && r.count > 0)?.count || 0;
  if (!total) {
    const m =
      rewards.map((r) => String(r.item || "")).join(" ").match(/Unilog\s*[x×]\s*(\d+)/i) ||
      text.match(/Unilog\s*[x×]\s*(\d+)/i) ||
      text.match(/\b(\d+)\s+Free\s+Summons\b/i);
    if (m) total = Number(m[1]);
  }
  if (!total || total < 2) return;

  const base = String(patchTitle || ev.title || "")
    .replace(/:\s*Sign-in Event$/i, "")
    .replace(/^Sign-in Event\s*:?\s*/i, "")
    .trim();
  const partName = (n) => (base && !/^Version\s+\d/i.test(base) ? `Sign-in: ${base} ${n}` : `Part ${n}`);

  const first = Math.floor(total / 2);
  const second = total - first;
  out.subEvents = [
    { name: partName("I"), start: ranges[0][0], end: ranges[0][1], rewards: [{ item: "Unilog", count: first }] },
    { name: partName("II"), start: ranges[1][0], end: ranges[1][1], rewards: [{ item: "Unilog", count: second }] },
    ...(out.subEvents || []),
  ];
  const rest = rewards.filter(
    (r) => !/^unilog$/i.test(String(r.item || "").trim()) && !/contains two parts.*Unilog/i.test(String(r.item || ""))
  );
  if (rest.length) out.rewards = rest;
  else delete out.rewards;
}

function buildOverviewPayload(ev, category, patchTitle) {
  const out = {};
  if (ev.subtitle) out.subtitle = ev.subtitle;
  if (ev.eligibility && String(ev.eligibility).trim().toLowerCase() !== "none") out.eligibility = ev.eligibility;
  if (ev.duration_text || ev.duration) out.durationText = ev.duration_text || ev.duration;
  if (ev.event_shop_duration) out.eventShopDuration = ev.event_shop_duration;
  if (ev.description || ev.details) out.details = ev.description || ev.details;
  if (Array.isArray(ev.rewards) && ev.rewards.length) out.rewards = ev.rewards;
  if (ev.main_rewards) out.mainRewards = ev.main_rewards;
  if (ev.targets) out.targets = ev.targets;
  if (ev.notes) out.notes = ev.notes;
  if (Array.isArray(ev.chapters) && ev.chapters.length) out.chapters = ev.chapters;
  if (Array.isArray(ev.sub_events) && ev.sub_events.length) out.subEvents = ev.sub_events;
  if (Array.isArray(ev.garments) && ev.garments.length) out.garments = ev.garments;
  if (Array.isArray(ev.rerun_series) && ev.rerun_series.length) out.rerunSeries = ev.rerun_series;
  if (Array.isArray(ev.characters_available) && ev.characters_available.length) out.charactersAvailable = ev.characters_available;
  if (Array.isArray(ev.new_photomancy_character) && ev.new_photomancy_character.length) out.newPhotomancy = ev.new_photomancy_character;
  if (ev.tag) out.tag = ev.tag;
  if (ev.group) out.group = ev.group;
  // Server picker on the Timeline (timeline.js TIMELINE_SERVERS): where it runs, and a server's own dates.
  if (Array.isArray(ev.servers) && ev.servers.length) out.servers = ev.servers;
  if (ev.overrides && typeof ev.overrides === "object") out.overrides = ev.overrides;
  if (Array.isArray(ev.packs) && ev.packs.length) out.packs = ev.packs;
  if (Array.isArray(ev.times) && ev.times.length) out.times = ev.times;
  if (ev.vi && typeof ev.vi === "object") out.vi = ev.vi;
  if (ev.zh && typeof ev.zh === "object") out.zh = ev.zh;
  out.priority = inferEventPriority(ev, category);
  if (isShopOrPassEvent(ev)) out.isShopPass = true;
  splitTwoPartSignIn(ev, category, out, patchTitle);
  return out;
}

function overviewMatchKeys(ev) {
  const keys = new Set();
  for (const s of [ev.title, ev.subtitle]) {
    const k = normName(s);
    if (!k) continue;
    keys.add(k);
    for (const [a, b] of OVERVIEW_ALIAS_PAIRS) {
      if (k === a) keys.add(b);
      if (k === b) keys.add(a);
    }
  }
  return keys;
}

function extractOverviewEntries(doc) {
  // Format A (standard): { version, title, events: [{ category, ... }], systems: [...], banners: [...] }
  // `systems` and `banners` are intentionally kept separate so they do not dilute the Timeline's `events`.
  if (doc && typeof doc === "object" && !Array.isArray(doc) && Array.isArray(doc.events)) {
    const out = [];
    for (const raw of doc.events) {
      const cat = raw.category && KNOWN_EVENT_CATEGORIES.has(raw.category) ? raw.category : classifyOverviewEvent(raw);
      out.push({ raw, explicitCategory: cat });
    }
    return out;
  }
  // Format B (categorized): { version, title, categories: { "Version Event": [...], ... } }
  if (doc && typeof doc === "object" && !Array.isArray(doc) && doc.categories && typeof doc.categories === "object") {
    const out = [];
    for (const [catName, list] of Object.entries(doc.categories)) {
      if (!Array.isArray(list)) continue;
      if (/^banners?$/i.test(catName.trim())) continue;
      const mappedCat = KNOWN_EVENT_CATEGORIES.has(catName) ? catName : "Side Event";
      for (const raw of list) out.push({ raw, explicitCategory: mappedCat });
    }
    return out;
  }
  // Format C (legacy): [ { page, events: [...] }, ... ]
  if (Array.isArray(doc)) {
    const out = [];
    for (const page of doc) {
      for (const raw of Array.isArray(page.events) ? page.events : []) {
        out.push({ raw, explicitCategory: null });
      }
    }
    return out;
  }
  return [];
}

function mergePatchOverviews(allEvents) {
  if (!fs.existsSync(OVERVIEWS_DIR)) return allEvents;
  const files = fs.readdirSync(OVERVIEWS_DIR).filter((f) => f.endsWith(".json")).sort();
  if (!files.length) return allEvents;

  const added = [];
  const dropped = new Set();
  for (const file of files) {
    const doc = readJson(path.join(OVERVIEWS_DIR, file));
    const version = String((doc && !Array.isArray(doc) && doc.version) || path.basename(file, ".json")).trim();
    const docServer = String((doc && !Array.isArray(doc) && doc.server) || "global").toLowerCase();
    const isCnOverview = docServer === "cn";
    const entries = extractOverviewEntries(doc);
    if (!entries.length) continue;

    const patchGlobalEvents = allEvents.filter((e) => e.server === "global" && e.version === version);
    const patchCnEvents = allEvents.filter((e) => e.server === "cn" && e.version === version);
    const targetEvents = isCnOverview ? patchCnEvents : patchGlobalEvents;

    const fallbackStart =
      targetEvents.find((e) => e.category === "Version Event" && e.start)?.start ||
      targetEvents.find((e) => e.start)?.start ||
      "";

    // A patch synced from Bluepoch's preview lists every event there is: anything else does not exist.
    const isComplete = !isCnOverview && Boolean(doc.meta?.bluepoch_post);

    let seq = 0;
    const usedIds = new Set();
    const usedPredIds = new Set();

    for (const { raw, explicitCategory } of entries) {
      seq += 1;
      const keys = overviewMatchKeys(raw);
      if (raw.nameZh) keys.add(normName(raw.nameZh));
      const rawCat = explicitCategory || classifyOverviewEvent(raw);
      const payload = buildOverviewPayload(raw, rawCat, doc?.title);
      const { start, end } = parseOverviewDates(raw, fallbackStart);

      const artKey = normName(raw.title);
      const existingFile = (p) => (p && fs.existsSync(path.join(ROOT, p)) ? p : "");
      const globalExplicit = existingFile(raw.banner);
      const cnExplicit = existingFile(raw.bannerCn);
      const fallbackArt = existingFile(OVERVIEW_ART_BY_TITLE[artKey]);
      const overrideBanner = isCnOverview
        ? cnExplicit || globalExplicit || fallbackArt
        : globalExplicit || cnExplicit || fallbackArt;
      const globalPredBanner = globalExplicit || cnExplicit || fallbackArt;

      const displayName =
        raw.subtitle && /^(sign-in event|roar jukebox)$/i.test(String(raw.title || "").trim())
          ? `${raw.title}: ${raw.subtitle}`
          : raw.title || raw.subtitle || `Patch ${version} Event ${seq}`;

      const match = targetEvents.find((e) => {
        if (usedIds.has(e.id)) return false;
        if (!keys.has(normName(e.name)) && !(e.nameZh && keys.has(normName(e.nameZh)))) return false;
        if (rawCat === "Sign-In" && e.category === "Version Event") return false;
        return true;
      });

      let resolvedBanner = overrideBanner;

      if (match) {
        usedIds.add(match.id);
        const isGenericTitle = /^(log in to |sign-in event|free |selectable )/i.test(raw.title || "");
        if (raw.subtitle && isGenericTitle && !explicitCategory) match.name = raw.subtitle;
        else if (raw.title) match.name = raw.title;
        if (raw.nameZh && !match.nameZh) match.nameZh = raw.nameZh;
        if (explicitCategory) match.category = explicitCategory;
        if (start) match.start = start;
        if (end !== undefined) match.end = end;
        if (overrideBanner) match.banner = overrideBanner;
        resolvedBanner = match.banner || overrideBanner;
        match.predicted = false;
        delete match.lagDays;
        Object.assign(match, payload);
      } else {
        added.push({
          id: `${docServer}:overview:${version}:${start || "perm"}:${slug(displayName)}:${seq}`,
          server: docServer,
          kind: "event",
          category: rawCat,
          name: displayName,
          nameZh: raw.nameZh || "",
          version,
          start: start || fallbackStart,
          end,
          ...(resolvedBanner ? { banner: resolvedBanner } : {}),
          predicted: false,
          ...payload,
        });
      }

      // Future CN patch overview -> also project predicted Global event (+LAG_DAYS)
      if (isCnOverview) {
        const cnStart = start || fallbackStart;
        const cnEnd = end || null;
        if (!cnStart) continue;
        const predStart = addDays(cnStart, LAG_DAYS);
        const predEnd = cnEnd ? addDays(cnEnd, LAG_DAYS) : null;

        const gMatch = patchGlobalEvents.find((e) => {
          if (usedPredIds.has(e.id)) return false;
          if (!keys.has(normName(e.name)) && !(e.nameZh && keys.has(normName(e.nameZh)))) return false;
          if (rawCat === "Sign-In" && e.category === "Version Event") return false;
          return true;
        });

        if (gMatch) {
          usedPredIds.add(gMatch.id);
          if (gMatch.predicted) {
            if (raw.title) gMatch.name = displayName;
            if (raw.nameZh && !gMatch.nameZh) gMatch.nameZh = raw.nameZh;
            if (explicitCategory) gMatch.category = explicitCategory;
            gMatch.start = predStart;
            gMatch.end = predEnd;
            gMatch.lagDays = LAG_DAYS;
            gMatch.cnStart = cnStart;
            gMatch.cnEnd = cnEnd;
            if (globalPredBanner || resolvedBanner) gMatch.banner = globalPredBanner || resolvedBanner;
            Object.assign(gMatch, payload);
          }
        } else {
          const predBanner = globalPredBanner || resolvedBanner;
          added.push({
            id: `global:pred:overview:${version}:${cnStart}:${slug(displayName)}:${seq}`,
            server: "global",
            kind: "event",
            category: rawCat,
            name: displayName,
            nameZh: raw.nameZh || "",
            version,
            start: predStart,
            end: predEnd,
            ...(predBanner ? { banner: predBanner } : {}),
            predicted: true,
            lagDays: LAG_DAYS,
            cnStart,
            cnEnd,
            ...payload,
          });
        }
      }
    }
    if (isComplete) for (const e of patchGlobalEvents) if (!usedIds.has(e.id)) dropped.add(e);
  }
  return [...allEvents.filter((e) => !dropped.has(e)), ...added];
}

function slug(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/** An event whose `group` names another event of its patch becomes a part of that event. */
function foldGroups(events) {
  const key = (e, name) => `${e.server}|${e.version}|${normName(name)}`;
  const parents = new Map(events.filter((e) => !e.group).map((e) => [key(e, e.name), e]));
  const out = [];
  for (const e of events) {
    const { group, ...ev } = e;
    const parent = group && parents.get(key(e, group));
    if (!parent) out.push({ ...ev, tag: ev.tag || eventTag(ev) });
  }
  const byId = new Map(out.map((e) => [e.id, e]));
  for (const e of events) {
    const parent = e.group && parents.get(key(e, e.group));
    if (!parent) continue;
    const target = byId.get(parent.id);
    target.subEvents = [
      ...(target.subEvents || []),
      {
        name: e.name,
        start: e.start,
        end: e.end,
        ...(e.banner && e.banner !== target.banner ? { banner: e.banner } : {}),
        ...(e.details ? { details: e.details } : {}),
        ...(e.vi?.details ? { details_vi: e.vi.details } : {}),
        ...(e.zh?.details ? { details_zh: e.zh.details } : {}),
        ...(e.rewards ? { rewards: e.rewards } : {}),
        ...(e.packs ? { packs: e.packs } : {}),
      },
    ];
  }
  return out;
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
    let end = row.end && row.start && row.end >= row.start ? row.end : null;
    // The wiki mistypes a few warm-ups' dates; a warm-up is the week before its patch.
    if (!end && row.start && row.category === "Warm Up") end = addDays(row.start, 7);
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

  const globalRows = (snap.global || []).map((r, i) => normalize(r, "global", i));
  const cnRows = (snap.cn || []).map((r, i) => normalize(r, "cn", i));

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

  const events = foldGroups(mergePatchOverviews([...globalRows, ...cnRows, ...predicted])).sort((a, b) => {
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
