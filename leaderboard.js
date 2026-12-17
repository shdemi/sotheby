/*
 * Mane's Bulletin Discord Leaderboard (Live + Snapshot Fallback)
 * Floating Home-board card architecture + Archetype analytics + multi-chart suite
 * (Donut, Proportional Bars, Score Histogram, Score vs Portray Scatter, Season Timeline).
 */
(function () {
  "use strict";

  // Muted editorial palette (zero neon) — one consistent color per Archetype across all charts.
  const ARCHETYPE_COLORS = {
    Conduit: "#E09532",
    Ultimate: "#C86D51",
    "Lingering Glow": "#D4845A",
    Dynamo: "#E6C24C",
    Bloodtithe: "#B35858",
    Poison: "#74A87C",
    Impromptu: "#8E77B0",
    Pursuit: "#5FA3A3",
    Shift: "#C28B68",
    "Liang Yue": "#5FA3A3",
    Riposte: "#A68D72",
    "Rank Up": "#88A070",
    "Negative Status": "#9E7095",
    "Ezio Auditore": "#B8845C",
    "Anjo Nala": "#C47A8A",
    Windsong: "#7A9EBF",
    "All-Rounder": "#A99F91",
    "Other / Hybrid": "#7d776f",
  };

  function normalizeArchetypeName(raw) {
    if (!raw) return "Other / Hybrid";
    if (/Ultimate$/i.test(raw)) return "Ultimate";
    if (/Impromptu$/i.test(raw)) return "Impromptu";
    if (/^Ezio/i.test(raw)) return "Poison";
    return raw;
  }

  function archetypeColor(name) {
    return ARCHETYPE_COLORS[name] || "#8f8a83";
  }

  const LB_STATE = {
    wired: false,
    loadingAct: false,
    loadingList: false,
    error: null,
    bosses: [],
    activityId: null,
    bossId: null,
    pendingBossSlug: null,
    rankType: 0,           // 0 = High Score, 1 = Restricted
    subTab: "overview",    // overview | characters | comps | rankings
    quickFilter: "all",    // all | p0 | lowp | lowstar
    heroFilter: null,
    archFilter: "all",     // active archetype filter in Comps
    selectedHeroId: null,  // active character in Characters master-detail
    charSort: "usage",     // usage | peakP0 | avgScore
    compSort: "usage",     // usage | peak | minP
    scatterHiddenArchs: new Set(),
    scatterZoom: 1,
    search: "",
    rankPage: 1,
    usingSnapshot: false,
    snapshotData: null,
    cache: new Map(),
    idToName: null,
    archDefs: null,        // built from global teamArchetypes (content/teams.json)
    heroPrimaryArch: null, // Map<canonicalName, archetypeName>
  };

  function tr(key, fallback) {
    if (typeof t === "function") {
      const val = t(key);
      if (val && val !== key) return val;
    }
    return fallback;
  }

  function esc(val) {
    if (typeof escapeHtml === "function") return escapeHtml(String(val ?? ""));
    return String(val ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function buildIdToNameMap() {
    if (LB_STATE.idToName && LB_STATE.idToName.size > 0) return LB_STATE.idToName;
    const map = new Map();
    if (typeof characterDb === "object" && characterDb) {
      for (const [canonical, info] of Object.entries(characterDb)) {
        if (info && info.id) map.set(Number(info.id), canonical);
      }
    }
    if (map.size === 0 && typeof characterIdMap === "object" && characterIdMap) {
      for (const [name, id] of Object.entries(characterIdMap)) {
        const num = Number(id);
        if (num && !map.has(num)) map.set(num, name);
      }
    }
    LB_STATE.idToName = map;
    return map;
  }

  function buildArchetypeDefs() {
    if (LB_STATE.archDefs && LB_STATE.archDefs.length > 0) return LB_STATE.archDefs;
    const defs = [];
    const essentialArch = new Map();
    const charArchSet = new Map();
    const charMainCounts = new Map();
    const src = typeof teamArchetypes === "object" && teamArchetypes ? teamArchetypes : {};

    const touch = (ch, archName, isMain) => {
      if (!charArchSet.has(ch)) charArchSet.set(ch, new Set());
      charArchSet.get(ch).add(archName);
      if (isMain) {
        if (!charMainCounts.has(ch)) charMainCounts.set(ch, new Map());
        const m = charMainCounts.get(ch);
        m.set(archName, (m.get(archName) || 0) + 1);
      }
    };

    for (const [rawName, comps] of Object.entries(src)) {
      if (!Array.isArray(comps)) continue;
      const archName = normalizeArchetypeName(rawName);
      const essential = new Set();
      const core = new Set();
      for (const comp of comps) {
        if (!Array.isArray(comp)) continue;
        for (const m of comp) {
          if (!m || !m.character) continue;
          if (m.is_essential) {
            essential.add(m.character);
            if (!essentialArch.has(m.character)) essentialArch.set(m.character, archName);
          }
          core.add(m.character);
          touch(m.character, archName, true);
          for (const sub of m.substitutes || []) {
            if (sub && sub.character) {
              core.add(sub.character);
              touch(sub.character, archName, false);
            }
          }
        }
      }
      defs.push({ rawName, archName, essential, core });
    }

    const heroArch = new Map();
    for (const [ch, set] of charArchSet.entries()) {
      if (essentialArch.has(ch)) {
        heroArch.set(ch, essentialArch.get(ch));
      } else if (set.size >= 6) {
        heroArch.set(ch, "All-Rounder");
      } else {
        const counts = charMainCounts.get(ch);
        if (counts && counts.size > 0) {
          const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
          heroArch.set(ch, best);
        } else {
          heroArch.set(ch, [...set][0]);
        }
      }
    }

    LB_STATE.archDefs = defs;
    LB_STATE.heroPrimaryArch = heroArch;
    return defs;
  }

  function classifyRunArchetype(entry) {
    const defs = buildArchetypeDefs();
    if (!defs.length) return "Other / Hybrid";
    const idMap = buildIdToNameMap();
    const names = (entry.heroGroup || []).map((h) => idMap.get(Number(h.heroId)) || String(h.heroId));
    let bestArch = "Other / Hybrid";
    let bestScore = 0;
    for (const d of defs) {
      let sc = 0;
      let essHit = 0;
      for (const n of names) {
        const isAllRounder = LB_STATE.heroPrimaryArch && LB_STATE.heroPrimaryArch.get(n) === "All-Rounder";
        if (d.essential.has(n)) {
          sc += 4;
          essHit++;
        } else if (d.core.has(n)) {
          sc += isAllRounder ? 0.25 : 1.5;
        }
      }
      if (d.essential.size > 0 && essHit === 0) sc *= 0.4;
      if (sc > bestScore) {
        bestScore = sc;
        bestArch = d.archName;
      }
    }
    return bestScore >= 3 ? bestArch : "Other / Hybrid";
  }

  function primaryArchetypeOfHero(canonical) {
    buildArchetypeDefs();
    return (LB_STATE.heroPrimaryArch && LB_STATE.heroPrimaryArch.get(canonical)) || "Other / Hybrid";
  }

  function resolveHero(h) {
    const id = Number(h.heroId);
    const idMap = buildIdToNameMap();
    const canonical = idMap.get(id) || `#${id}`;
    const name = typeof displayCharName === "function" && idMap.has(id) ? displayCharName(canonical) : canonical;
    const dbEntry = typeof characterDb === "object" && characterDb ? characterDb[canonical] : null;
    const avatar = (dbEntry && dbEntry.avatarUrl) || `images/headicon_small/${id}01.png`;
    const insight = Math.max(0, Math.min(3, Number(h.heroRank || 1) - 1));
    const rawLvl = Number(h.heroLevel || 1);
    const offsets = [0, 30, 70, 120];
    const level = Math.max(1, rawLvl - (offsets[insight] || 0));
    const portray = Math.max(0, Number(h.duplicateCount || 0));
    const star = Number(h.star || 6);
    const arch = primaryArchetypeOfHero(canonical);
    return { id, canonical, name, avatar, insight, level, portray, star, arch };
  }

  function findBossIcon(enBossName) {
    if (!enBossName || typeof maneBulletinData !== "object" || !maneBulletinData || !Array.isArray(maneBulletinData.patches)) {
      return "";
    }
    const target = enBossName.trim().toLowerCase();
    for (const patch of maneBulletinData.patches) {
      for (const boss of patch.bosses || []) {
        if (boss && boss.name && boss.name.trim().toLowerCase() === target && boss.icon) {
          return boss.icon;
        }
      }
    }
    return "";
  }

  function formatScore(n) {
    return Number(n || 0).toLocaleString("en-US");
  }

  function formatScoreCompact(n) {
    const num = Number(n || 0);
    if (num >= 1e6) return `${(num / 1e6).toFixed(num >= 100e6 ? 1 : 2)}M`;
    if (num >= 1e3) return `${(num / 1e3).toFixed(1)}K`;
    return String(num);
  }

  function totalPortrayOf(entry) {
    return (entry.heroGroup || []).reduce((sum, h) => sum + Math.max(0, Number(h.duplicateCount || 0)), 0);
  }

  function hasLowStar(entry) {
    return (entry.heroGroup || []).some((h) => Number(h.star || 6) <= 5);
  }

  function compKeyOf(entry) {
    return (entry.heroGroup || []).map((h) => Number(h.heroId)).sort((a, b) => a - b).join("-");
  }

  function activeCacheKey() {
    return `${LB_STATE.activityId}:${LB_STATE.bossId}:${LB_STATE.rankType}`;
  }

  function currentEntries() {
    const hit = LB_STATE.cache.get(activeCacheKey());
    return hit ? hit.entries : [];
  }

  function bossSlug(boss) {
    if (!boss) return "";
    const raw = String(boss.enBossName || "").trim().toLowerCase();
    const slug = raw.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return slug || String(boss.bossId || "");
  }

  function resolvePendingBoss() {
    if (!LB_STATE.bosses.length) return;
    if (LB_STATE.pendingBossSlug) {
      const target = String(LB_STATE.pendingBossSlug).toLowerCase();
      const match = LB_STATE.bosses.find((b) => bossSlug(b) === target || String(b.bossId) === target);
      if (match) LB_STATE.bossId = match.bossId;
      LB_STATE.pendingBossSlug = null;
    }
    if (!LB_STATE.bosses.some((b) => Number(b.bossId) === Number(LB_STATE.bossId))) {
      LB_STATE.bossId = LB_STATE.bosses[0].bossId;
    }
  }

  function syncLbUrl(replace = false) {
    if (typeof window.syncBoardUrl === "function") {
      window.syncBoardUrl("leaderboard", { replace });
    }
  }

  function currentBossObj() {
    return LB_STATE.bosses.find((b) => Number(b.bossId) === Number(LB_STATE.bossId)) || LB_STATE.bosses[0] || null;
  }

  async function loadSnapshotFallback() {
    if (!LB_STATE.snapshotData) {
      const res = await fetch("data/leaderboard_snapshot.json");
      if (!res.ok) throw new Error(`Snapshot HTTP ${res.status}`);
      LB_STATE.snapshotData = await res.json();
    }
    const snap = LB_STATE.snapshotData;
    if (!snap || !Array.isArray(snap.bosses) || !snap.bosses.length) {
      throw new Error("Invalid leaderboard snapshot");
    }
    LB_STATE.usingSnapshot = true;
    LB_STATE.bosses = snap.bosses;
    LB_STATE.activityId = snap.activityId || snap.bosses[0].activityId;
    resolvePendingBoss();
    for (const [k, entries] of Object.entries(snap.lists || {})) {
      LB_STATE.cache.set(k, {
        entries: Array.isArray(entries) ? entries : [],
        fetchedAt: snap.fetchedAt || "",
      });
    }
    if (typeof activeBoard !== "undefined" && activeBoard === "leaderboard") syncLbUrl(true);
  }

  async function fetchActInfo(forceRefresh) {
    LB_STATE.loadingAct = true;
    LB_STATE.error = null;
    renderAll();
    try {
      const qs = forceRefresh ? "&refresh=1" : "";
      const res = await fetch(`/api/leaderboard?action=actInfo&lang=en${qs}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.code !== 200 || !Array.isArray(json.data) || !json.data.length) {
        throw new Error(json.msg || "No active Mane's Bulletin season found.");
      }
      LB_STATE.usingSnapshot = false;
      LB_STATE.bosses = json.data;
      LB_STATE.activityId = json.data[0].activityId;
      resolvePendingBoss();
      if (typeof activeBoard !== "undefined" && activeBoard === "leaderboard") syncLbUrl(true);
      LB_STATE.loadingAct = false;
      await fetchList(forceRefresh);
    } catch (err) {
      try {
        await loadSnapshotFallback();
        LB_STATE.loadingAct = false;
        LB_STATE.loadingList = false;
        LB_STATE.error = null;
        renderAll();
      } catch {
        LB_STATE.loadingAct = false;
        LB_STATE.error = String(err?.message || err);
        renderAll();
      }
    }
  }

  async function fetchList(forceRefresh) {
    if (!LB_STATE.activityId || !LB_STATE.bossId) return;
    const key = activeCacheKey();
    if (!forceRefresh && LB_STATE.cache.has(key)) {
      LB_STATE.loadingList = false;
      LB_STATE.error = null;
      renderAll();
      return;
    }
    if (LB_STATE.usingSnapshot && !forceRefresh) {
      LB_STATE.loadingList = false;
      renderAll();
      return;
    }
    LB_STATE.loadingList = true;
    LB_STATE.error = null;
    renderAll();
    try {
      const qs = forceRefresh ? "&refresh=1" : "";
      const url = `/api/leaderboard?action=list&activityId=${LB_STATE.activityId}&bossId=${LB_STATE.bossId}&rankType=${LB_STATE.rankType}&lang=en${qs}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.code !== 200 || !Array.isArray(json.data)) {
        throw new Error(json.msg || "Failed to load leaderboard list.");
      }
      LB_STATE.usingSnapshot = false;
      LB_STATE.cache.set(key, {
        entries: json.data,
        fetchedAt: json.fetchedAt || new Date().toISOString(),
      });
      LB_STATE.loadingList = false;
      LB_STATE.showAllRows = false;
      renderAll();
    } catch (err) {
      try {
        await loadSnapshotFallback();
        LB_STATE.loadingList = false;
        LB_STATE.error = null;
        renderAll();
      } catch {
        LB_STATE.loadingList = false;
        LB_STATE.error = String(err?.message || err);
        renderAll();
      }
    }
  }

  const RARITY_LINE_COLOR = {
    6: "#DD9925",
    5: "#C7AF6C",
    4: "#6A4972",
    3: "#545C7D",
    2: "#496441",
  };

  function renderTipRows(rows) {
    return `<div class="lb-tip-rows">${rows
      .filter((r) => r && r[1] !== undefined && r[1] !== null && r[1] !== "")
      .map(([k, v, cls]) => `<div class="lb-tip-row"><span class="lb-tip-k">${esc(k)}</span><span class="lb-tip-v${cls ? ` ${cls}` : ""}">${v}</span></div>`)
      .join("")}</div>`;
  }

  function renderHeroCard(hero, opts = {}) {
    const rarityColor = RARITY_LINE_COLOR[hero.star] || "#9A9A98";
    const tipHtml = `<div class="lb-tip-head"><img src="${esc(hero.avatar)}" alt="" class="lb-tip-avatar" /><span>${esc(hero.name)}</span></div>${renderTipRows([
      ["Insight / Lv", `I${hero.insight} Lv.${hero.level}`],
      ["Portray", `P${hero.portray}`, "is-accent"],
    ])}`;
    const activeCls = LB_STATE.heroFilter === hero.id ? " is-filtered" : "";
    const compactCls = opts.compact ? " is-compact" : "";

    const badgeText = opts.hideDetails
      ? opts.hidePortray
        ? ""
        : `<span class="lb-tile-badge lb-tile-badge--p">P${hero.portray}</span>`
      : `<span class="lb-tile-badge">
           <img src="images/insight_icon/I${hero.insight}.png" alt="I${hero.insight}" class="lb-insight-img" />
           <span>${hero.level}${opts.hidePortray ? "" : ` P${hero.portray}`}</span>
         </span>`;

    return `
      <button type="button" class="lb-hero-card lb-stat-tile${activeCls}${compactCls}" style="--tile-rarity:${rarityColor};" data-hero-id="${hero.id}" data-tip-html="${esc(tipHtml)}">
        <img src="${esc(hero.avatar)}" alt="${esc(hero.name)}" loading="lazy" />
        ${badgeText}
      </button>`;
  }

  /* ---------------- Data Aggregations ---------------- */

  function computeArchetypeStats(entries) {
    const total = entries.length || 1;
    const map = new Map();
    for (const e of entries) {
      const arch = classifyRunArchetype(e);
      let rec = map.get(arch);
      if (!rec) {
        rec = { name: arch, color: archetypeColor(arch), count: 0, peakScore: 0, scoreSum: 0, pSum: 0, bestRank: Infinity };
        map.set(arch, rec);
      }
      const sc = Number(e.score || 0);
      rec.count++;
      rec.scoreSum += sc;
      rec.pSum += totalPortrayOf(e);
      if (sc > rec.peakScore) rec.peakScore = sc;
      if (Number(e.ranking || 999) < rec.bestRank) rec.bestRank = Number(e.ranking || 999);
    }
    return [...map.values()]
      .map((r) => ({
        ...r,
        share: (r.count / total) * 100,
        avgScore: Math.round(r.scoreSum / r.count),
        avgPortray: (r.pSum / r.count).toFixed(1),
      }))
      .sort((a, b) => b.count - a.count || b.peakScore - a.peakScore);
  }

  function computeCharacterStats(entries) {
    const total = entries.length || 1;
    const top10Count = Math.min(10, entries.length) || 1;
    const byId = new Map();

    entries.forEach((e, idx) => {
      const seenInRun = new Set();
      for (const h of e.heroGroup || []) {
        const id = Number(h.heroId);
        if (seenInRun.has(id)) continue;
        seenInRun.add(id);
        let stat = byId.get(id);
        if (!stat) {
          const info = resolveHero(h);
          stat = {
            ...info,
            count: 0,
            top10: 0,
            portrays: [0, 0, 0, 0, 0, 0],
            pSum: 0,
            peakScore: 0,
            peakP0Score: 0,
            bestRank: Infinity,
            scoreSum: 0,
          };
          byId.set(id, stat);
        }
        const p = Math.max(0, Math.min(5, Number(h.duplicateCount || 0)));
        const score = Number(e.score || 0);
        stat.count++;
        if (idx < 10) stat.top10++;
        stat.portrays[p]++;
        stat.pSum += p;
        stat.scoreSum += score;
        if (score > stat.peakScore) stat.peakScore = score;
        if (p === 0 && score > stat.peakP0Score) stat.peakP0Score = score;
        if (Number(e.ranking || idx + 1) < stat.bestRank) stat.bestRank = Number(e.ranking || idx + 1);
      }
    });

    return [...byId.values()]
      .map((s) => ({
        ...s,
        pickRate: (s.count / total) * 100,
        top10Rate: (s.top10 / top10Count) * 100,
        p0Rate: s.count ? (s.portrays[0] / s.count) * 100 : 0,
        avgPortray: s.count ? (s.pSum / s.count).toFixed(1) : "0.0",
        avgScore: s.count ? Math.round(s.scoreSum / s.count) : 0,
      }))
      .sort((a, b) => b.count - a.count || b.peakScore - a.peakScore);
  }

  function computeTeamComps(entries) {
    const total = entries.length || 1;
    const map = new Map();
    for (const e of entries) {
      const key = compKeyOf(e);
      if (!key) continue;
      let comp = map.get(key);
      const totalP = totalPortrayOf(e);
      const score = Number(e.score || 0);
      const rounds = Number(e.roundCount || 0);
      if (!comp) {
        const heroes = (e.heroGroup || []).map(resolveHero);
        const arch = classifyRunArchetype(e);
        comp = {
          key,
          arch,
          archColor: archetypeColor(arch),
          heroes,
          count: 0,
          peakScore: 0,
          scoreSum: 0,
          roundSum: 0,
          minPortray: Infinity,
          bestRank: Infinity,
        };
        map.set(key, comp);
      }
      comp.count++;
      comp.scoreSum += score;
      comp.roundSum += rounds;
      if (score > comp.peakScore) {
        comp.peakScore = score;
        comp.heroes = (e.heroGroup || []).map(resolveHero);
      }
      if (totalP < comp.minPortray) comp.minPortray = totalP;
      if (Number(e.ranking || 999) < comp.bestRank) comp.bestRank = Number(e.ranking || 999);
    }
    return [...map.values()]
      .map((c) => ({
        ...c,
        usageRate: (c.count / total) * 100,
        avgScore: Math.round(c.scoreSum / c.count),
        avgRounds: (c.roundSum / c.count).toFixed(1),
      }))
      .sort((a, b) => b.count - a.count || b.peakScore - a.peakScore);
  }

  /* ---------------- SVG Graph Builders ---------------- */

  // 1. SVG Donut Chart for Archetype Distribution
  // Slices are real annulus paths with a fixed gap between them. A slice under
  // DONUT_MIN_SHARE of the ring is drawn at that floor (the big ones give the
  // room back), so a 0.5% archetype is still a visible, hoverable sliver; the
  // printed numbers stay the real shares. The centre reads the top archetype
  // and follows whichever slice or legend row is hovered (wireArchDonut()).
  const DONUT_MIN_SHARE = 0.025;
  function donutVisualShares(archStats, total) {
    const raw = archStats.map((a) => a.count / Math.max(1, total));
    if (raw.length < 2) return raw;
    const small = raw.map((v) => v < DONUT_MIN_SHARE);
    const floorSum = small.reduce((s, isSmall) => s + (isSmall ? DONUT_MIN_SHARE : 0), 0);
    const bigSum = raw.reduce((s, v, i) => s + (small[i] ? 0 : v), 0);
    if (!bigSum || floorSum >= 1) return raw.map(() => 1 / raw.length);
    return raw.map((v, i) => (small[i] ? DONUT_MIN_SHARE : (v / bigSum) * (1 - floorSum)));
  }

  function donutArcPath(cx, cy, rOut, rIn, a0, a1) {
    const pt = (r, a) => `${(cx + r * Math.sin(a)).toFixed(2)} ${(cy - r * Math.cos(a)).toFixed(2)}`;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    return `M${pt(rOut, a0)}A${rOut} ${rOut} 0 ${large} 1 ${pt(rOut, a1)}L${pt(rIn, a1)}A${rIn} ${rIn} 0 ${large} 0 ${pt(rIn, a0)}Z`;
  }

  function renderArchetypeDonutSvg(archStats, total) {
    const size = 160;
    const cx = size / 2;
    const cy = size / 2;
    const rOut = 78;
    const rIn = 54;
    const gapPx = archStats.length > 1 ? 2.4 : 0;
    const shares = donutVisualShares(archStats, total);
    const TAU = Math.PI * 2;
    let start = 0;

    const slices = archStats
      .map((a, i) => {
        const span = shares[i] * TAU;
        const a0 = start;
        start += span;
        if (archStats.length === 1) {
          // A full ring cannot be one arc: draw it as two halves with no gap.
          return `<g class="lb-donut-slice" data-arch-key="${esc(a.name)}" style="--i:0;">
            <path d="${donutArcPath(cx, cy, rOut, rIn, 0, Math.PI)}" fill="${a.color}"></path>
            <path d="${donutArcPath(cx, cy, rOut, rIn, Math.PI, TAU - 0.0001)}" fill="${a.color}"></path>
          </g>`;
        }
        // The gap is a fixed width at the inner edge, so thin slices keep a body.
        const pad = Math.min(span * 0.3, gapPx / 2 / rIn);
        const tipHtml = `<div class="lb-tip-head"><span class="lb-arch-dot-inline" style="background:${a.color};"></span>${esc(a.name)}</div>${renderTipRows([
          [tr("lb.colUsage", "Share"), `${a.share.toFixed(1)}% (${a.count})`, "is-accent"],
          [tr("lb.colPeak", "Peak"), formatScore(a.peakScore)],
          [tr("lb.colAvgScore", "Avg"), formatScore(a.avgScore)],
          ["Avg Portray", `P${a.avgPortray}`],
        ])}`;
        return `<path class="lb-svg-tip lb-donut-slice" style="--i:${i};" d="${donutArcPath(cx, cy, rOut, rIn, a0 + pad, start - pad)}" fill="${a.color}" data-arch-key="${esc(a.name)}" data-tip-html="${esc(tipHtml)}"></path>`;
      })
      .join("");

    const topArch = archStats[0];
    const pct = (a) => (a.share >= 10 || a.share === 0 ? a.share.toFixed(0) : a.share.toFixed(1));
    const centre = topArch
      ? `<span class="lb-donut-pct">${pct(topArch)}<small>%</small></span>
         <span class="lb-donut-name">${esc(topArch.name)}</span>
         <span class="lb-donut-count">${topArch.count} / ${total} ${esc(tr("lb.entries", "entries"))}</span>`
      : `<span class="lb-donut-pct">—</span>`;
    const keys = archStats
      .map((a) => `<template data-arch-centre="${esc(a.name)}" data-pct="${pct(a)}" data-count="${a.count}"></template>`)
      .join("");

    return `
      <div class="lb-donut" data-total="${total}" data-runs-label="${esc(tr("lb.entries", "entries"))}" data-default-arch="${esc(topArch ? topArch.name : "")}">
        <svg class="lb-donut-svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="Archetype share">
          <circle class="lb-donut-track" cx="${cx}" cy="${cy}" r="${(rOut + rIn) / 2}" fill="none" stroke-width="${rOut - rIn}" />
          <g class="lb-donut-ring">${slices}</g>
        </svg>
        <div class="lb-donut-centre" aria-hidden="true">${centre}</div>
        ${keys}
      </div>`;
  }

  // 2. SVG Score Distribution Histogram (inspired by uma.moe's Matching field)
  function renderScoreHistogramSvg(entries) {
    if (!entries.length) return "";
    const scores = entries.map((e) => Number(e.score || 0));
    const minS = Math.min(...scores);
    const maxS = Math.max(...scores);
    const span = Math.max(1, maxS - minS);
    const binCount = 12;
    const bins = Array.from({ length: binCount }, (_, i) => ({
      lo: minS + (span * i) / binCount,
      hi: minS + (span * (i + 1)) / binCount,
      count: 0,
      entries: [],
    }));
    for (const e of entries) {
      const s = Number(e.score || 0);
      const idx = Math.min(binCount - 1, Math.floor(((s - minS) / span) * binCount));
      bins[idx].count++;
      bins[idx].entries.push(e);
    }
    const maxCnt = Math.max(...bins.map((b) => b.count), 1);
    const median = scores[Math.floor(scores.length / 2)] || 0;
    const top10 = scores[Math.min(9, scores.length - 1)] || 0;

    const W = 340;
    const H = 136;
    const padL = 8;
    const padR = 8;
    const padT = 16;
    const padB = 22;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const barGap = 3;
    const barW = (plotW - barGap * (binCount - 1)) / binCount;

    const xOfScore = (s) => padL + ((s - minS) / span) * plotW;
    const medX = xOfScore(median);
    const top10X = xOfScore(top10);

    const bars = bins
      .map((b, i) => {
        const h = (b.count / maxCnt) * plotH;
        const x = padL + i * (barW + barGap);
        const y = padT + plotH - h;
        const mid = (b.lo + b.hi) / 2;
        const fill = mid >= top10 ? "#E09532" : mid >= median ? "#B89B62" : "rgba(255,255,255,0.16)";
        const pct = ((b.count / entries.length) * 100).toFixed(1);
        let archDistHtml = "";
        let avgP = "—";
        let avgR = "—";
        let repHeroes = [];
        if (b.entries.length) {
          const archCnt = new Map();
          const compCnt = new Map();
          let pSum = 0;
          let rSum = 0;
          for (const e of b.entries) {
            const a = classifyRunArchetype(e);
            archCnt.set(a, (archCnt.get(a) || 0) + 1);
            const ck = compKeyOf(e);
            compCnt.set(ck, { count: (compCnt.get(ck)?.count || 0) + 1, entry: e });
            pSum += totalPortrayOf(e);
            rSum += Number(e.roundCount || 0);
          }
          const archBreakdown = [...archCnt.entries()].sort((x, y) => y[1] - x[1]);
          archDistHtml = `<div class="lb-tip-section">
            <div class="lb-tip-section-title">${esc(tr("lb.archDistribution", "Archetype Distribution"))}</div>
            <div class="lb-tip-rows">${archBreakdown
              .map(([archName, cnt]) => {
                const apct = Math.round((cnt / b.entries.length) * 100);
                return `<div class="lb-tip-row"><span class="lb-tip-k"><span class="lb-arch-dot-inline" style="background:${archetypeColor(archName)};"></span>${esc(archName)}</span><span class="lb-tip-v">${cnt} (${apct}%)</span></div>`;
              })
              .join("")}</div>
          </div>`;
          avgP = `P${(pSum / b.entries.length).toFixed(1)}`;
          avgR = `${(rSum / b.entries.length).toFixed(1)} ${tr("lb.colRounds", "Rounds")}`;
          const bestComp = [...compCnt.values()].sort((x, y) => y.count - x.count)[0];
          if (bestComp && bestComp.entry) repHeroes = (bestComp.entry.heroGroup || []).map(resolveHero);
        }
        const tipHtml = `<div class="lb-tip-head">${formatScoreCompact(b.lo)} – ${formatScoreCompact(b.hi)}</div>${renderTipRows([
          [tr("lb.kpiEntries", "Entries"), `${b.count} (${pct}%)`, "is-accent"],
          ["Avg Portray", avgP],
          [tr("lb.colRounds", "Avg Rounds"), avgR],
        ])}${archDistHtml}${renderTipTeamHtml(repHeroes)}`;
        return `<rect class="lb-svg-tip lb-hist-bar" style="--i:${i};" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(2, h).toFixed(1)}" rx="2" fill="${fill}" data-tip-html="${esc(tipHtml)}"></rect>`;
      })
      .join("");

    return `
      <svg class="lb-hist-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Score distribution">
        ${bars}
        <line x1="${medX.toFixed(1)}" y1="${padT}" x2="${medX.toFixed(1)}" y2="${padT + plotH}" stroke="#E6D9A6" stroke-width="1.2" stroke-dasharray="3 2" />
        <text x="${Math.min(W - 26, Math.max(26, medX)).toFixed(1)}" y="${padT - 4}" text-anchor="middle" fill="#E6D9A6" font-size="9">Med ${formatScoreCompact(median)}</text>
        <line x1="${top10X.toFixed(1)}" y1="${padT}" x2="${top10X.toFixed(1)}" y2="${padT + plotH}" stroke="#ED7D31" stroke-width="1.2" stroke-dasharray="3 2" />
        <text x="${padL}" y="${H - 5}" text-anchor="start" fill="#8f8a83" font-size="9">${formatScoreCompact(minS)}</text>
        <text x="${W - padR}" y="${H - 5}" text-anchor="end" fill="#8f8a83" font-size="9">${formatScoreCompact(maxS)}</text>
      </svg>`;
  }

  function renderTipTeamHtml(heroes) {
    if (!heroes || !heroes.length) return "";
    return `<div class="lb-tip-team-icons">${heroes
      .map((h) => {
        const col = RARITY_LINE_COLOR[h.star] || "#9A9A98";
        return `<span class="lb-tip-hero" style="--tile-rarity:${col};"><img src="${esc(h.avatar)}" alt="${esc(h.name)}" /><span>P${h.portray}</span></span>`;
      })
      .join("")}</div>`;
  }

  // 3. SVG Scatter Plot: Score vs. Total Team Portray (taller + rich team tooltip)
  function renderScorePortrayScatterSvg(entries) {
    if (!entries.length) return "";
    const pts = entries.map((e) => {
      const heroes = (e.heroGroup || []).map(resolveHero);
      return {
        p: totalPortrayOf(e),
        score: Number(e.score || 0),
        arch: classifyRunArchetype(e),
        rank: e.ranking,
        nick: e.nickname || "—",
        rounds: e.roundCount,
        heroes,
      };
    });
    const maxP = Math.max(15, ...pts.map((d) => d.p));
    const minS = Math.min(...pts.map((d) => d.score)) * 0.95;
    const maxS = Math.max(...pts.map((d) => d.score)) * 1.02;
    const spanS = Math.max(1, maxS - minS);

    const W = 560;
    const H = 265;
    const padL = 52;
    const padR = 16;
    const padT = 16;
    const padB = 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const xOf = (p) => padL + (p / maxP) * plotW;
    const yOf = (s) => padT + plotH - ((s - minS) / spanS) * plotH;

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const val = minS + spanS * f;
      const y = yOf(val);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="3 3" />
        <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="#8f8a83" font-size="10">${formatScoreCompact(val)}</text>`;
    });

    const xTicks = [0, 5, 10, 15, 20].filter((p) => p <= maxP).map((p) => {
      const x = xOf(p);
      return `
        <line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.05)" />
        <text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#8f8a83" font-size="10">P${p}</text>`;
    });

    const circles = pts
      .map((d, i) => {
        const jitter = (((i * 37) % 11) - 5) * 0.75;
        const cx = Math.max(padL + 4, Math.min(W - padR - 4, xOf(d.p) + jitter));
        const cy = yOf(d.score);
        const col = archetypeColor(d.arch);
        const tipHtml = `<div class="lb-tip-head">#${d.rank} ${esc(d.nick)}</div>${renderTipRows([
          [tr("lb.colScore", "Score"), formatScore(d.score), "is-accent"],
          ["Archetype", `<span class="lb-arch-dot-inline" style="background:${col};"></span>${esc(d.arch)}`],
          ["Total Portray", `P${d.p}`],
          [tr("lb.colRounds", "Rounds"), `${d.rounds} ${tr("lb.colRounds", "Rounds")}`],
        ])}${renderTipTeamHtml(d.heroes)}`;
        return `<circle class="lb-svg-tip lb-scatter-dot" style="--i:${i % 24};" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" fill="${col}" fill-opacity="0.84" stroke="rgba(17,17,17,0.75)" stroke-width="0.9" data-tip-html="${esc(tipHtml)}"></circle>`;
      })
      .join("");

    return `
      <svg class="lb-scatter-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Score vs Total Portray">
        ${yTicks.join("")}
        ${xTicks.join("")}
        ${circles}
      </svg>`;
  }

  // 4. SVG Season Score Progression Line Chart (taller + rich daily top run tooltip)
  function renderScoreTimelineSvg(entries) {
    const byDate = new Map();
    for (const e of entries) {
      const day = (e.scoreTime || "").slice(0, 10);
      if (!day || day.length !== 10) continue;
      let d = byDate.get(day);
      if (!d) {
        d = { day, maxScore: 0, count: 0, bestEntry: null };
        byDate.set(day, d);
      }
      d.count++;
      if (Number(e.score || 0) >= d.maxScore) {
        d.maxScore = Number(e.score || 0);
        d.bestEntry = e;
      }
    }
    const points = [...byDate.values()].sort((a, b) => a.day.localeCompare(b.day));
    if (points.length < 2) {
      return `<div class="lb-muted">${esc(tr("lb.notEnoughTimeline", "Not enough date points yet."))}</div>`;
    }
    let runningPeak = 0;
    points.forEach((p) => {
      if (p.maxScore > runningPeak) runningPeak = p.maxScore;
      p.runningPeak = runningPeak;
    });

    const W = 560;
    const H = 265;
    const padL = 52;
    const padR = 16;
    const padT = 16;
    const padB = 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const maxY = Math.max(...points.map((p) => p.runningPeak), 1);
    const minY = Math.min(...points.map((p) => p.maxScore)) * 0.9;
    const spanY = Math.max(1, maxY - minY);

    const xOf = (i) => padL + (i / (points.length - 1)) * plotW;
    const yOf = (val) => padT + plotH - ((val - minY) / spanY) * plotH;

    const peakLine = points.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.runningPeak).toFixed(1)}`).join(" ");
    const peakArea = `${padL},${padT + plotH} ${peakLine} ${xOf(points.length - 1).toFixed(1)},${padT + plotH}`;
    const dailyDots = points
      .map((p, i) => {
        const be = p.bestEntry;
        const heroes = be ? (be.heroGroup || []).map(resolveHero) : [];
        const nick = be?.nickname || "—";
        const tipHtml = `<div class="lb-tip-head">${esc(p.day)}</div>${renderTipRows([
          ["Daily High", formatScore(p.maxScore), "is-accent"],
          ["Running Peak", formatScore(p.runningPeak)],
          [tr("lb.colPlayer", "Player"), esc(nick)],
          [tr("lb.kpiEntries", "Runs"), `${p.count}`],
        ])}${renderTipTeamHtml(heroes)}`;
        return `<circle class="lb-svg-tip lb-scatter-dot" style="--i:${i};" cx="${xOf(i).toFixed(1)}" cy="${yOf(p.maxScore).toFixed(1)}" r="4.2" fill="#D9B66C" stroke="rgba(17,17,17,0.75)" stroke-width="0.9" data-tip-html="${esc(tipHtml)}"></circle>`;
      })
      .join("");

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
      const val = minY + spanY * frac;
      const y = yOf(val);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="3 3" />
        <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="#8f8a83" font-size="10">${formatScoreCompact(val)}</text>`;
    });

    const xIndices = [0, Math.floor((points.length - 1) / 2), points.length - 1];
    const xTicks = [...new Set(xIndices)].map((idx) => {
      const x = xOf(idx);
      return `<text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#8f8a83" font-size="10">${esc(points[idx].day.slice(5))}</text>`;
    });

    return `
      <svg class="lb-timeline-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Score progression">
        ${yTicks.join("")}
        <polygon class="lb-timeline-area" points="${peakArea}" fill="rgba(237, 125, 49, 0.12)" />
        <polyline class="lb-timeline-line" pathLength="100" points="${peakLine}" fill="none" stroke="#ED7D31" stroke-width="2" />
        ${dailyDots}
        ${xTicks.join("")}
      </svg>`;
  }

  /* ---------------- Persistent Dataset Banner ---------------- */

  function renderBanner() {
    const el = document.getElementById("lb-banner");
    if (!el) return;
    if (!LB_STATE.bosses.length) {
      el.innerHTML = "";
      return;
    }
    const boss = currentBossObj();
    const entries = currentEntries();
    const icon = findBossIcon(boss?.enBossName);
    const startDate = boss?.startTime ? boss.startTime.slice(0, 10) : "";
    const endDate = boss?.endTime ? boss.endTime.slice(0, 10) : "";
    const formattedCountdown = boss?.countDown
      ? String(boss.countDown).replace(/([a-zA-Z])(\d)/g, "$1 $2")
      : "";

    const top1 = entries[0]?.score || 0;
    const median = entries.length ? entries[Math.floor(entries.length / 2)]?.score || 0 : 0;

    const bossPills = LB_STATE.bosses
      .map((b) => {
        const active = Number(b.bossId) === Number(LB_STATE.bossId);
        const bIcon = findBossIcon(b.enBossName);
        return `
          <button type="button" class="lb-boss-pill${active ? " is-active" : ""}" data-boss-id="${b.bossId}">
            ${bIcon ? `<img src="${esc(bIcon)}" alt="" loading="lazy" />` : ""}
            <span>${esc(b.enBossName || `Boss ${b.bossId}`)}</span>
          </button>`;
      })
      .join("");

    el.innerHTML = `
      <div class="lb-card lb-banner-card">
        <div class="lb-banner-main">
          <div class="lb-banner-left">
            ${icon ? `<img src="${esc(icon)}" alt="" class="lb-banner-icon" />` : ""}
            <div class="lb-banner-title-col">
              <div class="lb-banner-kicker">
                <span>MANE'S BULLETIN</span>
                ${
                  formattedCountdown
                    ? `<span class="lb-countdown"><svg class="lb-countdown-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 4.6v3.6l2.3 1.4" stroke-linecap="round" stroke-linejoin="round" /></svg><span>${esc(tr("lb.endsIn", "Ends in"))}</span><strong>${esc(formattedCountdown)}</strong></span>`
                    : ""
                }
              </div>
              <h2 class="lb-banner-title">${esc(boss?.enBossName || "Mane's Bulletin")}</h2>
              ${startDate && endDate ? `<div class="lb-banner-dates">${esc(startDate)} → ${esc(endDate)}</div>` : ""}
            </div>
          </div>
          <div class="lb-banner-kpis">
            <div class="lb-kpi">
              <span class="lb-kpi-label">${esc(tr("lb.kpiEntries", "Entries"))}</span>
              <span class="lb-kpi-value">${entries.length || "—"}</span>
            </div>
            <div class="lb-kpi">
              <span class="lb-kpi-label">${esc(tr("lb.kpiTop1", "Top 1 Score"))}</span>
              <span class="lb-kpi-value is-accent">${top1 ? formatScoreCompact(top1) : "—"}</span>
            </div>
            <div class="lb-kpi">
              <span class="lb-kpi-label">${esc(tr("lb.kpiMedian", "Median"))}</span>
              <span class="lb-kpi-value">${median ? formatScoreCompact(median) : "—"}</span>
            </div>
          </div>
        </div>
        <div class="lb-banner-foot">
          <div class="lb-boss-strip" role="tablist" aria-label="Bosses">${bossPills}</div>
          <div class="lb-banner-actions">
            <div class="lb-bracket-group" role="tablist" aria-label="Bracket">
              <button type="button" class="lb-bracket-btn${LB_STATE.rankType === 0 ? " is-active" : ""}" data-rank-type="0">${esc(tr("lb.bracketHigh", "High Score"))}</button>
              <button type="button" class="lb-bracket-btn${LB_STATE.rankType === 1 ? " is-active" : ""}" data-rank-type="1">${esc(tr("lb.bracketRestricted", "Restricted"))}</button>
            </div>
            <button type="button" class="lb-ghost-btn" id="lb-btn-refresh">${esc(tr("lb.refresh", "Refresh"))}</button>
            <a class="lb-ghost-btn" href="https://reverse1999.bluepoch.com/event/discordleaderboard/" target="_blank" rel="noopener noreferrer">${esc(tr("lb.officialPage", "Official Site"))} ↗</a>
          </div>
        </div>
      </div>`;
  }

  /* ---------------- Tab 1: Overview (Archetypes + Multi-Graph Bento) ---------------- */

  function renderOverviewTab(entries) {
    const archStats = computeArchetypeStats(entries);
    const charStats = computeCharacterStats(entries);
    const bestP0 = entries.find((e) => totalPortrayOf(e) === 0);

    // Card 1: Common Archetype Comps (Donut + ultra-clean uma.moe-style bar rows)
    const archRowsHtml = archStats
      .slice(0, 6)
      .map((a) => {
        const tipHtml = `<div class="lb-tip-head"><span class="lb-arch-dot-inline" style="background:${a.color};"></span>${esc(a.name)}</div>${renderTipRows([
          [tr("lb.colUsage", "Share"), `${a.share.toFixed(1)}% (${a.count})`, "is-accent"],
          [tr("lb.colPeak", "Peak"), formatScore(a.peakScore)],
          [tr("lb.colAvgScore", "Avg"), formatScore(a.avgScore)],
          [tr("lb.bestRank", "Best"), `#${a.bestRank}`],
          ["Avg Portray", `P${a.avgPortray}`],
        ])}`;
        return `
        <button type="button" class="lb-arch-row" data-jump-arch="${esc(a.name)}" data-arch-key="${esc(a.name)}" data-tip-html="${esc(tipHtml)}">
          <div class="lb-arch-row-top">
            <span class="lb-arch-name"><span class="lb-arch-dot" style="background:${a.color};"></span><span class="lb-arch-name-text">${esc(a.name)}</span></span>
            <span class="lb-arch-figs"><span class="lb-arch-count">${a.count}</span><span class="lb-ov-pct">${a.share.toFixed(1)}%</span></span>
          </div>
          <div class="lb-arch-bar-track"><span class="lb-arch-bar-fill" style="width:${Math.max(2, Math.min(100, a.share)).toFixed(1)}%; background:${a.color};"></span></div>
        </button>`;
      })
      .join("");

    // Card 2: Most Used Characters — Proportional Statistics-style bars with rich hover tooltip
    const topCharsHtml = charStats
      .slice(0, 6)
      .map((s) => {
        const col = archetypeColor(s.arch);
        const tipHtml = `<div class="lb-tip-head"><img src="${esc(s.avatar)}" alt="" class="lb-tip-avatar" /><span>${esc(s.name)}</span></div>${renderTipRows([
          ["Archetype", `<span class="lb-arch-dot-inline" style="background:${col};"></span>${esc(s.arch)}`],
          [tr("lb.colPickRate", "Pick Rate"), `${s.pickRate.toFixed(1)}%`, "is-accent"],
          [tr("lb.colTop10", "Top 10"), `${s.top10Rate.toFixed(0)}%`],
          [tr("lb.colPeak", "Peak"), formatScore(s.peakScore)],
          [tr("lb.colPeakP0", "Peak P0"), s.peakP0Score ? formatScoreCompact(s.peakP0Score) : "—"],
          ["Avg Portray", `P${s.avgPortray}`],
          ["P0 Share", `${s.p0Rate.toFixed(0)}%`],
        ])}`;
        return `
          <button type="button" class="lb-ov-char-row" data-inspect-hero="${s.id}" data-tip-html="${esc(tipHtml)}">
            <img src="${esc(s.avatar)}" alt="${esc(s.name)}" class="lb-ov-avatar" loading="lazy" />
            <div class="lb-ov-char-main">
              <div class="lb-ov-char-top">
                <span class="lb-ov-name">${esc(s.name)} <span class="lb-arch-micro" style="color:${col};">${esc(s.arch)}</span></span>
                <span class="lb-ov-pct">${s.pickRate.toFixed(1)}%</span>
              </div>
              <div class="stat-bar lb-stat-bar"><span class="stat-bar-fill" style="width:${Math.min(100, s.pickRate).toFixed(1)}%; background:${col};"></span></div>
              <div class="lb-ov-char-foot">
                <span>${s.count}/${entries.length}</span>
                <span>Avg P${s.avgPortray}${s.p0Rate > 0 ? `, P0 ${s.p0Rate.toFixed(0)}%` : ""}</span>
              </div>
            </div>
          </button>`;
      })
      .join("");

    // Card 3: Score Distribution Histogram + Key Cutoffs & Bracket Summary
    const top1 = entries[0]?.score || 0;
    const top10 = entries[Math.min(9, entries.length - 1)]?.score || 0;
    const top25 = entries[Math.min(24, entries.length - 1)]?.score || 0;
    const top50 = entries[Math.min(49, entries.length - 1)]?.score || 0;
    const top100 = entries[Math.min(99, entries.length - 1)]?.score || 0;
    const cutoff = entries[entries.length - 1]?.score || 0;
    const avgScoreAll = Math.round(entries.reduce((s, e) => s + Number(e.score || 0), 0) / Math.max(1, entries.length));
    const avgPortrayAll = (entries.reduce((s, e) => s + totalPortrayOf(e), 0) / Math.max(1, entries.length)).toFixed(1);
    const minPortrayEntry = entries.reduce((best, e) => (!best || totalPortrayOf(e) < totalPortrayOf(best) ? e : best), null);
    const roundCounts = new Map();
    for (const e of entries) {
      const r = Number(e.roundCount || 0);
      roundCounts.set(r, (roundCounts.get(r) || 0) + 1);
    }
    const topRoundEntry = [...roundCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    const commonRoundText = topRoundEntry
      ? `${topRoundEntry[0]} ${tr("lb.colRounds", "Rounds")} (${Math.round((topRoundEntry[1] / entries.length) * 100)}%)`
      : "—";

    // Row 3: Top 5 Runs (same aligned editorial layout as Team Comps + Date)
    const top5Html = entries.slice(0, 5).map(renderRunRowHtml).join("");

    // Legend for scatter plot
    const scatterLegend = archStats
      .slice(0, 6)
      .map((a) => `<span class="lb-legend-item"><span class="lb-arch-dot-inline" style="background:${a.color};"></span>${esc(a.name)}</span>`)
      .join("");

    return `
      <div class="lb-bento-3">
        <section class="lb-card">
          <div class="lb-card-head">
            <div>
              <h3 class="lb-card-title">${esc(tr("lb.ovArchetypes", "Common Archetype Comps"))}</h3>
              <span class="lb-card-sub">${archStats.length} ${esc(tr("lb.archetypesDetected", "archetypes in bracket"))}</span>
            </div>
            <button type="button" class="lb-jump-btn" data-jump-tab="comps">${esc(tr("lb.allComps", "All"))} →</button>
          </div>
          <div class="lb-arch-body">
            <div class="lb-donut-wrap">${renderArchetypeDonutSvg(archStats, entries.length)}</div>
            <div class="lb-arch-legend">
              <div class="lb-arch-col-head">
                <span>${esc(tr("lb.archetype", "Archetype"))}</span>
                <span class="lb-arch-figs"><span class="lb-arch-count">${esc(tr("lb.entries", "entries"))}</span><span>%</span></span>
              </div>
              <div class="lb-arch-list">${archRowsHtml}</div>
            </div>
          </div>
        </section>

        <section class="lb-card">
          <div class="lb-card-head">
            <div>
              <h3 class="lb-card-title">${esc(tr("lb.ovTopChars", "Most Used Characters"))}</h3>
              <span class="lb-card-sub">${esc(tr("lb.ovCharBarHint", "Bar length = Pick Rate, Color = Archetype"))}</span>
            </div>
            <button type="button" class="lb-jump-btn" data-jump-tab="characters">${esc(tr("lb.allCharacters", "All"))} →</button>
          </div>
          <div class="lb-ov-list">${topCharsHtml}</div>
        </section>

        <section class="lb-card">
          <div class="lb-card-head">
            <div>
              <h3 class="lb-card-title">${esc(tr("lb.scoreDistTitle", "Score Distribution"))}</h3>
              <span class="lb-card-sub">${bestP0 ? `${esc(tr("lb.kpiBestP0", "Best Full P0"))}: ${formatScoreCompact(bestP0.score)} (#${bestP0.ranking})` : esc(tr("lb.noFullP0", "No Full P0 in bracket"))}</span>
            </div>
            <button type="button" class="lb-jump-btn" data-jump-tab="rankings">${esc(tr("lb.tab.rankings", "Rankings"))} →</button>
          </div>
          ${renderScoreHistogramSvg(entries)}
          <div class="lb-hist-kpis">
            <div class="lb-hist-kpi"><span>Top 1</span><strong>${formatScoreCompact(top1)}</strong></div>
            <div class="lb-hist-kpi"><span>Top 10</span><strong>${formatScoreCompact(top10)}</strong></div>
            <div class="lb-hist-kpi"><span>Top ${entries.length}</span><strong>${formatScoreCompact(cutoff)}</strong></div>
          </div>
          <div class="lb-dist-extra">
            <div class="lb-dist-row"><span>Top 25</span><strong>${formatScore(top25)}</strong></div>
            <div class="lb-dist-row"><span>Top 50</span><strong>${formatScore(top50)}</strong></div>
            ${entries.length >= 100 ? `<div class="lb-dist-row"><span>Top 100</span><strong>${formatScore(top100)}</strong></div>` : ""}
            <div class="lb-dist-row"><span>${esc(tr("lb.colAvgScore", "Avg Score"))}</span><strong>${formatScore(avgScoreAll)}</strong></div>
            <div class="lb-dist-row"><span>${esc(tr("lb.avgTeamPortray", "Avg Team Portray"))}</span><strong>P${avgPortrayAll}</strong></div>
            <div class="lb-dist-row"><span>${esc(tr("lb.lowestPortray", "Lowest Portray"))}</span><strong>${minPortrayEntry ? `P${totalPortrayOf(minPortrayEntry)} (${formatScoreCompact(minPortrayEntry.score)})` : "—"}</strong></div>
            <div class="lb-dist-row"><span>${esc(tr("lb.commonPace", "Common Pace"))}</span><strong>${esc(commonRoundText)}</strong></div>
          </div>
        </section>
      </div>

      <div class="lb-bento-2">
        <section class="lb-card">
          <div class="lb-card-head">
            <div>
              <h3 class="lb-card-title">${esc(tr("lb.scatterTitle", "Score vs. Team Portray"))}</h3>
              <span class="lb-card-sub">${esc(tr("lb.scatterSub", "Hover any dot to inspect player, archetype & score"))}</span>
            </div>
          </div>
          ${renderScorePortrayScatterSvg(entries)}
          <div class="lb-legend-row">${scatterLegend}</div>
        </section>

        <section class="lb-card">
          <div class="lb-card-head">
            <div>
              <h3 class="lb-card-title">${esc(tr("lb.timelineTitle", "Season Score Progression"))}</h3>
              <span class="lb-card-sub">${esc(tr("lb.timelineLegend", "Line: running peak, Dots: daily high"))}</span>
            </div>
          </div>
          ${renderScoreTimelineSvg(entries)}
        </section>
      </div>

      <section class="lb-card">
        <div class="lb-card-head">
          <h3 class="lb-card-title">${esc(tr("lb.top5Runs", "Top 5 Runs"))}</h3>
          <button type="button" class="lb-jump-btn" data-jump-tab="rankings">${esc(tr("lb.fullRankings", "Full rankings"))} →</button>
        </div>
        ${renderRunListHeadHtml()}
        <div class="lb-comp-list">${top5Html}</div>
      </section>`;
  }

  // 5. SVG Character Avatar Bubble Scatter (transparent backdrop, crisp sizing, collision separation)
  function renderCharAvatarScatterCard(allStats, entries, selectedId) {
    if (!allStats.length) return "";
    const archList = [...new Set(allStats.map((s) => s.arch))];
    const visible = allStats.filter((s) => !LB_STATE.scatterHiddenArchs.has(s.arch));

    const W = 720;
    const H = 325;
    const padL = 56;
    const padR = 34;
    const padT = 26;
    const padB = 44;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const scores = allStats.map((s) => s.avgScore);
    const minS = Math.min(...scores) * 0.94;
    const maxS = Math.max(...scores) * 1.04;
    const spanS = Math.max(1, maxS - minS);

    const avgPAll = allStats.reduce((sum, s) => sum + Number(s.avgPortray || 0), 0) / Math.max(1, allStats.length);
    const medianScore = entries.length ? Number(entries[Math.floor(entries.length / 2)]?.score || 0) : (minS + maxS) / 2;

    const zoom = LB_STATE.scatterZoom || 1;
    const cxMid = padL + plotW / 2;
    const cyMid = padT + plotH / 2;
    const applyZoomX = (x) => cxMid + (x - cxMid) * zoom;
    const applyZoomY = (y) => cyMid + (y - cyMid) * zoom;

    const xOf = (p) => applyZoomX(padL + (Math.max(0, Math.min(5, Number(p))) / 5) * plotW);
    const yOf = (s) => applyZoomY(padT + plotH - ((s - minS) / spanS) * plotH);

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const val = minS + spanS * f;
      const y = yOf(val);
      if (y < padT - 4 || y > H - padB + 4) return "";
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,0.05)" />
        <text x="${padL - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="#8f8a83" font-size="10">${formatScoreCompact(val)}</text>`;
    });

    const xTicks = [0, 1, 2, 3, 4, 5].map((p) => {
      const x = xOf(p);
      if (x < padL - 4 || x > W - padR + 4) return "";
      return `
        <line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.04)" />
        <text x="${x.toFixed(1)}" y="${H - 22}" text-anchor="middle" fill="#8f8a83" font-size="10">P${p}</text>`;
    });

    const crossX = xOf(avgPAll);
    const crossY = yOf(medianScore);

    // Compute node positions with gentle collision separation so stacked P5 avatars remain individually visible
    const nodes = visible.map((s) => {
      const r = Math.round(11 + Math.sqrt(Math.min(100, s.pickRate)) * 0.85);
      const tx = xOf(Number(s.avgPortray));
      const ty = yOf(s.avgScore);
      return { s, r, x: tx, y: ty, tx, ty };
    });

    for (let iter = 0; iter < 14; iter++) {
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dist = Math.hypot(dx, dy);
          const minDist = a.r + b.r + 3;
          if (dist < minDist) {
            if (dist < 0.01) {
              dx = (j % 2 === 0 ? -1 : 1) * 0.6;
              dy = (i % 2 === 0 ? -1 : 1) * 0.8;
              dist = Math.hypot(dx, dy);
            }
            const push = (minDist - dist) * 0.48;
            const nx = dx / dist;
            const ny = dy / dist;
            a.x -= nx * push;
            a.y -= ny * push;
            b.x += nx * push;
            b.y += ny * push;
          }
        }
      }
      // Keep inside plot bounds
      for (const n of nodes) {
        n.x = Math.max(padL + n.r + 2, Math.min(W - padR - n.r - 2, n.x));
        n.y = Math.max(padT + n.r + 2, Math.min(padT + plotH - n.r - 2, n.y));
      }
    }

    // Draw smaller bubbles first, selected bubble on top
    nodes.sort((a, b) => {
      if (a.s.id === selectedId) return 1;
      if (b.s.id === selectedId) return -1;
      return a.s.pickRate - b.s.pickRate;
    });

    const defsHtml = nodes
      .map(
        ({ s, r, x, y }) =>
          `<clipPath id="lb-av-clip-${s.id}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" /></clipPath>`,
      )
      .join("");

    const nodesHtml = nodes
      .map(({ s, r, x, y, tx, ty }, idx) => {
        const col = archetypeColor(s.arch);
        const isSel = s.id === selectedId;
        const moved = Math.hypot(x - tx, y - ty) > 6;
        const tipHtml = `<div class="lb-tip-head"><img src="${esc(s.avatar)}" alt="" class="lb-tip-avatar" /><span>${esc(s.name)}</span></div>${renderTipRows([
          ["Archetype", `<span class="lb-arch-dot-inline" style="background:${col};"></span>${esc(s.arch)}`],
          [tr("lb.colPickRate", "Pick Rate"), `${s.pickRate.toFixed(1)}% (${s.count}×)`, "is-accent"],
          [tr("lb.colAvgScore", "Avg Score"), formatScore(s.avgScore)],
          [tr("lb.colPeak", "Peak Score"), formatScore(s.peakScore)],
          ["Avg Portray", `P${s.avgPortray}`],
          [tr("lb.colPeakP0", "Peak P0"), s.peakP0Score ? formatScoreCompact(s.peakP0Score) : "—"],
        ])}`;
        const cx = x.toFixed(1);
        const cy = y.toFixed(1);
        return `
          <g class="lb-av-node${isSel ? " is-selected" : ""}" style="--i:${idx};" data-select-hero="${s.id}" data-tip-html="${esc(tipHtml)}">
            ${moved ? `<line x1="${tx.toFixed(1)}" y1="${ty.toFixed(1)}" x2="${cx}" y2="${cy}" stroke="${col}" stroke-opacity="0.32" stroke-width="1" />` : ""}
            <g class="lb-av-bubble" style="transform-origin:${cx}px ${cy}px;">
              <image href="${esc(s.avatar)}" x="${(x - r).toFixed(1)}" y="${(y - r).toFixed(1)}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMin slice" clip-path="url(#lb-av-clip-${s.id})" />
              <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${isSel ? "#DFDBD5" : col}" stroke-width="${isSel ? 2.4 : 1.8}" />
              ${isSel ? `<circle class="lb-av-halo" cx="${cx}" cy="${cy}" r="${r + 3.5}" fill="none" stroke="rgba(223,219,213,0.52)" stroke-width="1.2" />` : ""}
            </g>
            ${
              isSel
                ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#DFDBD5" stroke-width="1.6" pointer-events="none">
                    <animate attributeName="r" from="${r}" to="${(r + 12).toFixed(1)}" dur="0.42s" fill="freeze" calcMode="spline" keySplines="0.16 1 0.3 1" />
                    <animate attributeName="opacity" from="0.8" to="0" dur="0.42s" fill="freeze" />
                  </circle>`
                : ""
            }
          </g>`;
      })
      .join("");

    const archFiltersHtml = archList
      .map((a) => {
        const on = !LB_STATE.scatterHiddenArchs.has(a);
        const col = archetypeColor(a);
        return `
          <button type="button" class="lb-sc-arch-toggle${on ? " is-on" : ""}" data-toggle-scatter-arch="${esc(a)}">
            <span class="lb-sc-check" style="${on ? `background:${col}; border-color:${col};` : ""}"></span>
            <span>${esc(a)}</span>
          </button>`;
      })
      .join("");

    return `
      <section class="lb-card lb-av-scatter-card">
        <div class="lb-card-head lb-av-scatter-head">
          <div>
            <h3 class="lb-card-title">${esc(tr("lb.charScatterTitle", "Avg Portray vs. Avg Score"))}</h3>
            <span class="lb-card-sub">${esc(tr("lb.charScatterSub", "Bubble size = Pick Rate, Click any character to inspect"))}</span>
          </div>
          <div class="lb-zoom-controls">
            <button type="button" class="lb-zoom-btn" data-scatter-zoom="out" aria-label="Zoom out">−</button>
            <span class="lb-zoom-val">${zoom.toFixed(1)}×</span>
            <button type="button" class="lb-zoom-btn" data-scatter-zoom="in" aria-label="Zoom in">+</button>
            <button type="button" class="lb-zoom-btn" data-scatter-zoom="reset" title="Reset">↺</button>
          </div>
        </div>
        <div class="lb-sc-arch-bar">${archFiltersHtml}</div>
        <svg class="lb-av-scatter-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Character scatter plot">
          <defs>
            <clipPath id="lb-av-plot-clip"><rect x="${padL}" y="${padT - 12}" width="${plotW + 12}" height="${plotH + 24}" /></clipPath>
            ${defsHtml}
          </defs>
          ${yTicks.join("")}
          ${xTicks.join("")}
          <g clip-path="url(#lb-av-plot-clip)">
            <line x1="${crossX.toFixed(1)}" y1="${padT}" x2="${crossX.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.14)" stroke-dasharray="4 4" />
            <text x="${(crossX + 6).toFixed(1)}" y="${padT + 11}" fill="#8f8a83" font-size="9.5">Avg P${avgPAll.toFixed(1)}</text>
            <line x1="${padL}" y1="${crossY.toFixed(1)}" x2="${W - padR}" y2="${crossY.toFixed(1)}" stroke="rgba(255,255,255,0.14)" stroke-dasharray="4 4" />
            <text x="${W - padR - 4}" y="${(crossY - 5).toFixed(1)}" text-anchor="end" fill="#8f8a83" font-size="9.5">Median ${formatScoreCompact(medianScore)}</text>
            ${nodesHtml}
          </g>
          <text x="${padL + plotW / 2}" y="${H - 5}" text-anchor="middle" fill="#8f8a83" font-size="10">${esc(tr("lb.avgPortray", "Avg Portray"))}</text>
        </svg>
      </section>`;
  }

  /* ---------------- Tab 2: Characters (Master-Detail) ---------------- */

  function renderCharactersTab(entries) {
    const q = LB_STATE.search.trim().toLowerCase();
    const allStats = computeCharacterStats(entries);
    const lowStarPicks = allStats.filter((s) => s.star <= 5);

    const basePool = LB_STATE.charSort === "peakP0"
      ? allStats.filter((s) => s.portrays[0] > 0 && s.peakP0Score > 0)
      : allStats;

    const sorted = [...basePool].sort((a, b) => {
      if (LB_STATE.charSort === "peakP0") return b.peakP0Score - a.peakP0Score || b.portrays[0] - a.portrays[0];
      if (LB_STATE.charSort === "avgScore") return b.avgScore - a.avgScore || b.count - a.count;
      return b.count - a.count || b.peakScore - a.peakScore;
    });

    const filtered = q
      ? sorted.filter((s) => s.name.toLowerCase().includes(q) || s.canonical.toLowerCase().includes(q) || s.arch.toLowerCase().includes(q))
      : sorted;

    if (!LB_STATE.selectedHeroId || !filtered.some((s) => s.id === LB_STATE.selectedHeroId)) {
      LB_STATE.selectedHeroId = filtered[0]?.id || null;
    }
    const sel = filtered.find((s) => s.id === LB_STATE.selectedHeroId) || filtered[0] || null;

    const listRowsHtml = filtered.length
      ? filtered
          .map((s) => {
            const active = sel && s.id === sel.id;
            const col = archetypeColor(s.arch);
            return `
              <button type="button" class="lb-md-row${active ? " is-active" : ""}" data-select-hero="${s.id}">
                <img src="${esc(s.avatar)}" alt="${esc(s.name)}" class="lb-ov-avatar" loading="lazy" />
                <div class="lb-md-row-info">
                  <div class="lb-md-row-top">
                    <span class="lb-ov-name">${esc(s.name)}</span>
                    <span class="lb-ov-pct">${s.pickRate.toFixed(1)}%</span>
                  </div>
                  <div class="lb-md-row-sub">
                    <span><span class="lb-arch-dot-inline" style="background:${col};"></span>${esc(s.arch)}</span>
                    <span>Avg P${s.avgPortray}</span>
                  </div>
                  <div class="stat-bar lb-stat-bar"><span class="stat-bar-fill" style="width:${Math.min(100, s.pickRate).toFixed(1)}%; background:${col};"></span></div>
                </div>
              </button>`;
          })
          .join("")
      : `<div class="lb-empty-note">${esc(tr("lb.noMatches", "No matching characters."))}</div>`;

    let detailHtml = "";
    if (sel) {
      const selCol = archetypeColor(sel.arch);
      const portrayBars = sel.portrays
        .map((cnt, p) => {
          const pct = sel.count ? (cnt / sel.count) * 100 : 0;
          return `
            <div class="lb-pdist-row">
              <span class="lb-pdist-label">P${p}</span>
              <div class="stat-bar lb-stat-bar"><span class="stat-bar-fill" style="width:${pct.toFixed(1)}%; background:${selCol};"></span></div>
              <span class="lb-pdist-val">${pct.toFixed(0)}% <span class="lb-muted">(${cnt})</span></span>
            </div>`;
        })
        .join("");

      const targetRuns = entries.filter((e) => (e.heroGroup || []).some((h) => Number(h.heroId) === sel.id));
      const partnerMap = new Map();
      for (const run of targetRuns) {
        for (const h of run.heroGroup || []) {
          const hid = Number(h.heroId);
          if (hid === sel.id) continue;
          let rec = partnerMap.get(hid);
          if (!rec) {
            rec = { ...resolveHero(h), count: 0, peakScore: 0 };
            partnerMap.set(hid, rec);
          }
          rec.count++;
          if (Number(run.score || 0) > rec.peakScore) rec.peakScore = Number(run.score || 0);
        }
      }
      const partners = [...partnerMap.values()]
        .map((p) => ({ ...p, rate: targetRuns.length ? (p.count / targetRuns.length) * 100 : 0 }))
        .sort((a, b) => b.count - a.count || b.peakScore - a.peakScore)
        .slice(0, 6);

      const partnersHtml = partners
        .map(
          (p) => `
          <button type="button" class="lb-syn-card" data-select-hero="${p.id}">
            <img src="${esc(p.avatar)}" alt="${esc(p.name)}" class="lb-ov-avatar" loading="lazy" />
            <div class="lb-syn-info">
              <div class="lb-ov-name">${esc(p.name)}</div>
              <div class="stat-bar lb-stat-bar"><span class="stat-bar-fill" style="width:${Math.min(100, p.rate).toFixed(1)}%; background:${archetypeColor(p.arch)};"></span></div>
              <div class="lb-ov-sub"><strong>${p.rate.toFixed(0)}%</strong>, ${esc(tr("lb.peak", "Peak"))} ${formatScoreCompact(p.peakScore)}</div>
            </div>
          </button>`,
        )
        .join("");

      detailHtml = `
        <div class="lb-card lb-md-detail">
          <div class="lb-md-detail-head">
            <div class="lb-md-detail-ident">
              <img src="${esc(sel.avatar)}" alt="${esc(sel.name)}" class="lb-md-detail-avatar" />
              <div>
                <h3 class="lb-md-detail-name">${esc(sel.name)} <span class="lb-arch-pill" style="border-color:${selCol}; color:${selCol};">${esc(sel.arch)}</span></h3>
                <div class="lb-ov-sub">${esc(tr("lb.bestRank", "Best"))} #${sel.bestRank}</div>
              </div>
            </div>
            <button type="button" class="lb-jump-btn" data-filter-hero="${sel.id}">${esc(tr("lb.viewRuns", "View runs"))} →</button>
          </div>

          <div class="lb-kpi-grid-4">
            <div class="lb-kpi-tile">
              <span class="lb-kpi-label">${esc(tr("lb.colPickRate", "Pick Rate"))}</span>
              <span class="lb-kpi-value is-accent">${sel.pickRate.toFixed(1)}%</span>
              <span class="lb-ov-sub">${sel.count}×, Top 10: ${sel.top10Rate.toFixed(0)}%</span>
            </div>
            <div class="lb-kpi-tile">
              <span class="lb-kpi-label">${esc(tr("lb.colPeak", "Peak Score"))}</span>
              <span class="lb-kpi-value">${formatScoreCompact(sel.peakScore)}</span>
              <span class="lb-ov-sub">${esc(tr("lb.bestRank", "Best"))} #${sel.bestRank}</span>
            </div>
            <div class="lb-kpi-tile">
              <span class="lb-kpi-label">${esc(tr("lb.colPeakP0", "Peak P0"))}</span>
              <span class="lb-kpi-value">${sel.peakP0Score ? formatScoreCompact(sel.peakP0Score) : "—"}</span>
              <span class="lb-ov-sub">P0: ${sel.p0Rate.toFixed(0)}%</span>
            </div>
            <div class="lb-kpi-tile">
              <span class="lb-kpi-label">${esc(tr("lb.colAvgScore", "Avg Score"))}</span>
              <span class="lb-kpi-value">${formatScoreCompact(sel.avgScore)}</span>
              <span class="lb-ov-sub">Avg P${sel.avgPortray}</span>
            </div>
          </div>

          <div class="lb-md-subsection">
            <h4 class="lb-sub-heading">${esc(tr("lb.colPortraySplit", "Portrait Distribution"))}</h4>
            <div class="lb-pdist-list">${portrayBars}</div>
          </div>

          <div class="lb-md-subsection">
            <h4 class="lb-sub-heading">${esc(tr("lb.synergyTitle", "Most Common Teammates"))}</h4>
            <div class="lb-syn-grid">${partnersHtml || `<div class="lb-muted">${esc(tr("lb.noData", "No teammate data."))}</div>`}</div>
          </div>
        </div>`;
    }

    const techCard = lowStarPicks.length
      ? `
        <section class="lb-card">
          <div class="lb-card-head">
            <h3 class="lb-card-title">${esc(tr("lb.lowStarTitle", "4★ / 5★ Tech Picks"))}</h3>
            <span class="lb-card-sub">${lowStarPicks.length} ${esc(tr("lb.units", "units"))}</span>
          </div>
          <div class="lb-tech-strip">
            ${lowStarPicks
              .map(
                (s) => `
              <button type="button" class="lb-tech-chip" data-select-hero="${s.id}">
                <img src="${esc(s.avatar)}" alt="${esc(s.name)}" class="lb-ov-avatar" loading="lazy" />
                <div>
                  <div class="lb-ov-name">${esc(s.name)} <span class="lb-star-tag">✦${s.star}</span></div>
                  <div class="lb-ov-sub">#${s.bestRank}, ${s.count}× (${s.pickRate.toFixed(1)}%), ${formatScoreCompact(s.peakScore)}</div>
                </div>
              </button>`,
              )
              .join("")}
          </div>
        </section>`
      : "";

    const scatterCardHtml = renderCharAvatarScatterCard(allStats, entries, sel ? sel.id : null);

    return `
      <div class="lb-md-layout">
        <aside class="lb-card lb-md-sidebar">
          <div class="lb-card-head lb-md-head">
            <h3 class="lb-card-title">${esc(tr("lb.tab.characters", "Characters"))}</h3>
            <select id="lb-char-sort-select" class="listing-tier-select" aria-label="Sort">
              <option value="usage"${LB_STATE.charSort === "usage" ? " selected" : ""}>${esc(tr("lb.sortUsed", "Most Used"))}</option>
              <option value="peakP0"${LB_STATE.charSort === "peakP0" ? " selected" : ""}>${esc(tr("lb.colPeakP0", "Peak P0"))}</option>
              <option value="avgScore"${LB_STATE.charSort === "avgScore" ? " selected" : ""}>${esc(tr("lb.colAvgScore", "Avg Score"))}</option>
            </select>
          </div>
          <div class="lb-md-list" id="lb-md-list">${listRowsHtml}</div>
        </aside>
        <div class="lb-md-right-col">
          ${scatterCardHtml}
          ${detailHtml || `<div class="lb-card lb-empty-note">${esc(tr("lb.noMatches", "No matching characters."))}</div>`}
        </div>
      </div>
      ${techCard}`;
  }

  /* ---------------- Tab 3: Team Comps (Archetype Filter + 2-Column Cards) ---------------- */

  function renderCompsTab(entries) {
    const q = LB_STATE.search.trim().toLowerCase();
    const archStats = computeArchetypeStats(entries);
    let comps = computeTeamComps(entries);

    if (LB_STATE.archFilter !== "all") {
      comps = comps.filter((c) => c.arch === LB_STATE.archFilter);
    }
    if (q) {
      comps = comps.filter(
        (c) =>
          c.arch.toLowerCase().includes(q) ||
          c.heroes.some((h) => h.name.toLowerCase().includes(q) || h.canonical.toLowerCase().includes(q)),
      );
    }
    comps = [...comps].sort((a, b) => {
      if (LB_STATE.compSort === "peak") return b.peakScore - a.peakScore || b.count - a.count;
      if (LB_STATE.compSort === "minP") return a.minPortray - b.minPortray || b.peakScore - a.peakScore;
      return b.count - a.count || b.peakScore - a.peakScore;
    });

    const archPills = [
      `<button type="button" class="lb-pill-btn${LB_STATE.archFilter === "all" ? " is-active" : ""}" data-arch-filter="all">${esc(tr("filter.all", "All"))}</button>`,
      ...archStats.map(
        (a) =>
          `<button type="button" class="lb-pill-btn${LB_STATE.archFilter === a.name ? " is-active" : ""}" data-arch-filter="${esc(a.name)}"><span class="lb-arch-dot-inline" style="background:${a.color};"></span>${esc(a.name)} (${a.count})</button>`,
      ),
    ].join("");

    const rowsHtml = comps.length
      ? comps
          .slice(0, 40)
          .map((c, idx) => {
            const rank = idx + 1;
            const topCls = rank <= 3 ? ` is-top-${rank}` : "";
            const tipHtml = `<div class="lb-tip-head"><span class="lb-arch-dot-inline" style="background:${c.archColor};"></span>${esc(c.arch)}, #${rank}</div>${renderTipRows([
              [tr("lb.colUsage", "Usage"), `${c.usageRate.toFixed(1)}% (${c.count}×)`, "is-accent"],
              [tr("lb.colPeak", "Peak"), formatScore(c.peakScore)],
              [tr("lb.colAvgScore", "Avg"), formatScore(c.avgScore)],
              [tr("lb.colRounds", "Avg Rounds"), `${c.avgRounds} ${tr("lb.colRounds", "Rounds")}`],
              [tr("lb.colMinP", "Lowest Portray"), `P${c.minPortray}`],
              [tr("lb.bestRank", "Best Rank"), `#${c.bestRank}`],
            ])}`;
            return `
              <div class="lb-comp-row${topCls}" data-tip-html="${esc(tipHtml)}">
                <span class="lb-rank-num${topCls}">${rank}</span>
                <div class="lb-comp-row-main">
                  <div class="lb-team-cards">
                    ${c.heroes.map((h) => renderHeroCard(h, { hideDetails: true, compact: true })).join("")}
                  </div>
                  <div class="lb-comp-row-meta">
                    <span class="lb-comp-arch-tag"><span class="lb-arch-dot-inline" style="background:${c.archColor};"></span>${esc(c.arch)}</span>
                    <span class="lb-comp-names">${esc(c.heroes.map((h) => h.name).join(", "))}</span>
                  </div>
                </div>
                <div class="lb-comp-row-usage">
                  <div class="lb-comp-usage-top">
                    <span class="lb-ov-pct">${c.usageRate.toFixed(1)}%</span>
                    <span class="lb-ov-sub">${c.count}×</span>
                  </div>
                  <div class="stat-bar lb-stat-bar"><span class="stat-bar-fill" style="width:${Math.min(100, c.usageRate).toFixed(1)}%; background:${c.archColor};"></span></div>
                </div>
                <div class="lb-comp-row-stat">
                  <span class="lb-comp-stat-val">${c.avgRounds} ${esc(tr("lb.colRounds", "Rounds"))}</span>
                  <span class="lb-ov-sub">Min P${c.minPortray}</span>
                </div>
                <div class="lb-comp-row-score">
                  <span class="lb-score-val">${formatScore(c.peakScore)}</span>
                  <span class="lb-ov-sub">${esc(tr("lb.colAvgScore", "Avg"))} ${formatScoreCompact(c.avgScore)}</span>
                </div>
              </div>`;
          })
          .join("")
      : `<div class="lb-empty-note">${esc(tr("lb.noMatches", "No matching team comps."))}</div>`;

    return `
      <div class="lb-card lb-toolbar-card">
        <div class="lb-pills-group">${archPills}</div>
        <div class="lb-filter-right">
          <span class="lb-ov-sub">${comps.length} ${esc(tr("lb.uniqueComps", "unique lineups"))}</span>
          <select id="lb-comp-sort-select" class="listing-tier-select" aria-label="Sort">
            <option value="usage"${LB_STATE.compSort === "usage" ? " selected" : ""}>${esc(tr("lb.sortUsed", "Most Used"))}</option>
            <option value="peak"${LB_STATE.compSort === "peak" ? " selected" : ""}>${esc(tr("lb.colPeak", "Peak Score"))}</option>
            <option value="minP"${LB_STATE.compSort === "minP" ? " selected" : ""}>${esc(tr("lb.colMinP", "Lowest P"))}</option>
          </select>
        </div>
      </div>
      <div class="lb-card lb-comp-list-card">
        <div class="lb-comp-list-head">
          <span>#</span>
          <span>${esc(tr("lb.colLineup", "Lineup"))}</span>
          <span>${esc(tr("lb.colUsage", "Usage"))}</span>
          <span class="is-center">${esc(tr("lb.colRounds", "Rounds"))}</span>
          <span class="is-right">${esc(tr("lb.colPeak", "Peak Score"))}</span>
        </div>
        <div class="lb-comp-list">${rowsHtml}</div>
      </div>`;
  }

  /* ---------------- Shared Run Row (Top 5 Runs & Rankings) ---------------- */

  const RANK_PAGE_SIZE = 50;

  function renderRunListHeadHtml() {
    return `
      <div class="lb-run-list-head">
        <span>#</span>
        <span>${esc(tr("lb.colLineup", "Lineup"))}</span>
        <span>${esc(tr("lb.colPlayer", "Player"))}</span>
        <span class="is-center">${esc(tr("lb.colDate", "Date"))}</span>
        <span class="is-center">${esc(tr("lb.colRounds", "Rounds"))}</span>
        <span class="is-right">${esc(tr("lb.colScore", "Score"))}</span>
      </div>`;
  }

  function renderRunRowHtml(e) {
    const rank = Number(e.ranking || 0);
    const topCls = rank <= 3 ? ` is-top-${rank}` : "";
    const heroes = (e.heroGroup || []).map(resolveHero);
    const arch = classifyRunArchetype(e);
    const archCol = archetypeColor(arch);
    const dateStr = e.scoreTime ? e.scoreTime.slice(0, 10) : "—";
    const tipHtml = `<div class="lb-tip-head">#${rank}, ${esc(e.nickname || "—")}</div>${renderTipRows([
      ["Archetype", `<span class="lb-arch-dot-inline" style="background:${archCol};"></span>${esc(arch)}`],
      [tr("lb.colScore", "Score"), formatScore(e.score), "is-accent"],
      [tr("lb.colRounds", "Rounds"), `${e.roundCount ?? "—"} ${tr("lb.colRounds", "Rounds")}`],
      [tr("lb.colDate", "Date"), dateStr],
    ])}${renderTipTeamHtml(heroes)}`;
    return `
      <div class="lb-run-row${topCls}" data-tip-html="${esc(tipHtml)}">
        <span class="lb-rank-num${topCls}">${rank}</span>
        <div class="lb-comp-row-main">
          <div class="lb-team-cards">
            ${heroes.map((h) => renderHeroCard(h, { hideDetails: true, compact: true })).join("")}
          </div>
          <div class="lb-comp-row-meta">
            <span class="lb-comp-arch-tag"><span class="lb-arch-dot-inline" style="background:${archCol};"></span>${esc(arch)}</span>
            <span class="lb-comp-names">${esc(heroes.map((h) => h.name).join(", "))}</span>
          </div>
        </div>
        <div class="lb-run-row-player">${esc(e.nickname || "—")}</div>
        <div class="lb-run-row-date">${esc(dateStr)}</div>
        <div class="lb-run-row-rounds">${e.roundCount ?? "—"} ${esc(tr("lb.colRounds", "Rounds"))}</div>
        <div class="lb-comp-row-score">
          <span class="lb-score-val">${formatScore(e.score)}</span>
        </div>
      </div>`;
  }

  /* ---------------- Tab 4: Rankings ---------------- */

  function renderRankingsTab(entries) {
    const q = LB_STATE.search.trim().toLowerCase();
    const filtered = entries.filter((e) => {
      if (LB_STATE.heroFilter && !(e.heroGroup || []).some((h) => Number(h.heroId) === LB_STATE.heroFilter)) return false;
      if (q) {
        const nick = String(e.nickname || "").toLowerCase();
        const arch = classifyRunArchetype(e).toLowerCase();
        const heroMatch = (e.heroGroup || []).some((h) => {
          const info = resolveHero(h);
          return info.name.toLowerCase().includes(q) || info.canonical.toLowerCase().includes(q);
        });
        if (!nick.includes(q) && !arch.includes(q) && !heroMatch) return false;
      }
      return true;
    });

    const heroFilterChip = LB_STATE.heroFilter
      ? (() => {
          const info = resolveHero({ heroId: LB_STATE.heroFilter, heroRank: 4, heroLevel: 180, duplicateCount: 0, star: 6 });
          return `<div class="lb-card lb-toolbar-card">
            <button type="button" class="lb-active-filter-chip" id="lb-clear-hero-filter">${esc(info.name)} ×</button>
            <span class="lb-ov-sub">${filtered.length} / ${entries.length}</span>
          </div>`;
        })()
      : "";

    const totalPages = Math.max(1, Math.ceil(filtered.length / RANK_PAGE_SIZE));
    const page = Math.min(Math.max(1, LB_STATE.rankPage), totalPages);
    LB_STATE.rankPage = page;
    const start = (page - 1) * RANK_PAGE_SIZE;
    const visible = filtered.slice(start, start + RANK_PAGE_SIZE);

    const rowsHtml = visible.length
      ? visible.map(renderRunRowHtml).join("")
      : `<div class="lb-empty-note">${esc(tr("lb.noMatches", "No entries match your filter."))}</div>`;

    let pagerHtml = "";
    if (totalPages > 1) {
      const pageBtns = Array.from({ length: totalPages }, (_, i) => {
        const p = i + 1;
        return `<button type="button" class="lb-page-btn${p === page ? " is-active" : ""}" data-rank-page="${p}" aria-current="${p === page ? "page" : "false"}">${p}</button>`;
      }).join("");
      const rangeEnd = Math.min(filtered.length, start + RANK_PAGE_SIZE);
      pagerHtml = `
        <div class="lb-pagination">
          <span class="lb-ov-sub">${start + 1}–${rangeEnd} / ${filtered.length}</span>
          <div class="lb-page-controls">
            <button type="button" class="lb-page-btn" data-rank-page="${page - 1}"${page <= 1 ? " disabled" : ""} aria-label="Previous page">‹</button>
            ${pageBtns}
            <button type="button" class="lb-page-btn" data-rank-page="${page + 1}"${page >= totalPages ? " disabled" : ""} aria-label="Next page">›</button>
          </div>
        </div>`;
    }

    return `
      ${heroFilterChip}
      <div class="lb-card lb-comp-list-card lb-rank-card">
        ${renderRunListHeadHtml()}
        <div class="lb-comp-list">${rowsHtml}</div>
        ${pagerHtml}
      </div>`;
  }

  /* ---------------- Render Orchestration ---------------- */

  function renderContent() {
    const content = document.getElementById("lb-content");
    if (!content) return;

    if (LB_STATE.loadingAct || LB_STATE.loadingList) {
      content.innerHTML = `<div class="lb-card lb-empty-note">${esc(tr("lb.loading", "Loading live Mane's Bulletin leaderboard..."))}</div>`;
      return;
    }

    if (LB_STATE.error) {
      content.innerHTML = `
        <div class="lb-card lb-empty-note is-error">
          <div>${esc(tr("lb.loadError", "Could not load leaderboard data."))} (${esc(LB_STATE.error)})</div>
          <button type="button" class="lb-ghost-btn" id="lb-btn-retry">${esc(tr("lb.retry", "Retry"))}</button>
        </div>`;
      return;
    }

    const entries = currentEntries();
    if (!entries.length) {
      content.innerHTML = `<div class="lb-card lb-empty-note">${esc(tr("lb.noData", "No leaderboard entries available."))}</div>`;
      return;
    }

    if (LB_STATE.subTab === "overview") content.innerHTML = renderOverviewTab(entries);
    else if (LB_STATE.subTab === "characters") {
      const prevList = document.getElementById("lb-md-list");
      const savedScroll = prevList ? prevList.scrollTop : 0;
      content.innerHTML = renderCharactersTab(entries);
      const sortSel = document.getElementById("lb-char-sort-select");
      if (sortSel) {
        sortSel.addEventListener("change", () => {
          LB_STATE.charSort = sortSel.value || "usage";
          LB_STATE.selectedHeroId = null;
          renderContent();
        });
        if (typeof window.buildSelectDropdown === "function") {
          window.buildSelectDropdown(sortSel, "");
        }
      }
      const nextList = document.getElementById("lb-md-list");
      if (nextList && savedScroll > 0) nextList.scrollTop = savedScroll;
    } else if (LB_STATE.subTab === "comps") {
      content.innerHTML = renderCompsTab(entries);
      const compSortSel = document.getElementById("lb-comp-sort-select");
      if (compSortSel) {
        compSortSel.addEventListener("change", () => {
          LB_STATE.compSort = compSortSel.value || "usage";
          renderContent();
        });
        if (typeof window.buildSelectDropdown === "function") {
          window.buildSelectDropdown(compSortSel, "");
        }
      }
    } else if (LB_STATE.subTab === "rankings") content.innerHTML = renderRankingsTab(entries);
  }

  function syncTabsUI() {
    document.querySelectorAll(".lb-tab-btn").forEach((btn) => {
      const on = btn.dataset.lbTab === LB_STATE.subTab;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-selected", String(on));
    });
    const searchInput = document.getElementById("lb-search");
    if (searchInput) {
      searchInput.style.display = LB_STATE.subTab === "overview" ? "none" : "";
    }
  }

  function renderAll() {
    syncTabsUI();
    renderBanner();
    renderContent();
  }

  function wireLeaderboard() {
    if (LB_STATE.wired) return;
    LB_STATE.wired = true;

    const root = document.getElementById("lb-view-root");
    const searchInput = document.getElementById("lb-search");
    const tipEl = document.getElementById("lb-card-tooltip");

    if (searchInput) {
      searchInput.addEventListener("input", () => {
        LB_STATE.search = searchInput.value;
        LB_STATE.rankPage = 1;
        renderContent();
      });
    }

    if (root) {
      root.addEventListener("click", (e) => {
        const tabBtn = e.target.closest(".lb-tab-btn");
        if (tabBtn) {
          const next = tabBtn.dataset.lbTab || "overview";
          if (next !== LB_STATE.subTab) {
            LB_STATE.subTab = next;
            syncLbUrl(false);
            renderAll();
          }
          return;
        }

        const jumpBtn = e.target.closest("[data-jump-tab]");
        if (jumpBtn) {
          LB_STATE.subTab = jumpBtn.dataset.jumpTab || "overview";
          syncLbUrl(false);
          renderAll();
          return;
        }

        const jumpArch = e.target.closest("[data-jump-arch]");
        if (jumpArch) {
          LB_STATE.archFilter = jumpArch.dataset.jumpArch || "all";
          LB_STATE.subTab = "comps";
          syncLbUrl(false);
          renderAll();
          return;
        }

        const archFilterBtn = e.target.closest("[data-arch-filter]");
        if (archFilterBtn) {
          LB_STATE.archFilter = archFilterBtn.dataset.archFilter || "all";
          renderContent();
          return;
        }

        const bossBtn = e.target.closest("[data-boss-id]");
        if (bossBtn) {
          const nextBoss = Number(bossBtn.dataset.bossId);
          if (nextBoss && nextBoss !== LB_STATE.bossId) {
            LB_STATE.bossId = nextBoss;
            LB_STATE.pendingBossSlug = null;
            LB_STATE.heroFilter = null;
            LB_STATE.selectedHeroId = null;
            LB_STATE.archFilter = "all";
            LB_STATE.rankPage = 1;
            syncLbUrl(false);
            fetchList(false);
          }
          return;
        }

        const bracketBtn = e.target.closest("[data-rank-type]");
        if (bracketBtn) {
          const nextType = Number(bracketBtn.dataset.rankType);
          if (nextType !== LB_STATE.rankType) {
            LB_STATE.rankType = nextType;
            LB_STATE.heroFilter = null;
            LB_STATE.selectedHeroId = null;
            LB_STATE.archFilter = "all";
            LB_STATE.rankPage = 1;
            fetchList(false);
          }
          return;
        }

        if (e.target.closest("#lb-btn-refresh") || e.target.closest("#lb-btn-retry")) {
          if (!LB_STATE.bosses.length) fetchActInfo(true);
          else fetchList(true);
          return;
        }

        const inspectBtn = e.target.closest("[data-inspect-hero]");
        if (inspectBtn) {
          LB_STATE.selectedHeroId = Number(inspectBtn.dataset.inspectHero);
          LB_STATE.subTab = "characters";
          syncLbUrl(false);
          renderAll();
          return;
        }

        const selectHeroBtn = e.target.closest("[data-select-hero]");
        if (selectHeroBtn) {
          LB_STATE.selectedHeroId = Number(selectHeroBtn.dataset.selectHero);
          renderContent();
          return;
        }

        const toggleScatterArch = e.target.closest("[data-toggle-scatter-arch]");
        if (toggleScatterArch) {
          const arch = toggleScatterArch.dataset.toggleScatterArch;
          if (LB_STATE.scatterHiddenArchs.has(arch)) LB_STATE.scatterHiddenArchs.delete(arch);
          else LB_STATE.scatterHiddenArchs.add(arch);
          renderContent();
          return;
        }

        const zoomBtn = e.target.closest("[data-scatter-zoom]");
        if (zoomBtn) {
          const dir = zoomBtn.dataset.scatterZoom;
          if (dir === "in") LB_STATE.scatterZoom = Math.min(2.4, +(LB_STATE.scatterZoom + 0.2).toFixed(1));
          else if (dir === "out") LB_STATE.scatterZoom = Math.max(0.8, +(LB_STATE.scatterZoom - 0.2).toFixed(1));
          else LB_STATE.scatterZoom = 1;
          renderContent();
          return;
        }

        const charSortBtn = e.target.closest("[data-char-sort]");
        if (charSortBtn) {
          LB_STATE.charSort = charSortBtn.dataset.charSort || "usage";
          renderContent();
          return;
        }

        const compFilterBtn = e.target.closest("[data-comp-filter]");
        if (compFilterBtn) {
          LB_STATE.compFilter = compFilterBtn.dataset.compFilter || "all";
          renderContent();
          return;
        }

        const compSortBtn = e.target.closest("[data-comp-sort]");
        if (compSortBtn) {
          LB_STATE.compSort = compSortBtn.dataset.compSort || "usage";
          renderContent();
          return;
        }

        const qfBtn = e.target.closest("[data-quick-filter]");
        if (qfBtn) {
          LB_STATE.quickFilter = qfBtn.dataset.quickFilter || "all";
          LB_STATE.showAllRows = false;
          renderContent();
          return;
        }

        const scBtn = e.target.closest("[data-suitcase-mode]");
        if (scBtn) {
          LB_STATE.suitcaseMode = scBtn.dataset.suitcaseMode || "buildable";
          renderContent();
          return;
        }

        if (e.target.closest("#lb-clear-hero-filter")) {
          LB_STATE.heroFilter = null;
          LB_STATE.rankPage = 1;
          renderContent();
          return;
        }

        const pageBtn = e.target.closest("[data-rank-page]");
        if (pageBtn && !pageBtn.disabled) {
          const nextPage = Number(pageBtn.dataset.rankPage);
          if (nextPage && nextPage !== LB_STATE.rankPage) {
            LB_STATE.rankPage = nextPage;
            renderContent();
            const card = document.querySelector(".lb-rank-card");
            if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
          }
          return;
        }

        const filterHeroEl = e.target.closest("[data-filter-hero]");
        if (filterHeroEl) {
          LB_STATE.heroFilter = Number(filterHeroEl.dataset.filterHero);
          LB_STATE.subTab = "rankings";
          LB_STATE.rankPage = 1;
          renderAll();
          return;
        }

        const heroCard = e.target.closest(".lb-hero-card[data-hero-id]");
        if (heroCard) {
          const hid = Number(heroCard.dataset.heroId);
          if (LB_STATE.subTab === "rankings") {
            LB_STATE.heroFilter = LB_STATE.heroFilter === hid ? null : hid;
            LB_STATE.rankPage = 1;
            renderContent();
          } else {
            LB_STATE.selectedHeroId = hid;
            LB_STATE.subTab = "characters";
            renderAll();
          }
        }
      });

      // Archetype donut: a hovered (or tapped) slice or legend row lights its
      // twin, dims the rest and takes over the centre figure.
      const setArchFocus = (body, key) => {
        if (!body || body.dataset.archFocus === (key || "")) return;
        body.dataset.archFocus = key || "";
        body.classList.toggle("has-focus", !!key);
        body.querySelectorAll("[data-arch-key]").forEach((el) => el.classList.toggle("is-focus", !!key && el.dataset.archKey === key));
        const donut = body.querySelector(".lb-donut");
        const centre = donut && donut.querySelector(".lb-donut-centre");
        if (!centre) return;
        const shown = key || donut.dataset.defaultArch || "";
        const rec = [...donut.querySelectorAll("template[data-arch-centre]")].find((t) => t.dataset.archCentre === shown);
        if (!rec) return;
        centre.querySelector(".lb-donut-pct").innerHTML = `${esc(rec.dataset.pct)}<small>%</small>`;
        const nameEl = centre.querySelector(".lb-donut-name");
        if (nameEl) nameEl.textContent = shown;
        const countEl = centre.querySelector(".lb-donut-count");
        if (countEl) countEl.textContent = `${rec.dataset.count} / ${donut.dataset.total} ${donut.dataset.runsLabel}`;
      };
      root.addEventListener("mouseover", (e) => {
        const body = e.target.closest(".lb-arch-body");
        if (!body) return;
        const hit = e.target.closest("[data-arch-key]");
        setArchFocus(body, hit ? hit.dataset.archKey : "");
      });
      root.addEventListener("mouseout", (e) => {
        const body = e.target.closest(".lb-arch-body");
        if (body && !body.contains(e.relatedTarget)) setArchFocus(body, "");
      });
      root.addEventListener("focusin", (e) => {
        const row = e.target.closest(".lb-arch-body [data-arch-key]");
        if (row) setArchFocus(row.closest(".lb-arch-body"), row.dataset.archKey);
      });

      if (tipEl) {
        root.addEventListener("mousemove", (e) => {
          const target = e.target.closest("[data-tip-html], [data-tooltip]");
          if (!target) {
            tipEl.classList.remove("is-visible");
            return;
          }
          const html = target.getAttribute("data-tip-html");
          if (html) {
            if (tipEl.dataset.lastTip !== html) {
              tipEl.dataset.lastTip = html;
              tipEl.innerHTML = html;
            }
          } else {
            const text = target.getAttribute("data-tooltip") || "";
            if (!text) return;
            if (tipEl.dataset.lastTip !== text) {
              tipEl.dataset.lastTip = text;
              tipEl.textContent = text;
            }
          }
          tipEl.classList.add("is-visible");
          if (typeof positionTierlistTooltip === "function") {
            positionTierlistTooltip(tipEl, e.clientX, e.clientY);
          } else {
            tipEl.style.left = `${Math.min(window.innerWidth - 310, e.clientX + 14)}px`;
            tipEl.style.top = `${e.clientY + 14}px`;
          }
        });
        root.addEventListener("mouseleave", () => tipEl.classList.remove("is-visible"));
        window.addEventListener("scroll", () => tipEl.classList.remove("is-visible"), { passive: true });
      }
    }
  }

  function renderLeaderboardView() {
    wireLeaderboard();
    LB_STATE.idToName = null;
    LB_STATE.archDefs = null;
    if (!LB_STATE.bosses.length && !LB_STATE.loadingAct) {
      fetchActInfo(false);
    } else {
      renderAll();
    }
  }

  function getLeaderboardRoutePath() {
    const boss = currentBossObj();
    const slug = boss ? bossSlug(boss) : LB_STATE.pendingBossSlug;
    const tab = LB_STATE.subTab || "overview";
    if (slug) {
      return tab && tab !== "overview"
        ? `/leaderboard/${encodeURIComponent(slug)}/${tab}`
        : `/leaderboard/${encodeURIComponent(slug)}`;
    }
    return tab && tab !== "overview" ? `/leaderboard/${tab}` : "/leaderboard";
  }

  function applyLeaderboardRoute(bossSlugParam, subTabParam) {
    const validTabs = ["overview", "characters", "comps", "rankings"];
    LB_STATE.subTab = subTabParam && validTabs.includes(subTabParam) ? subTabParam : "overview";
    if (bossSlugParam) {
      LB_STATE.pendingBossSlug = bossSlugParam;
      if (LB_STATE.bosses.length) {
        const prevBoss = LB_STATE.bossId;
        resolvePendingBoss();
        if (LB_STATE.bossId !== prevBoss) {
          LB_STATE.heroFilter = null;
          LB_STATE.selectedHeroId = null;
          LB_STATE.archFilter = "all";
          LB_STATE.rankPage = 1;
          if (typeof activeBoard !== "undefined" && activeBoard === "leaderboard") {
            fetchList(false);
            return;
          }
        }
      }
    }
    if (typeof activeBoard !== "undefined" && activeBoard === "leaderboard" && LB_STATE.bosses.length) {
      renderAll();
    }
  }

  window.renderLeaderboardView = renderLeaderboardView;
  window.getLeaderboardRoutePath = getLeaderboardRoutePath;
  window.applyLeaderboardRoute = applyLeaderboardRoute;
})();
