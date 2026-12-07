/*
 * The Timeline's second style: Events (a bar per banner or event on a calendar), History
 * (a row per arcanist, a chip per run) and the pop-up. The first style, the cards, is in app.js.
 *
 * A date in the data means that day's reset: a run starts and ends at RESET_UTC_HOUR.
 */
const TIMELINE_RESET_UTC_HOUR = 10;
const TIMELINE_STYLE_STORAGE_KEY = "r1999_timeline_style_v2";
const TIMELINE_VIEW_STORAGE_KEY = "r1999_timeline_view_v1";
const TIMELINE_DAY_MS = 86400000;
const TIMELINE_EVENTS_PAST_DAYS = 90;
const TIMELINE_BAR_H = 36;
const TIMELINE_BAR_GAP = 10;
const TIMELINE_HISTORY_TYPES = new Set(["Debut", "Limited", "Rerun", "Collab"]);

let timelineStyle = "events";
let timelineView = "events"; // what "Events, Banners History" opens on
let timelineHistoryStar = 6;
let timelineHistorySort = "recent";
let timelineHistoryZoom = 1;
let timelineClock = null;

try {
  const saved = localStorage.getItem(TIMELINE_STYLE_STORAGE_KEY);
  if (["cards", "events", "history"].includes(saved)) timelineStyle = saved;
  if (localStorage.getItem(TIMELINE_VIEW_STORAGE_KEY) === "history") timelineView = "history";
} catch {}

const timelineLocale = () => (currentLang === "cn" ? "zh-CN" : currentLang === "vi" ? "vi-VN" : "en-US");
const timelineResetMs = (iso) => (iso ? calcDate(iso).getTime() + TIMELINE_RESET_UTC_HOUR * 3600000 : null);

function timelineRun(item, now = Date.now()) {
  const start = timelineResetMs(item.start);
  const end = timelineResetMs(item.end);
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
  return item._itemKind === "event" || item.kind === "event" ? item.category || "Event" : item.type || "";
}

function timelineKindLabel(item) {
  if (item._itemKind !== "event" && item.kind !== "event") return calcKindLabel(item.type);
  const key = `timeline.cat.${String(item.category || "").replace(/[^A-Za-z]/g, "")}`;
  const label = t(key);
  return label === key ? item.category || "" : label;
}

const timelineArt = (item) => (item.kind === "event" ? item.banner || "" : timelineBannerArtSrc(item));

/* ---------------- Events ---------------- */

/* ---------------- Done events ---------------- */

// Keyed by name, kind and patch: an event id holds its place in the list, which moves with a sync.
const TIMELINE_DONE_STORAGE_KEY = "r1999_timeline_done_v1";
const TIMELINE_SHOW_DONE_STORAGE_KEY = "r1999_timeline_show_done_v1";
let timelineDone = new Set();
let timelineShowDone = false;
try {
  const saved = JSON.parse(localStorage.getItem(TIMELINE_DONE_STORAGE_KEY) || "[]");
  if (Array.isArray(saved)) timelineDone = new Set(saved);
  timelineShowDone = localStorage.getItem(TIMELINE_SHOW_DONE_STORAGE_KEY) === "true";
} catch {}

function timelineDoneKey(ev) {
  return [ev.name || ev.nameZh, ev.category, ev.version || ev.start].join("|");
}

function timelineIsDone(item) {
  return timelineDone.size > 0 && timelineDone.has(timelineDoneKey(item));
}

/** An event that has not started cannot be done yet. */
function timelineCanBeDone(ev) {
  return timelineRun(ev, Date.now()).status !== "upcoming";
}

function timelineSetDone(id, done) {
  const ev = timelineEventsData.find((row) => row.id === id);
  if (!ev) return;
  if (done) timelineDone.add(timelineDoneKey(ev));
  else timelineDone.delete(timelineDoneKey(ev));
  try { localStorage.setItem(TIMELINE_DONE_STORAGE_KEY, JSON.stringify([...timelineDone])); } catch {}
  renderTimelineInPlace();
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
    timelineSetDone(tick.dataset.doneId, !tick.classList.contains("is-on"));
  }, true);
  document.getElementById("timeline-detail-body")?.addEventListener("change", (e) => {
    if (e.target.matches("input[data-done-id]")) timelineSetDone(e.target.dataset.doneId, e.target.checked);
  });
  const show = document.getElementById("timeline-show-done");
  if (!show) return;
  show.checked = timelineShowDone;
  show.addEventListener("change", () => {
    timelineShowDone = show.checked;
    try { localStorage.setItem(TIMELINE_SHOW_DONE_STORAGE_KEY, String(timelineShowDone)); } catch {}
    renderTimelineInPlace();
  });
}

const timelineMeasure = document.createElement("canvas").getContext("2d");
function timelineTextWidth(text, font) {
  timelineMeasure.font = `${font} serif`;
  return timelineMeasure.measureText(text).width * 1.06;
}

// Every bar takes its colour from its own art: a strong hue in it, at a lightness white text can sit on.
// Where the bars around it already have that hue, it takes the next one its art offers.
const timelineHues = new Map(); // art -> { score: 24 hue bins 0..1, light: 0..1 }
const timelineColors = new Map(); // bar -> colour, so a filter does not recolour the board
const TIMELINE_KIND_HUES = { Debut: 140, Limited: 352, Collab: 325, Rerun: 45, Ripples: 195, Event: 218, "Version Event": 265, "Character Story": 174, "Side Event": 205, "Time-Limited": 18, "Warm Up": 235, "Sign-In": 150, "Event Rerun": 300 };
const timelineHueGap = (a, b) => Math.min((a - b + 24) % 24, (b - a + 24) % 24);

function timelineReadArt(src) {
  if (timelineHues.has(src)) return timelineHues.get(src);
  const job = new Promise((done) => {
    const img = new Image();
    img.onload = () => done(timelineArtHues(img));
    img.onerror = () => done(null);
    img.src = src;
  });
  timelineHues.set(src, job);
  return job;
}

async function timelineTint(root) {
  const els = [...root.querySelectorAll("[data-tint-id]")];
  for (const el of els) {
    const color = timelineColors.get(el.dataset.tintId);
    if (color) el.style.setProperty("--tl-kind", color.css);
  }
  const art = await Promise.all(els.map((el) => (el.dataset.tint ? timelineReadArt(el.dataset.tint) : null)));
  const spot = (el) => ({ y: el.dataset.row ? Number(el.dataset.row) * (TIMELINE_BAR_H + TIMELINE_BAR_GAP) : parseFloat(el.style.top) || 0, l: parseFloat(el.style.left) || 0, r: (parseFloat(el.style.left) || 0) + (parseFloat(el.style.width) || 0) });
  const placed = [];
  els.map((el, i) => ({ el, art: art[i], ...spot(el) })).sort((a, b) => a.y - b.y || a.l - b.l).forEach((bar) => {
    const id = bar.el.dataset.tintId;
    if (!timelineColors.has(id)) {
      const score = bar.art ? [...bar.art.score] : new Array(24).fill(0);
      for (const olive of [4, 5]) score[olive] -= 0.5;
      const own = TIMELINE_KIND_HUES[bar.el.dataset.kind];
      if (own !== undefined) score[Math.floor(own / 15)] += bar.art ? 0.2 : 1;
      for (const other of placed) {
        const lanes = Math.abs(other.y - bar.y) / (TIMELINE_BAR_H + TIMELINE_BAR_GAP);
        if (lanes > 3.5 || other.r < bar.l - 60 || other.l > bar.r + 60) continue;
        for (let i = 0; i < 24; i++) {
          const gap = timelineHueGap(i, other.hue);
          if (gap < 3) score[i] -= (lanes > 2 ? 0.3 : 0.6) * (1 - gap / 4);
        }
      }
      const hue = score.indexOf(Math.max(...score));
      timelineColors.set(id, { hue, css: timelineHueColor(hue * 15 + 7, bar.art ? bar.art.light : 0.5) });
    }
    bar.hue = timelineColors.get(id).hue;
    placed.push(bar);
    bar.el.style.setProperty("--tl-kind", timelineColors.get(id).css);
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

function renderTimelineEvents(content, items) {
  const now = Date.now();
  const first = new Date(now - TIMELINE_EVENTS_PAST_DAYS * TIMELINE_DAY_MS);
  const origin = new Date(first.getFullYear(), first.getMonth(), 1).getTime();
  const rows = items
    .map((item) => ({ item, ...timelineRun(item, now) }))
    .filter((r) => r.start !== null && r.end !== null && r.end > origin);
  if (!rows.length) return timelineEmpty(content);

  const dayW = timelineOnPhone() ? 28 : 32;
  const last = Math.max(now, ...rows.map((r) => r.end)) + 7 * TIMELINE_DAY_MS;
  const days = Math.ceil((last - origin) / TIMELINE_DAY_MS);
  const x = (ms) => ((ms - origin) / TIMELINE_DAY_MS) * dayW;

  // Debut and Limited on top, the other banners, then events; a row takes the first lane that is free.
  rows.sort((a, b) => a.start - b.start || b.end - a.end);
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
  // Lanes are made by what is on or coming. An ended run goes left of them where it fits,
  // else into spare lanes at the bottom, so there is no hole at today.
  const spare = [];
  const endedInto = (starts, r, base) => {
    const lane = starts.findIndex((s) => s >= r.end);
    if (lane < 0) return false;
    starts[lane] = r.start;
    r.lane = base + lane;
    return true;
  };
  const byEnd = rows.filter((r) => r.end <= now).sort((a, b) => b.end - a.end || a.start - b.start);
  const groupOf = (r) => (r.item.kind === "event" ? 2 : ["Debut", "Limited", "Collab"].includes(r.item.type) ? 0 : 1);
  const fill = (group, base) => {
    const is = (r) => groupOf(r) === group;
    const near = rows.filter((r) => r.end > now && is(r));
    const top = place(near, base);
    const starts = new Array(top - base).fill(Infinity);
    for (const r of near) starts[r.lane - base] = Math.min(starts[r.lane - base], r.start);
    for (const r of byEnd.filter(is)) if (!endedInto(starts, r, base)) spare.push(r);
    return top;
  };
  const spareBase = fill(2, fill(1, fill(0, 0)));
  const spareStarts = [];
  for (const r of spare.sort((a, b) => b.end - a.end)) {
    if (endedInto(spareStarts, r, spareBase)) continue;
    spareStarts.push(Infinity);
    endedInto(spareStarts, r, spareBase);
  }
  const laneCount = spareBase + spareStarts.length;

  const months = [];
  const dayCells = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(origin);
    d.setDate(d.getDate() + i);
    if (d.getDate() === 1) months.push({ i, name: d.toLocaleDateString(timelineLocale(), d.getMonth() === 0 ? { month: "long", year: "numeric" } : { month: "long" }), n: 0 });
    months[months.length - 1].n++;
    const isToday = d.toDateString() === new Date(now).toDateString();
    dayCells.push(`<span class="tl-day${isToday ? " is-today" : ""}" style="left:${i * dayW}px;width:${dayW}px">${d.getDate()}</span>`);
  }
  const fmt = (ms) => new Date(ms).toLocaleDateString(timelineLocale(), { day: "numeric", month: "short" });

  const bars = rows.map(({ item, start, end, status, lane }) => {
    const title = timelineBannerTitle(item);
    const art = timelineArt(item);
    const left = status === "ended" ? "" : timelineSpan((status === "active" ? end : start) - now);
    const attr = item.kind === "event" ? "data-event-id" : "data-banner-id";
    const w = Math.max(x(end) - x(start) - 2, 24);
    // The art takes the room between the text and the time left; with too little room there is none.
    const textW = timelineTextWidth(timelineKindLabel(item), "700 9px") * 1.1 + timelineTextWidth(title, "700 12px") + (item.kind === "event" ? 68 : 44);
    const room = Math.min(w - textW - (left ? 62 : 0), item.kind === "event" ? 220 : 140);
    const artHtml = art && room >= 100
      ? `<span class="tl-bar-art${item.kind === "event" ? " is-strip" : ""}" style="width:${Math.round(room)}px"><img src="${escapeHtml(art)}" alt="" loading="lazy" draggable="false"${item.kind === "event" ? "" : ' onload="timelineSeatArt(this)"'} onerror="this.remove()" /></span>`
      : "";
    return `<button type="button" class="tl-bar is-${status}${item.kind === "event" && timelineIsDone(item) ? " is-done" : ""}${w < 150 ? " is-short" : ""}" ${attr}="${escapeHtml(item.id)}" data-kind="${escapeHtml(timelineKind(item))}" data-tint-id="${escapeHtml(item.id)}"${art ? ` data-tint="${escapeHtml(art)}"` : ""} title="${escapeHtml(title)}"
      style="left:${x(start)}px;width:${w}px;top:${lane * (TIMELINE_BAR_H + TIMELINE_BAR_GAP)}px;height:${TIMELINE_BAR_H}px">
      ${artHtml}
      <span class="tl-bar-label">
        ${item.kind === "event" ? timelineDoneTickHtml(item) : ""}
        <span class="tl-bar-kind">${escapeHtml(timelineKindLabel(item))}</span>
        <span class="tl-bar-text"><b>${escapeHtml(title)}</b><small>${escapeHtml(`${fmt(start)} – ${fmt(end)}`)}${item.predicted ? ` · ${escapeHtml(t("timeline.predicted"))}` : ""}</small></span>
      </span>
      ${left ? `<span class="tl-bar-left">${escapeHtml(left)}</span>` : ""}
    </button>`;
  }).join("");

  const width = days * dayW;
  content.innerHTML = `
    <div class="tl-scroll" id="tl-scroll">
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

function timelineTickClock() {
  const pill = document.getElementById("tl-now-pill");
  if (!pill) {
    clearInterval(timelineClock);
    timelineClock = null;
    return;
  }
  const d = new Date();
  pill.textContent = `${d.toLocaleDateString(timelineLocale(), { weekday: "short", day: "2-digit" })} ${d.toLocaleTimeString("en-GB")}`;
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
      <div class="filter-btn-group">${[6, 5].map((n) => `<button type="button" class="filter-btn${timelineHistoryStar === n ? " active" : ""}" data-tl-star="${n}">${n}✦</button>`).join("")}</div>
      <select class="planner-shop-select tl-history-sort" id="tl-history-sort">${["recent", "wait", "name"].map((k) => `<option value="${k}"${timelineHistorySort === k ? " selected" : ""}>${escapeHtml(t(`timeline.sort.${k}`))}</option>`).join("")}</select>
      <div class="filter-btn-group tl-zoom"><button type="button" class="filter-btn" data-tl-zoom="-1" aria-label="−">−</button><button type="button" class="filter-btn" data-tl-zoom="1" aria-label="+">+</button></div>
    </div>`;
  if (!rows.length) {
    content.innerHTML = `${tools}<div class="guide-empty"><span>${escapeHtml(t("timeline.empty"))}</span></div>`;
    return;
  }

  const banners = ((calcHistory && calcHistory.banners) || []).filter((b) => b.server === "global" && b.start && b.version && timelineResetMs(b.start) <= now);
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
    const endX = r.active ? Math.max(x(r.last.start), nowX - 60) : nowX;
    const line1 = r.active
      ? `${escapeHtml(vOf(r.last))} • <em>${escapeHtml(t("timeline.active"))}</em>`
      : r.last ? `${escapeHtml(vOf(r.last))} • ${escapeHtml(t("timeline.versionsAgo", { n: versionsSince(r.last) }))}` : escapeHtml(vOf(r.next));
    const line2 = r.next && !r.active
      ? `<em>${escapeHtml(t("timeline.startsIn"))} ${escapeHtml(timelineSpan(r.next.start - now))}</em>`
      : r.active ? escapeHtml(t("timeline.endsIn", { t: timelineSpan(r.last.end - now) }))
      : escapeHtml(t("timeline.daysAgo", { n: Math.floor((now - r.last.end) / TIMELINE_DAY_MS) }));
    const barX = r.past.length ? x(r.past[0].start) + 18 : endX;
    return `<div class="tl-hrow" data-tint-id="char:${escapeHtml(r.char.name)}"${src ? ` data-tint="${escapeHtml(src)}"` : ""} data-row="${n}">
      <span class="tl-hbar" style="left:${barX}px;width:${Math.max(0, nowX + 10 - barX)}px"></span>
      ${gaps}${chips}
      <button type="button" class="tl-chip is-end${r.active ? " is-active" : ""}" data-banner-id="${escapeHtml((r.next && !r.active ? r.next : endRun).banner.id)}" title="${escapeHtml(name)}" style="left:${endX}px">${face}<span class="tl-chip-lines"><strong>${escapeHtml(name)}</strong><span>${line1}</span><span>${line2}</span></span></button>
    </div>`;
  }).join("");

  content.innerHTML = `${tools}
    <div class="tl-scroll is-history" id="tl-scroll">
      <div class="tl-canvas" style="width:${nowX + 230}px">
        <div class="tl-head tl-hhead">${marks.filter(([, s], i) => !i || x(s) - x(marks[i - 1][1]) > 26).map(([v, s]) => `<span class="tl-hver" style="left:${x(s)}px">${escapeHtml(v)}</span>`).join("")}</div>
        <div class="tl-hrows">${marks.map(([, s]) => `<span class="tl-hline" style="left:${x(s)}px"></span>`).join("")}${rowHtml}</div>
      </div>
    </div>`;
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
  document.querySelectorAll(":is(#timeline-style-group, #timeline-view-group) [data-style]").forEach((el) =>
    el.classList.toggle("active", el.dataset.style === timelineStyle || (el.dataset.style === "board" && timelineStyle !== "cards")));
  if (timelineStyle === "cards") return false;
  const before = document.getElementById("tl-scroll");
  const keep = before && before.dataset.of === timelineStyle ? [before.scrollLeft, before.scrollTop] : null;
  if (timelineStyle === "events") renderTimelineEvents(content, items);
  else renderTimelineHistory(content, items);
  const scroll = document.getElementById("tl-scroll");
  if (scroll) {
    scroll.dataset.of = timelineStyle;
    timelineDragScroll(scroll);
    if (keep) [scroll.scrollLeft, scroll.scrollTop] = keep;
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

function setupTimelineStyle() {
  setupTimelineDone();
  document.querySelectorAll("#timeline-style-group, #timeline-view-group").forEach((group) => group.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-style]");
    if (!btn || btn.classList.contains("active")) return;
    timelineStyle = btn.dataset.style === "board" ? timelineView : btn.dataset.style;
    if (timelineStyle !== "cards") timelineView = timelineStyle;
    try {
      localStorage.setItem(TIMELINE_STYLE_STORAGE_KEY, timelineStyle);
      localStorage.setItem(TIMELINE_VIEW_STORAGE_KEY, timelineView);
    } catch {}
    renderTimeline();
    if (timelineStyle === "cards") requestAnimationFrame(() => scrollTimelineToToday(false));
  }));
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
}

/* ---------------- Pop-up ---------------- */

/** The top of the pop-up: art, kind, name, status, the two times and the countdown. */
function timelineDetailTopHtml(item, title) {
  const now = Date.now();
  const { start, end, status } = timelineRun(item, now);
  const art = timelineArt(item);
  const when = (ms) => (ms === null ? t("timeline.ongoing") : new Date(ms).toLocaleString(timelineLocale(), { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }));
  const box = status === "ended"
    ? [t("timeline.ended"), t("timeline.daysAgo", { n: Math.floor((now - end) / TIMELINE_DAY_MS) })]
    : status === "upcoming" ? [t("timeline.startsIn"), timelineSpan(start - now)]
    : end === null ? null : [t("timeline.timeLeft"), timelineSpan(end - now)];
  return `
    <div class="tl-hero${art ? "" : " no-art"}${item.kind === "event" ? "" : " is-banner"}" data-kind="${escapeHtml(timelineKind(item))}">
      ${art && item.kind === "event" ? `<img class="tl-hero-back" src="${escapeHtml(art)}" alt="" onerror="this.remove()" />` : ""}${art ? `<img class="tl-hero-art" src="${escapeHtml(art)}" alt="" onerror="this.parentElement.classList.add('no-art');this.remove()" />` : ""}
      <span class="tl-hero-kind">${escapeHtml(timelineKindLabel(item))}</span>
      <div class="tl-hero-foot">
        <div class="tl-hero-title">${escapeHtml(title)}</div>
        <div class="tl-hero-tags"><span class="tl-status is-${status}">${escapeHtml(t(`timeline.${status}`))}</span>${item.version ? `<span class="tl-status">${escapeHtml(String(item.version).replace(/^v/i, ""))}</span>` : ""}${item.predicted ? `<span class="tl-status">${escapeHtml(t("timeline.predicted"))}</span>` : ""}</div>
      </div>
    </div>
    <div class="tl-times">
      <div><span>${escapeHtml(t("timeline.start"))}</span><b>${escapeHtml(when(start))}</b></div>
      <div><span>${escapeHtml(t("timeline.end"))}</span><b>${escapeHtml(when(end))}</b></div>
    </div>
    ${box ? `<div class="tl-count is-${status}"><span>${escapeHtml(box[0])}</span><b>${escapeHtml(box[1])}</b></div>` : ""}`;
}
