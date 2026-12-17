/*
 * The Timeline's second style: Events (a bar per banner or event on a calendar), History
 * (a row per arcanist, a chip per run) and the pop-up. The first style, the cards, is in app.js.
 *
 * A date in the data means that day's reset: a run starts and ends at RESET_UTC_HOUR.
 */
const TIMELINE_RESET_UTC_HOUR = 10;
const TIMELINE_STYLE_STORAGE_KEY = "r1999_timeline_style_v2";
const TIMELINE_DAY_MS = 86400000;
const TIMELINE_EVENTS_PAST_DAYS = 365;
const TIMELINE_BAR_H = 38;
const TIMELINE_BAR_GAP = 7;
const TIMELINE_HISTORY_TYPES = new Set(["Debut", "Limited", "Rerun", "Collab"]);

let timelineStyle = "events";
let timelineHistoryStar = 6;
let timelineHistorySort = "recent";
let timelineHistoryZoom = 1;
let timelineClock = null;

try {
  const saved = localStorage.getItem(TIMELINE_STYLE_STORAGE_KEY);
  if (["events", "history"].includes(saved)) timelineStyle = saved;
} catch {}

const timelineLocale = () => (currentLang === "cn" ? "zh-CN" : currentLang === "vi" ? "vi-VN" : "en-US");

/* ---------------- Servers ---------------- */
/*
 * The data holds Global times: a date is that day's Global update (05:00 UTC-5), a time with a zone is that instant.
 * The other servers run the same schedule earlier (owner's call, 2026-12-17): CN / TW / HK 13 hours before Global,
 * JP / KR 14 hours before, i.e. 05:00 and 04:00 UTC+8 on the same date. None of them has DST, so each server is the
 * Global time moved by a fixed number of hours (`timelineServerShift`). Change `utc` / `hour` here and nothing else.
 * Per item (patch file -> data): `servers: ["global", "jp-kr"]` lists where it runs (absent = everywhere), and
 * `overrides: { "jp-kr": { "start": "2027-01-02", "end": "2027-02-12" } }` gives one server its own dates
 * (a date takes that server's update hour; a time with a zone is used as is).
 */
const TIMELINE_SERVERS = [
  { id: "global", key: "timeline.server.global", utc: -5, hour: 5 },
  { id: "cn-tw-hk", key: "timeline.server.cnTwHk", utc: 8, hour: 5 },
  { id: "jp-kr", key: "timeline.server.jpKr", utc: 8, hour: 4 },
];
const TIMELINE_SERVER_STORAGE_KEY = "r1999_timeline_server_v1";
const TIMELINE_SERVER_TIME_STORAGE_KEY = "r1999_timeline_server_time_v1";
let timelineServerId = "global";
let timelineServerTime = false;
try {
  const saved = localStorage.getItem(TIMELINE_SERVER_STORAGE_KEY);
  if (TIMELINE_SERVERS.some((s) => s.id === saved)) timelineServerId = saved;
  timelineServerTime = localStorage.getItem(TIMELINE_SERVER_TIME_STORAGE_KEY) === "true";
} catch {}

const timelineServer = () => TIMELINE_SERVERS.find((s) => s.id === timelineServerId) || TIMELINE_SERVERS[0];
/** How far a server's update is from Global's, in ms (CN / TW / HK: -13h, JP / KR: -14h). */
const timelineServerShift = (s = timelineServer()) => (s.hour - s.utc - TIMELINE_RESET_UTC_HOUR) * 3600000;
const timelineOnServer = (item) => !Array.isArray(item.servers) || !item.servers.length || item.servers.includes(timelineServerId);
const timelineUtcLabel = (utc) => `UTC${utc < 0 ? "−" : "+"}${Math.abs(utc)}`;
/** toLocale* options for the shown zone: the server's clock, or the visitor's own (none). */
const timelineTz = () => {
  const utc = timelineServer().utc;
  return timelineServerTime ? { timeZone: `Etc/GMT${utc > 0 ? "-" : "+"}${Math.abs(utc)}` } : {};
};
/** Year, month and day of an instant in the shown zone. */
function timelineDayParts(ms) {
  const d = new Date(timelineServerTime ? ms + timelineServer().utc * 3600000 : ms);
  const p = timelineServerTime ? [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()] : [d.getFullYear(), d.getMonth(), d.getDate()];
  return { y: p[0], m: p[1], d: p[2], key: p.join("-") };
}
/** "UTC+8" in server time, "Your time · UTC+7" otherwise. */
function timelineZoneLabel() {
  if (timelineServerTime) return timelineUtcLabel(timelineServer().utc);
  const off = -new Date().getTimezoneOffset();
  const hm = `${Math.floor(Math.abs(off) / 60)}${Math.abs(off) % 60 ? `:${String(Math.abs(off) % 60).padStart(2, "0")}` : ""}`;
  return `${t("timeline.yourTime")} · UTC${off < 0 ? "−" : "+"}${hm}`;
}

/** A Global date or time in ms: a date is that day's Global update. */
function timelineGlobalMs(v) {
  if (!v) return null;
  const s = String(v);
  if (s.length > 10) {
    const ms = Date.parse(s);
    if (Number.isFinite(ms)) return ms;
  }
  return calcDate(s.slice(0, 10)).getTime() + TIMELINE_RESET_UTC_HOUR * 3600000;
}
/** A data date or time on the chosen server. `own`: it is already that server's (an override), so a time with a zone is kept as is. */
function timelineResetMs(v, own = false) {
  const ms = timelineGlobalMs(v);
  if (ms === null) return null;
  return own && String(v).length > 10 ? ms : ms + timelineServerShift();
}

function timelineRun(item, now = Date.now()) {
  const o = item.overrides && item.overrides[timelineServerId];
  const at = (k) => (o && k in o ? timelineResetMs(o[k], true) : timelineResetMs(item[k]));
  const start = at("start");
  const end = at("end");
  const status = end !== null && now >= end ? "ended" : start !== null && now < start ? "upcoming" : "active";
  return { start, end, status };
}

/** 16d 7h, or 7h 20m on the last day. */
function timelineSpan(ms) {
  const mins = Math.max(0, Math.floor(ms / 60000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor(mins / 60) % 24;
  return d ? t("timeline.spanDH", { d, h }) : t("timeline.spanHM", { h, m: mins % 60 });
}

function timelineKind(item) {
  return item._itemKind === "event" || item.kind === "event" ? item.tag || "Event" : item.type || "";
}

function timelineKindLabel(item) {
  if (item._itemKind !== "event" && item.kind !== "event") return calcKindLabel(item.type);
  const key = `timeline.cat.${String(item.tag || "").replace(/[^A-Za-z]/g, "")}`;
  const label = t(key);
  return label === key ? item.tag || "" : label;
}

const timelineArt = (item) => (item.kind === "event" ? item.banner || "" : timelineBannerArtSrc(item));

/* ---------------- Recurring modes ---------------- */
/*
 * Limbo and Lucidscape (Artificial Somnambulism) are the one exception to "events come only from the Bluepoch preview"
 * (AGENTS.md §17, owner's call 2026-12-17): they repeat every month and are in no preview, so the Timeline makes their
 * runs here. A run starts on `day` at the server's update (a data date, so the server picker moves it like any event)
 * and lasts until the same day next month, when the mode resets. Each clear pays `drops` Clear Drops.
 * The Calculator counts the same 2 x 700 a month from `data/gacha_rules.json` (`income.limbo`): change both together.
 */
const TIMELINE_RECURRING = [
  { key: "limbo", name: "Artificial Somnambulism: Limbo", nameZh: "人工梦游：深眠域", day: 16, drops: 700, more: ["Oneiric Fluid", "Sharpodonty", "Dust"] },
  { key: "lucidscape", name: "Artificial Somnambulism: Lucidscape", nameZh: "人工梦游：醒梦域", day: 1, drops: 700, more: ["Oneiric Fluid", "Growth Materials"] },
];
const TIMELINE_RECURRING_PAST_MONTHS = 2;

/** The runs of the recurring modes, from two months back until the last event in the data (at least a month ahead). */
function timelineRecurringEvents(events, now = Date.now()) {
  const iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
  const today = new Date(now);
  const [y0, m0] = [today.getUTCFullYear(), today.getUTCMonth()];
  const lastData = (events || []).reduce((m, e) => (e && e.end && String(e.end).slice(0, 10) > m ? String(e.end).slice(0, 10) : m), "");
  const until = [lastData, iso(y0, m0 + 1, today.getUTCDate())].sort().pop();
  const out = [];
  for (const mode of TIMELINE_RECURRING) {
    for (let i = -TIMELINE_RECURRING_PAST_MONTHS; i < 36; i++) {
      const start = iso(y0, m0 + i, mode.day);
      if (start > until) break;
      out.push({
        id: `global:recurring:${mode.key}:${start}`,
        server: "global",
        kind: "event",
        category: "Recurring",
        tag: "Recurring",
        recurring: mode,
        name: mode.name,
        nameZh: mode.nameZh,
        start,
        end: iso(y0, m0 + i + 1, mode.day),
        rewards: [{ item: "Clear Drop", count: mode.drops }, ...mode.more.map((item) => ({ item, count: null }))],
      });
    }
  }
  return out;
}

/** "Recurring (Monthly · 16th)" under the times of a recurring run's pop-up. */
function timelineRecurringLabel(mode) {
  const d = mode.day;
  const nth = `${d}${d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th"}`;
  return t("timeline.recurring.monthly", { day: d, nth });
}

/** A recurring run with the pop-up's text filled in for the shown language and server: duration (ends a minute before the reset), eligibility, description. */
function timelineRecurringDetail(ev) {
  const { start, end } = timelineRun(ev);
  const utc = timelineServer().utc;
  const at = (ms) => new Date(ms + utc * 3600000).toISOString().slice(0, 16).replace("T", " ");
  return {
    ...ev,
    durationText: `${at(start)} ▸ ${at(end - 60000)} (${timelineUtcLabel(utc).replace("−", "-")})`,
    eligibility: t("timeline.recurring.eligibility"),
    details: t(`timeline.recurring.${ev.recurring.key}`),
    vi: null,
    zh: null,
  };
}

/* ---------------- Events ---------------- */

/* ---------------- Done events ---------------- */

// Keyed by name, kind and patch: an event id holds its place in the list, which moves with a sync.
const TIMELINE_DONE_STORAGE_KEY = "r1999_timeline_done_v1";
const TIMELINE_SHOW_DONE_STORAGE_KEY = "r1999_timeline_show_done_v1";
const TIMELINE_EVENTS_FIRST_STORAGE_KEY = "r1999_timeline_events_first_v1";
let timelineDone = new Set();
let timelineShowDone = false;
let timelineHideOldPatches = true;
let timelineEventsFirst = false;
try {
  const saved = JSON.parse(localStorage.getItem(TIMELINE_DONE_STORAGE_KEY) || "[]");
  if (Array.isArray(saved)) timelineDone = new Set(saved);
  timelineShowDone = localStorage.getItem(TIMELINE_SHOW_DONE_STORAGE_KEY) === "true";
  timelineEventsFirst = localStorage.getItem(TIMELINE_EVENTS_FIRST_STORAGE_KEY) === "true";
} catch {}

function timelineDoneKey(item) {
  if (item.category) return [item.name || item.nameZh, item.category, item.version || item.start].join("|");
  return ["banner", item.name || item.nameZh, item.type || "", item.start || item.version || ""].join("|");
}

function timelineIsDone(item) {
  return timelineDone.size > 0 && timelineDone.has(timelineDoneKey(item));
}

/** An event that has not started cannot be done yet. */
function timelineCanBeDone(ev) {
  return timelineRun(ev, Date.now()).status !== "upcoming";
}

function timelineSetDone(id, done) {
  const ev =
    timelineEventsData.find((row) => row.id === id) ||
    (typeof calcHistory !== "undefined" && calcHistory && Array.isArray(calcHistory.banners)
      ? calcHistory.banners.find((row) => row.id === id)
      : null);
  if (!ev) return;
  if (done) timelineDone.add(timelineDoneKey(ev));
  else timelineDone.delete(timelineDoneKey(ev));
  try { localStorage.setItem(TIMELINE_DONE_STORAGE_KEY, JSON.stringify([...timelineDone])); } catch {}
  if (activeBoard === "home") renderHomeBoard();
  else renderTimelineInPlace();
}

/** A tick on a bar or a card: the box pops, then the bar either dims or, when done
 *  events are hidden, shrinks away before the board re-renders. */
function timelineToggleDoneAnimated(tick) {
  const id = tick.dataset.doneId;
  const done = !tick.classList.contains("is-on");
  const item = tick.closest(".tl-bar, .timeline-card");
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const after = () => {
    timelineSetDone(id, done);
    if (reduce) return;
    const fresh = document.querySelector(`.tl-done[data-done-id="${CSS.escape(id)}"]`);
    if (!fresh) return;
    fresh.classList.add("tl-done-pop");
    fresh.addEventListener("animationend", () => fresh.classList.remove("tl-done-pop"), { once: true });
    const row = fresh.closest(".tl-bar, .timeline-card");
    if (row) row.animate([{ opacity: done ? 1 : 0.45 }, { opacity: done ? 0.45 : 1 }], { duration: 320, easing: "cubic-bezier(0.25, 0.8, 0.25, 1)" });
  };
  if (reduce || !item || !done || timelineShowDone) { after(); return; }
  // Hidden once done: show the tick, then let the bar fade and fold before it goes.
  tick.classList.add("is-on", "tl-done-pop");
  item.style.pointerEvents = "none";
  item.dataset.noGhost = "1"; // it already fades itself out
  const anim = item.animate([
    { opacity: 1, transform: "none", filter: "none" },
    { opacity: 0.6, transform: "none", offset: 0.35 },
    { opacity: 0, transform: "scale(0.96)", filter: "grayscale(1)" },
  ], { duration: 380, easing: "cubic-bezier(0.4, 0, 0.2, 1)", fill: "forwards" });
  let ran = false;
  const finish = () => { if (ran) return; ran = true; timelineSetDone(id, done); };
  anim.finished.then(finish, finish);
  setTimeout(finish, 520);
}

/** The box on a card or a bar. */
function timelineDoneTickHtml(ev) {
  if (!timelineCanBeDone(ev)) return "";
  const done = timelineIsDone(ev);
  return `<span class="tl-done${done ? " is-on" : ""}" role="checkbox" aria-checked="${done}" data-done-id="${escapeHtml(ev.id)}" title="${escapeHtml(t("timeline.done"))}" aria-label="${escapeHtml(t("timeline.done"))}"></span>`;
}

/** The box in the pop-up. */
function timelineDoneCheckHtml(ev) {
  if (!timelineCanBeDone(ev)) return "";
  return `<label class="check-container tl-done-check"><input type="checkbox" data-done-id="${escapeHtml(ev.id)}"${timelineIsDone(ev) ? " checked" : ""} /><span class="check-box"></span><span class="check-text">${escapeHtml(t("timeline.done"))}</span></label>`;
}

function setupTimelineDone() {
  document.getElementById("timeline-content")?.addEventListener("click", (e) => {
    const tick = e.target.closest(".tl-done[data-done-id]");
    if (!tick) return;
    e.stopPropagation();
    e.preventDefault();
    timelineToggleDoneAnimated(tick);
  }, true);
  document.getElementById("timeline-detail-body")?.addEventListener("change", (e) => {
    if (e.target.matches("input[data-done-id]")) timelineSetDone(e.target.dataset.doneId, e.target.checked);
  });
  const show = document.getElementById("timeline-show-done");
  if (show) {
    show.checked = timelineShowDone;
    show.addEventListener("change", () => {
      timelineShowDone = show.checked;
      try { localStorage.setItem(TIMELINE_SHOW_DONE_STORAGE_KEY, String(timelineShowDone)); } catch {}
      renderTimelineInPlace();
    });
  }
  const eventsFirst = document.getElementById("timeline-events-first");
  if (eventsFirst) {
    eventsFirst.checked = timelineEventsFirst;
    eventsFirst.addEventListener("change", () => {
      timelineEventsFirst = eventsFirst.checked;
      try { localStorage.setItem(TIMELINE_EVENTS_FIRST_STORAGE_KEY, String(timelineEventsFirst)); } catch {}
      renderTimelineInPlace();
    });
  }
}

const timelineMeasure = document.createElement("canvas").getContext("2d");
function timelineTextWidth(text, font) {
  timelineMeasure.font = `${font} serif`;
  return timelineMeasure.measureText(text).width * 1.06;
}

// Locked, refined category palette (inspired by goyfield.moe): one cohesive hue per category
// with subtle lightness alternation between adjacent lanes so bars stay visually distinct.
const TIMELINE_CATEGORY_PALETTE = {
  Debut: [152, 54, 37],
  Limited: [354, 64, 41],
  Collab: [328, 56, 43],
  Event: [214, 62, 43],
  Rerun: [34, 64, 41],
  Yearning: [36, 54, 38],
  Ripples: [192, 56, 37],
  "Event Story": [6, 64, 41],
  Freebies: [150, 56, 35],
  "Character Story": [206, 62, 41],
  Anecdote: [326, 46, 43],
  "Warm Up": [82, 42, 32],
  "Mini-Game": [26, 68, 41],
  Content: [258, 46, 44],
  Bonus: [186, 56, 31],
  Shop: [220, 18, 33],
  "Event Rerun": [38, 54, 37],
};

async function timelineTint(root) {
  const els = [...root.querySelectorAll("[data-tint-id]")];
  const countsByKey = new Map();
  els
    .map((el) => ({ el, y: parseFloat(el.style.top) || 0, l: parseFloat(el.style.left) || 0 }))
    .sort((a, b) => a.y - b.y || a.l - b.l)
    .forEach(({ el }) => {
      const key = el.dataset.kind;
      const base = TIMELINE_CATEGORY_PALETTE[key];
      if (!base) return;
      const idx = countsByKey.get(key) || 0;
      countsByKey.set(key, idx + 1);
      const [h, s, l] = base;
      const shift = idx % 2 === 0 ? 0 : -4;
      el.style.setProperty("--tl-kind", `hsl(${h} ${s}% ${l + shift}%)`);
    });
}

function timelineArtHues(img) {
  const W = 48;
  const H = Math.max(1, Math.round((W * img.naturalHeight) / img.naturalWidth));
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  let px;
  try {
    ctx.drawImage(img, 0, 0, W, H);
    px = ctx.getImageData(0, 0, W, H).data;
  } catch { return null; }
  const bins = new Array(24).fill(0);
  let seen = 0;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 200) continue;
    const [r, g, b] = [px[i] / 255, px[i + 1] / 255, px[i + 2] / 255];
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    const l = max - d / 2;
    seen++;
    sum += l;
    if (d < 0.08 || l < 0.1 || l > 0.9) continue;
    const h = (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
    // Skin, paper and wood are everywhere, so a soft orange counts for less.
    bins[Math.floor(h / 15) % 24] += d * d * (h > 8 && h < 55 && d < 0.6 ? 0.2 : 1);
  }
  const smooth = bins.map((n, i) => n + 0.4 * (bins[(i + 1) % 24] + bins[(i + 23) % 24]));
  const top = Math.max(...smooth);
  if (!seen || top < seen * 0.001) return null;
  return { score: smooth.map((n) => Math.sqrt(n / top)), light: sum / seen };
}

/** A hue at the brightness of its art: dark art a deep colour, light art a bright one. */
function timelineHueColor(hue, light) {
  const S = 0.78;
  const lum = (l) => {
    const f = (n) => {
      const k = (n + hue / 30) % 12;
      const v = l - S * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(0) + 0.7152 * f(8) + 0.0722 * f(4);
  };
  // Gold and yellow turn brown and olive when dark.
  const aim = (hue > 35 && hue < 70 ? 0.16 : 0) + 0.13 + 0.1 * Math.min(1, Math.max(0, (light - 0.25) / 0.4));
  let l = 0.2;
  while (l < 0.6 && lum(l) < aim) l += 0.01;
  return `hsl(${hue} ${S * 100}% ${Math.round(l * 100)}%)`;
}

// A banner's art is a picture with the head standing out above it, on a clear background. Find where
// the picture starts, so the bar can hold the picture and let the head out over its top edge.
const timelineArtTops = new Map();
function timelineSeatArt(img) {
  if (!timelineArtTops.has(img.src)) {
    const W = 146;
    const H = Math.max(1, Math.round((W * img.naturalHeight) / img.naturalWidth));
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    let top = 0;
    try {
      ctx.drawImage(img, 0, 0, W, H);
      const px = ctx.getImageData(0, 0, W, H).data;
      const solid = (y) => {
        let n = 0;
        for (let i = 0; i < W; i++) if (px[(y * W + i) * 4 + 3] > 200) n++;
        return n >= W * 0.75;
      };
      while (top < H && !solid(top)) top++;
      if (top > H / 2) top = 0;
    } catch { top = 0; }
    timelineArtTops.set(img.src, top / H);
  }
  img.style.top = `${-timelineArtTops.get(img.src) * img.offsetHeight}px`;
}

// Shop rows are in the same order in every patch: garments, Roar Jukebox, New Packs.
function timelineShopRank(item) {
  const name = String(item.name || "");
  return /^new packs/i.test(name) ? 2 : /jukebox/i.test(name) ? 1 : 0;
}

function renderTimelineEvents(content, items) {
  const now = Date.now();
  const allRows = items
    .map((item) => ({ item, ...timelineRun(item, now) }))
    .filter((r) => r.start !== null && r.end !== null);
  const activeVersions = new Set(allRows.filter((r) => r.end > now && r.item.version).map((r) => String(r.item.version)));
  const rows = timelineHideOldPatches
    ? allRows.filter((r) => r.end > now || (r.item.version && activeVersions.has(String(r.item.version))))
    : allRows;
  if (!rows.length) return timelineEmpty(content);
  const origin = rows.reduce((m, r) => Math.min(m, r.start), now);

  const dayW = timelineOnPhone() ? 28 : 32;
  const last = Math.max(now, ...rows.map((r) => r.end)) + 7 * TIMELINE_DAY_MS;
  const days = Math.ceil((last - origin) / TIMELINE_DAY_MS);
  const x = (ms) => ((ms - origin) / TIMELINE_DAY_MS) * dayW;

  // Sort within each group by: start ASC -> priority DESC -> duration DESC -> name ASC.
  rows.sort(
    (a, b) =>
      a.start - b.start ||
      (Number(b.item.priority) || 50) - (Number(a.item.priority) || 50) ||
      (b.end - b.start) - (a.end - a.start) ||
      String(a.item.name || "").localeCompare(String(b.item.name || ""))
  );
  const place = (list, base) => {
    const lanes = [];
    for (const r of list) {
      let lane = lanes.findIndex((free) => free <= r.start);
      if (lane < 0) lane = lanes.push(0) - 1;
      lanes[lane] = r.end;
      r.lane = base + lane;
    }
    return base + lanes.length;
  };
  // Lanes are made by what is on or coming. An ended run goes left of them where it fits; ended banners
  // with no room stay in the banner section, and ended events with no room go to the bottom of the board.
  const bannerSpare = [];
  const eventSpare = [];
  const endedInto = (starts, r, base) => {
    const lane = starts.findIndex((s) => s >= r.end);
    if (lane < 0) return false;
    starts[lane] = r.start;
    r.lane = base + lane;
    return true;
  };
  const byEnd = rows.filter((r) => r.end <= now).sort((a, b) => b.end - a.end || a.start - b.start);
  const EVENT_GROUP_ORDER = {
    "Event Story": 5,
    Freebies: 6,
    "Character Story": 7,
    Anecdote: 7,
    "Warm Up": 7,
    "Mini-Game": 8,
    Content: 9,
    Bonus: 10,
    "Event Rerun": 11,
  };
  const groupOf = (r) =>
    r.item.kind === "event"
      ? r.item.tag === "Shop"
        ? 12 + timelineShopRank(r.item)
        : r.item.tag === "Recurring"
          ? 15
          : (EVENT_GROUP_ORDER[r.item.tag] ?? 11)
      : ["Debut", "Limited", "Collab"].includes(r.item.type)
        ? 0
        : ["Event", "Yearning"].includes(r.item.type)
          ? 3
          : r.item.type === "Ripples"
            ? 2
            : 1;
  const bannerLaneStarts = [];
  const fill = (group, base, spareOut) => {
    const is = (r) => groupOf(r) === group;
    const near = rows.filter((r) => r.end > now && is(r));
    const top = place(near, base);
    const starts = new Array(top - base).fill(Infinity);
    for (const r of near) starts[r.lane - base] = Math.min(starts[r.lane - base], r.start);
    for (const r of byEnd.filter(is)) {
      if (endedInto(starts, r, base)) continue;
      spareOut.push(r);
    }
    if (group <= 2) bannerLaneStarts.push(...starts);
    return top;
  };
  let base = 0;
  const placeEvents = () => {
    for (let g = 5; g <= 15; g++) base = fill(g, base, eventSpare);
  };
  const placeBanners = () => {
    const bannerBase = base;
    for (let g = 0; g <= 2; g++) base = fill(g, base, bannerSpare);
    // Under Ripples: Event and Yearning banners, with the ended ones no row above has room for.
    // Placed from the last to end back to the first, so they take as few rows as they can.
    const isSide = (r) => groupOf(r) === 3;
    const sideStarts = [];
    for (const r of [...bannerSpare, ...rows.filter(isSide)].sort((a, b) => b.end - a.end || a.start - b.start)) {
      if (!isSide(r) && endedInto(bannerLaneStarts, r, bannerBase)) continue;
      if (endedInto(sideStarts, r, base)) continue;
      sideStarts.push(Infinity);
      endedInto(sideStarts, r, base);
    }
    base += sideStarts.length;
  };
  if (timelineEventsFirst) {
    placeEvents();
    placeBanners();
  } else {
    placeBanners();
    placeEvents();
  }

  const spareStarts = [];
  for (const r of eventSpare.sort((a, b) => b.end - a.end)) {
    if (endedInto(spareStarts, r, base)) continue;
    spareStarts.push(Infinity);
    endedInto(spareStarts, r, base);
  }
  const laneCount = base + spareStarts.length;

  const months = [];
  const dayCells = [];
  // Days are counted from the first start, in the shown zone (the visitor's, or the server's in server time).
  const today = timelineDayParts(now).key;
  for (let i = 0; i < days; i++) {
    const ms = origin + i * TIMELINE_DAY_MS;
    const d = timelineDayParts(ms);
    if (i === 0 || d.d === 1) months.push({ i, name: new Date(ms).toLocaleDateString(timelineLocale(), { ...timelineTz(), ...(d.m === 0 || i === 0 ? { month: "long", year: "numeric" } : { month: "long" }) }), n: 0 });
    months[months.length - 1].n++;
    dayCells.push(`<span class="tl-day${d.key === today ? " is-today" : ""}" style="left:${i * dayW}px;width:${dayW}px">${d.d}</span>`);
  }
  const fmt = (ms) => new Date(ms).toLocaleDateString(timelineLocale(), { ...timelineTz(), day: "numeric", month: "short" });

  const bars = rows.map(({ item, start, end, status, lane }) => {
    const title = timelineBannerTitle(item);
    const art = timelineArt(item);
    const left = status === "ended" ? "" : timelineSpan((status === "active" ? end : start) - now);
    const attr = item.kind === "event" ? "data-event-id" : "data-banner-id";
    const w = Math.max(x(end) - x(start) - 2, 24);
    // Events keep the Goyfield flush-right strip with color fade; character banners show
    // the full uncropped banner art in 3D pop-out style cleanly to the left of the timer.
    const isEvent = item.kind === "event";
    // Bluepoch's event strip is 1202x210: at this width the bar shows its full height.
    const artW = Math.min(Math.round(w), Math.round((TIMELINE_BAR_H * 1202) / 210));
    const artHtml = art && w >= 120
      ? isEvent
        ? `<span class="tl-bar-art is-strip" style="width:${artW}px"><img src="${escapeHtml(art)}" alt="" loading="lazy" draggable="false" onerror="this.parentElement.remove()" /><span class="tl-bar-art-fade" aria-hidden="true"></span></span>`
        : `<span class="tl-bar-art is-banner-3d"><img src="${escapeHtml(art)}" alt="" loading="lazy" draggable="false" onerror="this.parentElement.remove()" /></span>`
      : "";
    return `<button type="button" class="tl-bar is-${status}${timelineIsDone(item) ? " is-done" : ""}${w < 150 ? " is-short" : ""}" ${attr}="${escapeHtml(item.id)}" data-kind="${escapeHtml(timelineKind(item))}" data-tint-id="${escapeHtml(item.id)}"${art ? ` data-tint="${escapeHtml(art)}"` : ""} aria-label="${escapeHtml(title)}"
      style="left:${x(start)}px;width:${w}px;top:${lane * (TIMELINE_BAR_H + TIMELINE_BAR_GAP)}px;height:${TIMELINE_BAR_H}px">
      ${artHtml}
      <span class="tl-bar-label">
        ${timelineDoneTickHtml(item)}
        <span class="tl-bar-kind">${escapeHtml(timelineKindLabel(item))}</span>
        <span class="tl-bar-sep" aria-hidden="true"></span>
        <span class="tl-bar-text"><b>${escapeHtml(title)}</b><small>${escapeHtml(`${fmt(start)} – ${fmt(end)}`)}${(item.subEvents || []).length ? ` · ${escapeHtml(t("timeline.parts", { n: item.subEvents.length }))}` : ""}${item.predicted ? ` · ${escapeHtml(t("timeline.predicted"))}` : ""}</small></span>
      </span>
      ${left ? `<span class="tl-bar-left">${escapeHtml(left)}</span>` : ""}
    </button>`;
  }).join("");

  const width = days * dayW;
  content.innerHTML = `
    <div class="tl-scroll" id="tl-scroll" data-origin="${origin}" data-day-w="${dayW}">
      <div class="tl-canvas" style="width:${width}px">
        <div class="tl-head">
          <div class="tl-months">${months.map((m) => `<div class="tl-month" style="left:${m.i * dayW}px;width:${m.n * dayW}px"><span>${escapeHtml(m.name)}</span></div>`).join("")}
            <span class="tl-now-pill" id="tl-now-pill" style="left:${x(now)}px"></span></div>
          <div class="tl-days">${dayCells.join("")}</div>
        </div>
        <div class="tl-lanes" style="height:${laneCount * (TIMELINE_BAR_H + TIMELINE_BAR_GAP)}px;background-size:${dayW}px 100%">
          ${bars}
          <span class="tl-now-line" id="tl-now-line" style="left:${x(now)}px"></span>
        </div>
      </div>
    </div>`;
  timelineTint(content);
  timelineTickClock();
  if (!timelineClock) timelineClock = setInterval(timelineTickClock, 1000);
}

/* ---------------- The Timeline card on Home ---------------- */

const HOME_TIMELINE_SOON_DAYS = 7;
const HOME_TIMELINE_SOON_MAX = 3;

/*
 * Home stays live: every 30s the countdowns on Home are redrawn, and when a banner or event starts, ends or comes
 * within a week (by the real update time of the server picked on the Timeline) the whole Home board is drawn again.
 */
let homeLiveKey = "";
let homeLiveTimer = null;

/** What Home shows depends on these: the status of each run near now, on the picked server. */
function homeLiveStateKey(now = Date.now()) {
  const near = 9 * TIMELINE_DAY_MS;
  const list = [...((calcHistory && calcHistory.banners) || []), ...timelineEventsData];
  const out = [timelineServerId];
  for (const item of list) {
    if (item.server !== "global" || !timelineOnServer(item)) continue;
    const r = timelineRun(item, now);
    if (r.start === null || (Math.abs(r.start - now) > near && (r.end === null || Math.abs(r.end - now) > near))) continue;
    out.push(`${item.id}:${r.status}${r.status === "upcoming" && r.start - now < HOME_TIMELINE_SOON_DAYS * TIMELINE_DAY_MS ? ":soon" : ""}`);
  }
  return out.join("|");
}

function homeLiveTick() {
  if (typeof activeBoard === "undefined" || activeBoard !== "home" || document.hidden) return;
  const host = document.getElementById("home-content");
  if (!host) return;
  const now = Date.now();
  if (homeLiveStateKey(now) !== homeLiveKey) return renderHomeBoard();
  const slide = host.querySelector(".home-banner-carousel[data-banner-id]");
  const tag = slide && slide.querySelector(".home-time-tag");
  const banner = slide && ((calcHistory && calcHistory.banners) || []).find((b) => b.id === slide.dataset.bannerId);
  if (tag && banner && typeof homeBannerTimeHtml === "function") tag.outerHTML = homeBannerTimeHtml(banner);
  host.querySelectorAll(".home-tl [data-event-id]").forEach((row) => {
    const ev = timelineEventsData.find((e) => e.id === row.dataset.eventId);
    const left = row.querySelector(".home-tl-left, .tl-bar-left");
    if (!ev || !left) return;
    const r = timelineRun(ev, now);
    left.textContent = timelineSpan((r.status === "active" ? r.end : r.start) - now);
  });
}

/** Events only, without Shop and the recurring modes: what runs now, the Event Story first as a picture, then what starts this week. Every row opens its pop-up. */
function homeTimelineHtml() {
  const now = Date.now();
  homeLiveKey = homeLiveStateKey(now);
  if (!homeLiveTimer) homeLiveTimer = setInterval(homeLiveTick, 30000);
  const rows = timelineEventsData
    .filter((e) => e.server === "global" && e.tag !== "Shop" && e.tag !== "Recurring" && timelineOnServer(e) && (timelineShowDone || !timelineIsDone(e)))
    .map((e) => ({ ...e, _itemKind: "event" }))
    .map((item) => ({ item, ...timelineRun(item, now) }))
    .filter((r) => r.start !== null && r.end !== null && r.status !== "ended");
  const order = (a, b) => timelineSortBanners(a.item, b.item);
  const events = rows.filter((r) => r.status === "active").sort(order);
  const soon = rows
    .filter((r) => r.status === "upcoming" && r.start - now < HOME_TIMELINE_SOON_DAYS * TIMELINE_DAY_MS)
    .sort((a, b) => a.start - b.start || order(a, b))
    .slice(0, HOME_TIMELINE_SOON_MAX);
  if (!events.length && !soon.length) return `<div class="guide-empty"><span>${escapeHtml(t("timeline.empty"))}</span></div>`;

  const attrs = ({ item }) => `data-event-id="${escapeHtml(item.id)}" data-kind="${escapeHtml(timelineKind(item))}"`;
  const left = (r) => timelineSpan((r.status === "active" ? r.end : r.start) - now);
  const kind = (item) => escapeHtml(timelineKindLabel(item));
  const parts = (item) => ((item.subEvents || []).length ? ` · ${escapeHtml(t("timeline.parts", { n: item.subEvents.length }))}` : "");

  const heroAt = events.findIndex((r) => r.item.tag === "Event Story" && r.item.banner);
  const hero = heroAt < 0 ? null : events.splice(heroAt, 1)[0];
  const heroHtml = !hero ? "" : `
    <button type="button" class="home-tl-hero" ${attrs(hero)}>
      <img class="home-tl-hero-bg" src="${escapeHtml(hero.item.banner)}" alt="" aria-hidden="true" />
      <span class="home-tl-hero-tags"><span class="home-tl-kind">${kind(hero.item)}</span><span class="home-tl-left">${escapeHtml(left(hero))}</span></span>
      <span class="home-tl-hero-title">${escapeHtml(timelineBannerTitle(hero.item))}</span>
      <img class="home-tl-hero-art" src="${escapeHtml(hero.item.banner)}" alt="" />
    </button>`;

  const bar = (r) => {
    const art = timelineArt(r.item);
    return `
      <button type="button" class="tl-bar home-tl-bar is-${r.status}" ${attrs(r)}>
        ${art ? `<span class="tl-bar-art is-strip"><img src="${escapeHtml(art)}" alt="" loading="lazy" onerror="this.parentElement.remove()" /></span>` : ""}
        <span class="tl-bar-label"><span class="tl-bar-text"><b>${escapeHtml(timelineBannerTitle(r.item))}</b><small>${kind(r.item)}${parts(r.item)}</small></span></span>
        <span class="tl-bar-left">${escapeHtml(left(r))}</span>
      </button>`;
  };
  const group = (label, list) => (list.length ? `<h3 class="home-tl-head">${escapeHtml(label)}</h3><div class="home-tl-rows">${list.map(bar).join("")}</div>` : "");
  return `
    <div class="home-tl">
      ${heroHtml}
      ${events.length ? `<div class="home-tl-rows">${events.map(bar).join("")}</div>` : ""}
      ${group(t("timeline.upcoming"), soon)}
    </div>`;
}

function timelineTickClock() {
  const pill = document.getElementById("tl-now-pill");
  if (!pill) {
    clearInterval(timelineClock);
    timelineClock = null;
    return;
  }
  const d = new Date();
  const tz = timelineTz();
  pill.textContent = `${d.toLocaleDateString(timelineLocale(), { ...tz, weekday: "short", day: "2-digit" })} ${d.toLocaleTimeString("en-GB", tz)}${timelineServerTime ? ` ${timelineUtcLabel(timelineServer().utc)}` : ""}`;
}

/* ---------------- History ---------------- */

function timelineHistoryRows(items, now) {
  const byName = new Map();
  for (const b of items) {
    if (b.kind === "event" || !TIMELINE_HISTORY_TYPES.has(b.type) || !b.start || !b.end) continue;
    for (const c of (timelineHistoryStar === 6 ? b.targets : b.fiveStar) || []) {
      if (!byName.has(c.name)) byName.set(c.name, { char: c, runs: [] });
      byName.get(c.name).runs.push({ banner: b, ...timelineRun(b, now) });
    }
  }
  const rows = [...byName.values()];
  for (const r of rows) {
    r.runs.sort((a, b) => a.start - b.start);
    r.past = r.runs.filter((run) => run.status !== "upcoming");
    r.next = r.runs.find((run) => run.status === "upcoming");
    r.last = r.past[r.past.length - 1];
    r.active = Boolean(r.last && r.last.status === "active");
  }
  const lastEnd = (r) => (r.active ? Infinity : r.last ? r.last.end : Number.MAX_SAFE_INTEGER);
  const by = {
    wait: (a, b) => lastEnd(a) - lastEnd(b),
    recent: (a, b) => lastEnd(b) - lastEnd(a),
    name: (a, b) => timelineCharDisplay(a.char).localeCompare(timelineCharDisplay(b.char)),
  };
  return rows.sort((a, b) => by[timelineHistorySort](a, b) || a.runs[0].start - b.runs[0].start);
}

function renderTimelineHistory(content, items) {
  const now = Date.now();
  const rows = timelineHistoryRows(items, now);
  const tools = `
    <div class="tl-history-tools">
      <div class="filter-btn-group" id="tl-star-group">${[6, 5].map((n) => `<button type="button" class="filter-btn${timelineHistoryStar === n ? " active" : ""}" data-tl-star="${n}">${n}✦</button>`).join("")}</div>
      <select class="planner-shop-select tl-history-sort" id="tl-history-sort">${["recent", "wait", "name"].map((k) => `<option value="${k}"${timelineHistorySort === k ? " selected" : ""}>${escapeHtml(t(`timeline.sort.${k}`))}</option>`).join("")}</select>
      <div class="filter-btn-group tl-zoom"><button type="button" class="filter-btn" data-tl-zoom="-1" aria-label="−">−</button><button type="button" class="filter-btn" data-tl-zoom="1" aria-label="+">+</button></div>
    </div>`;
  if (!rows.length) {
    content.innerHTML = `${tools}<div class="guide-empty"><span>${escapeHtml(t("timeline.empty"))}</span></div>`;
    buildFilterDropdown({ group: "tl-star-group", title: "field.rarity", phone: true });
    return;
  }

  const banners = ((calcHistory && calcHistory.banners) || []).filter((b) => b.server === "global" && timelineOnServer(b) && b.start && b.version && timelineResetMs(b.start) <= now);
  const versions = new Map();
  for (const b of banners) {
    const v = String(b.version).replace(/^v/i, "");
    const s = timelineResetMs(b.start);
    if (!versions.has(v) || s < versions.get(v)) versions.set(v, s);
  }
  const marks = [...versions].sort((a, b) => a[1] - b[1]);
  const origin = Math.min(...rows.map((r) => r.runs[0].start), now) - 5 * TIMELINE_DAY_MS;
  const pxDay = (timelineOnPhone() ? 2 : 2.4) * timelineHistoryZoom;
  const x = (ms) => ((ms - origin) / TIMELINE_DAY_MS) * pxDay;
  const nowX = x(now) + 30;
  const versionsSince = (run) => marks.filter(([, s]) => s > run.start).length;
  const vOf = (run) => String(run.banner.version || "").replace(/^v/i, "");

  const rowHtml = rows.map((r, n) => {
    const name = timelineCharDisplay(r.char);
    const src = timelineCharIcon(r.char);
    const face = src ? `<img src="${escapeHtml(src)}" alt="" loading="lazy" draggable="false" />` : "";
    // The run that is on now is the last chip itself.
    const spots = r.active ? r.past.slice(0, -1) : r.past;
    const chips = spots.map((run) => `<button type="button" class="tl-chip" data-banner-id="${escapeHtml(run.banner.id)}" title="${escapeHtml(`${name} · ${timelineBannerTitle(run.banner)}`)}" style="left:${x(run.start)}px">${face}<span>${escapeHtml(vOf(run))}</span></button>`).join("");
    const gaps = r.past.slice(1).map((run, i) => {
      const prev = r.past[i];
      const d = Math.round((run.start - prev.end) / TIMELINE_DAY_MS);
      const from = x(prev.start) + 62;
      const to = x(run.start);
      return d > 0 && to - from > 46 ? `<span class="tl-gap" style="left:${(from + to) / 2}px">${escapeHtml(t("timeline.dShort", { n: d }))}</span>` : "";
    }).join("");
    const endRun = r.active ? r.last : r.next && !r.last ? r.next : r.last;
    const endX = r.active ? Math.min(x(r.last.start), nowX) : nowX;
    const line1 = r.active
      ? `${escapeHtml(vOf(r.last))} • <em>${escapeHtml(t("timeline.active"))}</em>`
      : r.last ? `${escapeHtml(vOf(r.last))} • ${escapeHtml(t("timeline.versionsAgo", { n: versionsSince(r.last) }))}` : escapeHtml(vOf(r.next));
    const line2 = r.next && !r.active
      ? `<em>${escapeHtml(t("timeline.startsIn"))} ${escapeHtml(timelineSpan(r.next.start - now))}</em>`
      : r.active ? escapeHtml(t("timeline.endsIn", { t: timelineSpan(r.last.end - now) }))
      : escapeHtml(t("timeline.daysAgo", { n: Math.floor((now - r.last.end) / TIMELINE_DAY_MS) }));
    const barX = r.past.length ? x(r.past[0].start) + 18 : endX;
    return `<div class="tl-hrow" data-tint-id="char:${escapeHtml(r.char.name)}"${src ? ` data-tint="${escapeHtml(src)}"` : ""} data-row="${n}">
      ${r.past.length ? `<span class="tl-hbar" style="left:${barX}px;width:${Math.max(0, nowX + 10 - barX)}px"></span>` : ""}
      ${gaps}${chips}
      <button type="button" class="tl-chip is-end${r.active ? " is-active" : ""}" data-banner-id="${escapeHtml((r.next && !r.active ? r.next : endRun).banner.id)}" title="${escapeHtml(name)}" style="left:${endX}px${r.active ? `;min-width:${nowX - endX + 165}px` : ""}">${face}<span class="tl-chip-lines"><strong>${escapeHtml(name)}</strong><span>${line1}</span><span>${line2}</span></span></button>
    </div>`;
  }).join("");

  content.innerHTML = `${tools}
    <div class="tl-scroll is-history" id="tl-scroll">
      <div class="tl-canvas" style="width:${nowX + 230}px">
        <div class="tl-head tl-hhead">${marks.filter(([, s], i) => !i || x(s) - x(marks[i - 1][1]) > 26).map(([v, s]) => `<span class="tl-hver" style="left:${x(s)}px">${escapeHtml(v)}</span>`).join("")}</div>
        <div class="tl-hrows">${marks.map(([, s]) => `<span class="tl-hline" style="left:${x(s)}px"></span>`).join("")}${rowHtml}</div>
      </div>
    </div>`;
  buildFilterDropdown({ group: "tl-star-group", title: "field.rarity", phone: true });
  timelineTint(content);
}

/* ---------------- Shared ---------------- */

function timelineEmpty(content) {
  content.innerHTML = `<div class="guide-empty"><span>${escapeHtml(t("timeline.empty"))}</span></div>`;
}

/** Draws the second style; false leaves it to the cards. */
function renderTimelineStyle(content, items) {
  const wrapper = document.getElementById("timeline-wrapper");
  if (wrapper) wrapper.dataset.style = timelineStyle;
  const filterWrap = document.getElementById("timeline-filter-wrap");
  if (filterWrap) {
    filterWrap.style.display = timelineStyle === "history" ? "none" : "";
    if (timelineStyle === "history") filterWrap.classList.remove("open");
  }
  document.querySelectorAll("#timeline-style-group [data-style]").forEach((el) => el.classList.toggle("active", el.dataset.style === timelineStyle));
  if (timelineStyle === "cards") return false;
  const before = document.getElementById("tl-scroll");
  const keep = before && before.dataset.of === timelineStyle ? [before.scrollLeft, before.scrollTop] : null;
  const keepTime =
    before && before.dataset.of === "events" && timelineStyle === "events" && before.dataset.origin && before.dataset.dayW
      ? Number(before.dataset.origin) + (before.scrollLeft / Number(before.dataset.dayW)) * TIMELINE_DAY_MS
      : null;
  if (timelineStyle === "events") renderTimelineEvents(content, items);
  else renderTimelineHistory(content, items);
  const scroll = document.getElementById("tl-scroll");
  if (scroll) {
    scroll.dataset.of = timelineStyle;
    timelineDragScroll(scroll);
    if (keepTime !== null && scroll.dataset.origin && scroll.dataset.dayW) {
      const nextOrigin = Number(scroll.dataset.origin);
      const nextDayW = Number(scroll.dataset.dayW);
      if (keepTime >= nextOrigin) {
        scroll.scrollLeft = ((keepTime - nextOrigin) / TIMELINE_DAY_MS) * nextDayW;
      } else {
        timelineStyleToToday(false);
      }
      scroll.scrollTop = keep[1];
    } else if (keep) [scroll.scrollLeft, scroll.scrollTop] = keep;
    else timelineStyleToToday(false);
  }
  return true;
}

function timelineStyleToToday(smooth) {
  const scroll = document.getElementById("tl-scroll");
  if (!scroll) return;
  const line = document.getElementById("tl-now-line");
  const left = line ? line.offsetLeft - scroll.clientWidth * 0.3 : scroll.scrollWidth;
  scroll.scrollTo({ left: Math.max(0, left), behavior: smooth ? "smooth" : "auto" });
}

/** Drag with the mouse; a drag does not count as a press. */
function timelineDragScroll(el) {
  let from = null;
  el.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    from = { x: e.clientX, y: e.clientY, l: el.scrollLeft, t: el.scrollTop, moved: false };
  });
  el.addEventListener("pointermove", (e) => {
    if (!from) return;
    if (!(e.buttons & 1)) return void (from = null);
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    if (!from.moved && Math.hypot(dx, dy) < 6) return;
    if (!from.moved) el.setPointerCapture(e.pointerId);
    from.moved = true;
    el.classList.add("is-dragging");
    el.scrollLeft = from.l - dx;
    el.scrollTop = from.t - dy;
  });
  const stop = () => {
    if (from && from.moved) el.dataset.dragged = "1";
    setTimeout(() => delete el.dataset.dragged, 0);
    from = null;
    el.classList.remove("is-dragging");
  };
  el.addEventListener("pointerup", stop);
  el.addEventListener("pointercancel", stop);
  el.addEventListener("click", (e) => { if (el.dataset.dragged) { e.stopPropagation(); e.preventDefault(); } }, true);
  el.addEventListener("wheel", (e) => {
    if (e.ctrlKey || e.shiftKey || el.scrollHeight > el.clientHeight + 1 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    el.scrollLeft += e.deltaY;
  }, { passive: false });
}

/** The server picker in the toolbar and Filters > Server time. */
function setupTimelineServer() {
  const pick = document.getElementById("timeline-server");
  if (pick) {
    pick.value = timelineServerId;
    pick.addEventListener("change", () => {
      timelineServerId = TIMELINE_SERVERS.some((s) => s.id === pick.value) ? pick.value : "global";
      try { localStorage.setItem(TIMELINE_SERVER_STORAGE_KEY, timelineServerId); } catch {}
      timelineSyncZoneHint();
      renderTimelineInPlace();
    });
    if (typeof buildSelectDropdown === "function") buildSelectDropdown(pick, "timeline.server.title");
  }
  const tz = document.getElementById("timeline-server-time");
  if (tz) {
    tz.checked = timelineServerTime;
    tz.addEventListener("change", () => {
      timelineServerTime = tz.checked;
      try { localStorage.setItem(TIMELINE_SERVER_TIME_STORAGE_KEY, String(timelineServerTime)); } catch {}
      renderTimelineInPlace();
    });
  }
  timelineSyncZoneHint();
}

/** Filters > Server time names the server's zone ("UTC+8"). */
function timelineSyncZoneHint() {
  const hint = document.getElementById("timeline-server-time-zone");
  if (hint) hint.textContent = timelineUtcLabel(timelineServer().utc);
}

function setupTimelineStyle() {
  setupTimelineDone();
  setupTimelineServer();
  document.getElementById("timeline-style-group")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-style]");
    if (!btn || btn.dataset.style === "cards" || btn.classList.contains("active")) return;
    timelineStyle = btn.dataset.style;
    try {
      localStorage.setItem(TIMELINE_STYLE_STORAGE_KEY, timelineStyle);
    } catch {}
    if (typeof syncBoardUrl === "function") syncBoardUrl("timeline", { replace: false });
    renderTimeline();
    if (timelineStyle === "cards") requestAnimationFrame(() => scrollTimelineToToday(false));
  });
  const content = document.getElementById("timeline-content");
  if (!content) return;
  content.addEventListener("click", (e) => {
    const bar = e.target.closest(".tl-bar, .tl-chip");
    if (bar) return bar.dataset.eventId ? openTimelineEventDetail(bar.dataset.eventId) : openTimelineDetail(bar.dataset.bannerId);
    const star = e.target.closest("[data-tl-star]");
    const zoom = e.target.closest("[data-tl-zoom]");
    if (star) timelineHistoryStar = Number(star.dataset.tlStar);
    else if (zoom) timelineHistoryZoom = Math.min(4, Math.max(0.5, timelineHistoryZoom * (zoom.dataset.tlZoom === "1" ? 1.4 : 1 / 1.4)));
    else return;
    delete document.getElementById("tl-scroll")?.dataset.of;
    renderTimeline();
  });
  content.addEventListener("change", (e) => {
    if (e.target.id !== "tl-history-sort") return;
    timelineHistorySort = e.target.value;
    renderTimeline();
  });
  setupTimelineHoverTooltip(content);
}

/* ---------------- Smart Hover Tooltip (Rewards only) ---------------- */

function timelineTooltipHtml(bar) {
  if (!bar.dataset.eventId) return "";
  const item = timelineEventsData.find((r) => r.id === bar.dataset.eventId);
  if (!item) return "";

  const visuals = typeof timelineExtractEventVisuals === "function" ? timelineExtractEventVisuals(item) : { items: [], psychubes: [], skins: [] };
  const iconPills = [];
  for (const v of visuals.items || []) {
    if (v.item?.icon) {
      iconPills.push(`<span class="tl-tip-ico" title="${escapeHtml(v.item.name || "")}"><img src="${escapeHtml(v.item.icon)}" alt="" />${v.qty ? `<b>${escapeHtml(formatMaterialQuantity(v.qty))}</b>` : ""}</span>`);
    }
  }
  for (const p of visuals.psychubes || []) {
    const chubeSrc = p.chube?.id ? `images/equip_defaulticon/${p.chube.id}.png` : p.chube?.icon;
    if (chubeSrc) {
      iconPills.push(`<span class="tl-tip-ico is-chube" title="${escapeHtml(p.chube.name || "")}"><img src="${escapeHtml(chubeSrc)}" alt="" />${p.qty ? `<b>${escapeHtml(formatMaterialQuantity(p.qty))}</b>` : ""}</span>`);
    }
  }
  for (const s of visuals.skins || []) {
    if (s.iconUrl) {
      iconPills.push(`<span class="tl-tip-ico is-skin" title="${escapeHtml(`${s.character} — ${s.name}`)}"><img src="${escapeHtml(s.iconUrl)}" alt="" /></span>`);
    }
  }

  const rawRewards = Array.isArray(item.rewards)
    ? item.rewards.map((r) => (typeof timelineRewardText === "function" ? timelineRewardText(r) : String(r))).filter(Boolean)
    : item.mainRewards ? [item.mainRewards] : [];
  if (!iconPills.length && !rawRewards.length) return "";

  const shownRewards = rawRewards.slice(0, 5);
  const moreRewards = rawRewards.length - shownRewards.length;
  return `
    ${iconPills.length ? `<div class="tl-tip-icons">${iconPills.slice(0, 8).join("")}</div>` : ""}
    ${shownRewards.length ? `
      <ul class="tl-tip-rewards">
        ${shownRewards.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}
        ${moreRewards > 0 ? `<li class="is-more">+${moreRewards} more…</li>` : ""}
      </ul>` : ""}`;
}

function setupTimelineHoverTooltip(content) {
  let tip = document.getElementById("tl-hover-tooltip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "tl-hover-tooltip";
    tip.className = "tl-tooltip";
    tip.setAttribute("role", "tooltip");
    document.body.appendChild(tip);
  }
  let timer = null;
  let activeBar = null;
  let lastX = 0;

  const hide = () => {
    clearTimeout(timer);
    timer = null;
    activeBar = null;
    tip.classList.remove("is-open");
  };

  const position = (bar, clientX) => {
    const rect = bar.getBoundingClientRect();
    const pad = 12;
    const tipW = tip.offsetWidth || 300;
    const tipH = tip.offsetHeight || 120;
    let left = Math.min(Math.max(pad, clientX - tipW / 2), window.innerWidth - tipW - pad);
    let top = rect.top - tipH - 10;
    if (top < pad) top = rect.bottom + 10;
    if (top + tipH > window.innerHeight - pad) top = Math.max(pad, window.innerHeight - tipH - pad);
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  };

  const show = (bar, clientX) => {
    if (!bar || !document.body.contains(bar)) return;
    const html = timelineTooltipHtml(bar);
    if (!html) return;
    tip.innerHTML = html;
    tip.classList.add("is-open");
    position(bar, clientX);
  };

  content.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse") return;
    const bar = e.target.closest(".tl-bar");
    if (!bar || bar === activeBar) return;
    hide();
    activeBar = bar;
    lastX = e.clientX;
    timer = setTimeout(() => show(bar, lastX), 180);
  });

  content.addEventListener("pointermove", (e) => {
    if (!activeBar || e.pointerType !== "mouse") return;
    lastX = e.clientX;
    if (tip.classList.contains("is-open")) position(activeBar, lastX);
  });

  content.addEventListener("pointerout", (e) => {
    if (!activeBar) return;
    const next = e.relatedTarget?.closest?.(".tl-bar");
    if (next !== activeBar) hide();
  });

  content.addEventListener("pointerdown", hide, true);
  content.addEventListener("wheel", hide, { passive: true });
  content.addEventListener("scroll", hide, true);
}

/* ---------------- Pop-up ---------------- */

/** Start, end and the countdown. */
function timelineTimesHtml(start, end, status, now, extra = "") {
  const when = (ms) => (ms === null ? t("timeline.ongoing") : new Date(ms).toLocaleString(timelineLocale(), { ...timelineTz(), day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }));
  const box = status === "ended"
    ? [t("timeline.ended"), t("timeline.daysAgo", { n: Math.floor((now - end) / TIMELINE_DAY_MS) })]
    : status === "upcoming" ? [t("timeline.startsIn"), timelineSpan(start - now)]
    : end === null ? null : [t("timeline.timeLeft"), timelineSpan(end - now)];
  return `
    <div class="tl-times">
      <div><span>${escapeHtml(t("timeline.start"))}</span><b>${escapeHtml(when(start))}</b></div>
      <div><span>${escapeHtml(t("timeline.end"))}</span><b>${escapeHtml(when(end))}</b></div>
    </div>
    <div class="tl-times-zone">${escapeHtml(t("timeline.serverLabel", { s: t(timelineServer().key) }))} · ${escapeHtml(timelineZoneLabel())}${extra ? ` · ${escapeHtml(extra)}` : ""}</div>
    ${box ? `<div class="tl-count is-${status}"><span>${escapeHtml(box[0])}</span><b>${escapeHtml(box[1])}</b></div>` : ""}`;
}

/** The top of the pop-up: tags and name over the blurred picture, the picture itself, then the times. */
function timelineDetailTopHtml(ev, title) {
  const now = Date.now();
  const { start, end, status } = timelineRun(ev, now);
  const art = escapeHtml(timelineArt(ev) || "");
  return `
    <div class="tl-ev${ev.kind === "event" ? "" : " is-banner"}" data-kind="${escapeHtml(timelineKind(ev))}">
      ${art ? `<img class="tl-ev-back" src="${art}" alt="" onerror="this.remove()" />` : ""}
      <div class="tl-ev-tags">
        <span class="tl-ev-tag is-kind">${escapeHtml(timelineKindLabel(ev))}</span>
        <span class="tl-ev-tag is-${status}">${escapeHtml(t(`timeline.${status}`))}</span>
        ${ev.version ? `<span class="tl-ev-tag">${escapeHtml(String(ev.version).replace(/^v/i, ""))}</span>` : ""}
        ${ev.predicted ? `<span class="tl-ev-tag">${escapeHtml(t("timeline.predicted"))}</span>` : ""}
      </div>
      <div class="tl-ev-title">${escapeHtml(title)}</div>
      ${art ? `<div class="tl-ev-art"><img src="${art}" alt="" onerror="this.parentElement.remove()" /></div>` : ""}
    </div>
    ${timelineTimesHtml(start, end, status, now, ev.recurring ? timelineRecurringLabel(ev.recurring) : "")}`;
}

/** Item tiles and one line of text: what a part or a pack holds. */
function timelineContentsHtml(rewards, label, { skipSkins } = {}) {
  if (!Array.isArray(rewards) || !rewards.length) return "";
  const visuals = timelineExtractEventVisuals({ rewards }, { includeSubEvents: false });
  if (skipSkins) visuals.skins = visuals.skins.filter((s) => !skipSkins.has(s.name));
  return `<div class="tl-ov-sub-desc">${label ? `<strong>${escapeHtml(label)}:</strong> ` : ""}${escapeHtml(rewards.map(timelineRewardText).join(", "))}</div>${typeof timelineSkinCardsHtml === "function" ? timelineSkinCardsHtml(visuals.skins) : ""}${timelineStickersHtml(visuals)}`;
}

function timelineShortDates(item) {
  const cut = (s) => (s ? String(s).slice(0, 10) : s);
  const { start, end } = timelineRun({ ...item, start: cut(item.start), end: cut(item.end) }, Date.now());
  const fmt = (ms) => new Date(ms).toLocaleDateString(timelineLocale(), { ...timelineTz(), day: "numeric", month: "short" });
  return start === null ? "" : `${fmt(start)} – ${end === null ? t("timeline.ongoing") : fmt(end)}`;
}

/** The events that were grouped into this one. */
function timelinePartsHtml(ev) {
  if (!Array.isArray(ev.subEvents) || !ev.subEvents.length) return "";
  const onSale = new Set(timelineAllPacks(ev).map((p) => p.name));
  const rows = [...ev.subEvents].sort((a, b) => String(a.start || "").localeCompare(String(b.start || "")));
  return `
    <div>
      <div class="timeline-detail-section-title">${escapeHtml(t("timeline.inside"))}</div>
      <div class="tl-ov-sublist">${rows.map((s) => `
        <div class="tl-ov-sub">
          <div class="tl-ov-sub-top"><span class="tl-ov-sub-name">${escapeHtml(s.name || "")}</span><span class="tl-ov-sub-date">${escapeHtml(s.duration || timelineShortDates(s))}</span></div>
          ${(currentLang === "vi" && s.details_vi) || (currentLang === "cn" && s.details_zh) || s.details ? `<div class="tl-ov-sub-desc">${escapeHtml((currentLang === "vi" && s.details_vi) || (currentLang === "cn" && s.details_zh) || s.details)}</div>` : ""}
          ${timelineContentsHtml(s.rewards, t("timeline.rewards"), { skipSkins: onSale })}
        </div>`).join("")}</div>
    </div>`;
}

/** The packs and garments of the event and of the events grouped into it. */
function timelineAllPacks(ev) {
  return [ev, ...(ev.subEvents || [])].flatMap((e) => e.packs || []);
}

/** What the event sells: one row per pack or garment, with its price. */
function timelinePacksHtml(ev) {
  const packs = timelineAllPacks(ev);
  if (!packs.length) return "";
  return `
    <div>
      <div class="timeline-detail-section-title">${escapeHtml(t("timeline.prices"))}</div>
      <div class="tl-ov-sublist">${packs.map((p) => {
        const skin = p.character ? timelineExtractEventVisuals({ rewards: [{ item: `${p.character} Garment: ${p.name}`, count: 1 }] }).skins[0]?.iconUrl : "";
        const meta = [p.character, p.limit && t("timeline.limit", { n: p.limit }), timelineShortDates(p)].filter(Boolean).join(" · ");
        return `
        <div class="tl-ov-sub${skin ? " has-icon" : ""}">
          ${skin ? `<img src="${escapeHtml(skin)}" alt="" loading="lazy" onerror="this.remove()" />` : ""}
          <div>
            <div class="tl-ov-sub-top"><span class="tl-ov-sub-name">${escapeHtml(p.name)}</span><span class="tl-ov-garment-price">${escapeHtml(p.price)}</span></div>
            <div class="tl-ov-sub-date">${escapeHtml(meta)}</div>
            ${timelineContentsHtml(p.items)}
            ${timelineContentsHtml(p.free, t("timeline.freeWith"))}
            ${p.note ? `<div class="tl-ov-sub-desc">${escapeHtml(p.note)}</div>` : ""}
          </div>
        </div>`;
      }).join("")}</div>
    </div>`;
}

/** A picture as wide as Bluepoch's 1202x210 strips is shown whole, with the title below it. */
function timelineMarkStrip(img) {
  if (img.naturalWidth > img.naturalHeight * 4) img.parentElement.classList.add("is-strip");
}
