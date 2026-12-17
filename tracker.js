/**
 * Pull Tracker for Sotheby's Mansion — Headhunting Records Split-Pane Layout.
 *
 * Left rail: Overall & per-pool selector (All, Character, Event, Special, Standard)
 *            with live pity bars, 6✦ Avg, 50/50 WR, and clickable banner list.
 * Right pane: Selected Pool/Banner KPI cards, Pity Gauge, 6✦ Pity-Bar Timeline,
 *             and searchable/editable Pull History Table.
 */
(function () {
  const TRACKER_STORAGE_KEY = "r1999_pull_tracker_v1";
  const DUSHUO_RATEUP_KEY = "r1999_pull_tracker_dushuo_v1";
  const COMPACT_VIEW_KEY = "r1999_pull_tracker_compact_v1";
  const CATEGORY_BANNERS_KEY = "r1999_pull_tracker_cat_banners_v1";
  const HISTORY_RARITIES_KEY = "r1999_pull_tracker_rarities_v1";
  const OCR_MODE_KEY = "r1999_pull_tracker_ocr_mode_v1";
  const ADD_ROSTER_KEY = "r1999_pull_tracker_add_roster_v1";
  const OCR_DEBUG_KEY = "r1999_pull_tracker_ocr_debug_v1";
  const TESSERACT_CDN = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";

  const SPECIAL_ARCANISTS = [
    "The Golden Thread I",
    "The Golden Thread II",
    "The Golden Thread III",
  ];

  const SPECIAL_BANNER_NAMES = new Set([
    "Invitation From the Water",
    "Invitation from the Water",
    "Abundance of the Water",
    "Abundance of the Water: The First Milestone",
    "Yearning of the Water",
    "Revelation of the Water",
    "Promise of the Water",
    "Boon of the Water",
    "Golden Spindle",
    "Ripples on the Water",
    "The Snow of Dushuo",
    "From the Lake's Heart",
  ]);

  const BANNER_ALIASES = {
    "the myth at her fingertips": "myth at her fingertips",
    "abundance of the water": "abundance of the water: the first milestone",
  };

  const EVENT_LIMITED_NAMES = new Set([
    "Till the Last Drop",
    "Thoughts in Cylinder",
    "Longing for Innocence",
    "Moonbeam Guardian",
    "A Prophet Guided by Time",
    "Wine-Dark Reflections of the Eagle",
    "The Myth at Her Fingertips",
    "Myth at Her Fingertips",
    "On Fate's Cue",
    "Her Heart-Cut Spring",
    "Analysis of Metallic Dramaturgy",
    "A Newly Hatched Chapter",
    "The Unswerving Navigator",
  ]);

  let pulls = [];
  let selectedPool = "all"; // "all" | "char" | "event" | "special" | "standard"
  let selectedBanner = null; // null or banner name string
  const trackerStackedMedia = window.matchMedia("(max-width: 768px)");
  let trackerMobileView = "list"; // "list" | "detail"

  function syncTrackerMobileView() {
    const contentEl = document.getElementById("tracker-content");
    const backBtn = document.getElementById("tracker-back");
    const isDetail = trackerMobileView === "detail" && pulls.length > 0;
    if (contentEl) contentEl.classList.toggle("is-detail", isDetail);
    if (backBtn) backBtn.hidden = !(isDetail && trackerStackedMedia.matches);
  }
  let categoryBannersOpen = (() => {
    try {
      const raw = JSON.parse(localStorage.getItem(CATEGORY_BANNERS_KEY) || "{}");
      return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    } catch {
      return {};
    }
  })();
  let showcaseCompact = localStorage.getItem(COMPACT_VIEW_KEY) === "1";
  let dushuoRateUp = localStorage.getItem(DUSHUO_RATEUP_KEY) || "";
  let historySearch = "";
  let historyRarities = (() => {
    try {
      const raw = localStorage.getItem(HISTORY_RARITIES_KEY);
      if (raw == null) return new Set([6]);
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? new Set(arr.map(Number).filter((n) => n >= 2 && n <= 6)) : new Set([6]);
    } catch {
      return new Set([6]);
    }
  })();
  let historyPage = 1;
  const HISTORY_PAGE_SIZE = 10;
  let editingRowIndex = -1;

  let bannersLoaded = false;
  let bannerMetaMap = new Map();
  let yearningRuns = []; // [{ startMs, endMs, targets: Set<string> }]
  let dushuoTargets = []; // string[]
  let allBannerNames = [];
  let globalBannerKeys = new Set();
  let cnOnlyChars = new Set();
  let rarityMap = {};
  let allArcanistNames = [];
  let isScanning = false;

  function tr(key, fallback) {
    if (typeof t === "function") {
      const val = t(key);
      if (val && val !== key) return val;
    }
    return fallback || key;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function notify(msg, options) {
    if (typeof showToast === "function") showToast(msg, options);
    else console.log("[PullTracker]", msg);
  }

  const ARCANIST_ALIASES = {
    "3uma": "Зима",
    "liang": "Liang Yue",
    "ezra theodore": "Ezra",
    "joe": "J",
    "matilda bouanich": "Matilda",
    "six": "6",
    "thirty-seven": "37",
    "alien t": "AliEn T",
    "авксивий": "Avgust",
    "вила": "Vila",
    "енисей": "Yenisei",
  };

  function loadPullsFromStorage() {
    try {
      const raw = localStorage.getItem(TRACKER_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const seenNormalized = new Set();
      const normalized = parsed
        .filter((p) => p && p.arcanist && p.banner && !isNaN(Number(p.timestamp)))
        .map((p) => ({
          ...p,
          arcanist: normalizeArcanistName(p.arcanist),
          banner: normalizeBannerName(p.banner),
          _wasMilestone: String(p.banner || "").trim().toLowerCase() === "abundance of the water: the first milestone",
        }))
        .filter((p) => {
          const key = `${p.timestamp}|${p.arcanist}|${p.banner}`;
          if (p._wasMilestone && seenNormalized.has(key)) return false;
          seenNormalized.add(key);
          return true;
        })
        .map(({ _wasMilestone, ...rest }) => rest);
      // Ensure oldest-first chronological order so 10-pulls with identical timestamps preserve exact order
      if (normalized.length > 1 && Number(normalized[0].timestamp) > Number(normalized[normalized.length - 1].timestamp)) {
        normalized.reverse();
      }
      return normalized;
    } catch {
      return [];
    }
  }

  function savePullsToStorage() {
    try {
      localStorage.setItem(TRACKER_STORAGE_KEY, JSON.stringify(pulls));
    } catch (e) {
      console.error("Failed to save pull tracker data", e);
    }
  }

  function normalizeArcanistName(name) {
    const clean = String(name || "").trim();
    if (!clean) return "";
    const alias = ARCANIST_ALIASES[clean.toLowerCase()];
    return alias || clean;
  }

  let trackerBannerAliases = {
    "abundance of the water: the first milestone": "Abundance of the Water",
    "myth at her fingertips": "The Myth at Her Fingertips",
  };

  function normalizeBannerName(name) {
    const clean = String(name || "").trim();
    if (!clean) return "";
    const low = clean.toLowerCase();
    return trackerBannerAliases[low] || clean;
  }

  function getArcanistRarity(name, fallbackRarity) {
    const norm = normalizeArcanistName(name);
    if (norm.startsWith("The Golden Thread")) return 6;
    if (rarityMap[norm]) return rarityMap[norm];
    const r = Number(fallbackRarity);
    return r >= 2 && r <= 6 ? r : 3;
  }

  function getArcanistIcon(name) {
    const norm = normalizeArcanistName(name);
    if (typeof characterDb !== "undefined" && characterDb[norm]) {
      return characterDb[norm];
    }
    return "images/items/icon/140001.png";
  }

  function getArcanistLabel(name) {
    const norm = normalizeArcanistName(name);
    if (typeof getCharacterDisplayName === "function" && typeof characterDb !== "undefined" && characterDb[norm]) {
      return getCharacterDisplayName(norm);
    }
    return norm;
  }

  async function ensureMetadataLoaded() {
    if (bannersLoaded) return;
    bannersLoaded = true;
    try {
      const [bannersRes, trackerBannersRes, raritiesRes, fsRes] = await Promise.all([
        fetch("data/banners.json").then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch("content/tracker_banners.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch("data/characters_by_rarity.json").then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch("data/future_sight.json").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);

      if (fsRes && fsRes.Character && typeof fsRes.Character === "object") {
        Object.values(fsRes.Character).forEach((list) => {
          if (Array.isArray(list)) list.forEach((n) => cnOnlyChars.add(String(n || "").trim()));
        });
      }

      if (raritiesRes) {
        for (const [rStr, list] of Object.entries(raritiesRes)) {
          const rNum = Number(rStr);
          if (Array.isArray(list)) {
            list.forEach((n) => {
              rarityMap[n] = rNum;
            });
          }
        }
      }

      if (typeof characterDb !== "undefined") {
        allArcanistNames = Array.from(new Set([...Object.keys(characterDb), ...Object.keys(rarityMap), ...SPECIAL_ARCANISTS]));
      } else {
        allArcanistNames = Array.from(new Set([...Object.keys(rarityMap), ...SPECIAL_ARCANISTS]));
      }

      const nameSet = new Set();
      if (bannersRes && Array.isArray(bannersRes.banners)) {
        bannersRes.banners.forEach((b) => {
          if (!b || !b.name) return;
          nameSet.add(b.name);
          const key = b.name.toLowerCase();
          if (b.server === "global") globalBannerKeys.add(key);
          const cat = classifyBannerMeta(b);
          const existing = bannerMetaMap.get(key);
          const targets = new Set((b.targets || []).map((x) => x.name));
          const fiveStar = new Set((b.fiveStar || []).map((x) => x.name));

          if (key === "yearning of the water" && b.server === "global" && b.start && b.end && targets.size > 0) {
            yearningRuns.push({
              startMs: new Date(b.start + "T00:00:00Z").getTime() - 2 * 86400000,
              endMs: new Date(b.end + "T23:59:59Z").getTime() + 2 * 86400000,
              targets,
            });
          }
          if (key === "the snow of dushuo" && targets.size > 0 && dushuoTargets.length === 0) {
            dushuoTargets = Array.from(targets).sort();
          }

          if (!existing) {
            bannerMetaMap.set(key, {
              name: b.name,
              category: cat,
              targets,
              fiveStar,
              track: b.rule?.track || "solo",
              kind: b.rule?.kind || "none",
              version: b.version || "",
            });
          } else {
            targets.forEach((tName) => existing.targets.add(tName));
            fiveStar.forEach((fName) => existing.fiveStar.add(fName));
          }
        });
      }
      SPECIAL_BANNER_NAMES.forEach((n) => {
        nameSet.add(n);
        globalBannerKeys.add(n.toLowerCase());
      });
      EVENT_LIMITED_NAMES.forEach((n) => nameSet.add(n));
      nameSet.add("Amongst the Lake");
      globalBannerKeys.add("amongst the lake");
      nameSet.add("The First Drop of Rain");
      globalBannerKeys.add("the first drop of rain");

      if (trackerBannersRes && typeof trackerBannersRes === "object") {
        if (trackerBannersRes.aliases && typeof trackerBannersRes.aliases === "object") {
          for (const [rawAlias, targetName] of Object.entries(trackerBannersRes.aliases)) {
            const ak = String(rawAlias || "").trim().toLowerCase();
            const tv = String(targetName || "").trim();
            if (ak && tv) trackerBannerAliases[ak] = tv;
          }
        }

        if (trackerBannersRes.overrides && typeof trackerBannersRes.overrides === "object") {
          for (const [origName, ov] of Object.entries(trackerBannersRes.overrides)) {
            if (!ov || typeof ov !== "object") continue;
            const origKey = String(origName || "").trim().toLowerCase();
            const meta = bannerMetaMap.get(origKey);
            const displayName = String(ov.displayName || "").trim();
            const finalName = displayName || (meta ? meta.name : String(origName || "").trim());
            const finalKey = finalName.toLowerCase();

            if (displayName && origKey && finalKey !== origKey) {
              trackerBannerAliases[origKey] = displayName;
              BANNER_ALIASES[origKey] = finalKey;
              if (globalBannerKeys.has(origKey)) globalBannerKeys.add(finalKey);
            }

            if (meta) {
              if (displayName) meta.name = displayName;
              if (ov.category) {
                meta.category = ov.category;
                meta.track = ov.category === "ripples" ? "ripples" : (ov.category === "char" || ov.category === "event") ? "rateUp" : "solo";
              }
              if (Array.isArray(ov.targets)) meta.targets = new Set(ov.targets.filter(Boolean));
              if (Array.isArray(ov.fiveStar)) meta.fiveStar = new Set(ov.fiveStar.filter(Boolean));
              bannerMetaMap.set(finalKey, meta);
            } else if (finalName) {
              const cat = ov.category || "char";
              bannerMetaMap.set(finalKey, {
                name: finalName,
                category: cat,
                targets: new Set(Array.isArray(ov.targets) ? ov.targets.filter(Boolean) : []),
                fiveStar: new Set(Array.isArray(ov.fiveStar) ? ov.fiveStar.filter(Boolean) : []),
                track: cat === "ripples" ? "ripples" : (cat === "char" || cat === "event") ? "rateUp" : "solo",
                kind: cat === "char" || cat === "event" ? "rateUp" : "none",
                version: "",
              });
            }
            if (finalName) nameSet.add(finalName);
          }
        }

        if (Array.isArray(trackerBannersRes.customBanners)) {
          trackerBannersRes.customBanners.forEach((cb) => {
            if (!cb || !cb.name) return;
            const name = String(cb.name).trim();
            if (!name) return;
            const key = name.toLowerCase();
            const cat = cb.category || "char";
            const server = cb.server || "global";
            nameSet.add(name);
            if (server === "global") globalBannerKeys.add(key);
            bannerMetaMap.set(key, {
              name,
              category: cat,
              targets: new Set(Array.isArray(cb.targets) ? cb.targets.filter(Boolean) : []),
              fiveStar: new Set(Array.isArray(cb.fiveStar) ? cb.fiveStar.filter(Boolean) : []),
              track: cat === "ripples" ? "ripples" : (cat === "char" || cat === "event") ? "rateUp" : "solo",
              kind: cat === "char" || cat === "event" ? "rateUp" : "none",
              version: cb.version || "",
            });
          });
        }
      }

      if (pulls.length > 0) {
        pulls = pulls.map((p) => {
          const nb = normalizeBannerName(p.banner);
          return nb !== p.banner ? { ...p, banner: nb } : p;
        });
      }

      allBannerNames = Array.from(nameSet);
    } catch (e) {
      console.warn("Could not load tracker metadata", e);
    }
  }

  function classifyBannerMeta(b) {
    const type = String(b.type || "");
    const name = String(b.name || "");
    const nl = name.toLowerCase();
    if (type === "Beginner" || name === "The First Drop of Rain") return "beginner";
    if (type === "Standard" || name === "Amongst the Lake") return "standard";
    if (type === "Ripples" || nl === "ripples on the water" || b.rule?.track === "ripples") return "ripples";
    // Check Special Banners BEFORE Event (since Abundance / Invitation are tagged Event in banners.json)
    if (
      type === "Yearning" ||
      SPECIAL_BANNER_NAMES.has(name) ||
      nl.startsWith("abundance of the water") ||
      nl.startsWith("invitation from the water") ||
      b.rule?.kind === "thread" ||
      b.rule?.kind === "inGroup"
    ) {
      return "special";
    }
    if (type === "Limited" || type === "Event" || type === "Collab" || EVENT_LIMITED_NAMES.has(name)) return "event";
    return "char";
  }

  function getBannerInfo(bannerName) {
    const clean = String(bannerName || "").trim();
    const key = clean.toLowerCase();
    if (bannerMetaMap.has(key)) return bannerMetaMap.get(key);
    const aliasKey = BANNER_ALIASES[key] || (key.startsWith("the ") ? key.slice(4) : "");
    if (aliasKey && bannerMetaMap.has(aliasKey)) return bannerMetaMap.get(aliasKey);
    if (clean === "The First Drop of Rain") {
      return { name: clean, category: "beginner", targets: new Set(), fiveStar: new Set(), track: "solo", kind: "none", version: "1.0" };
    }
    if (clean === "Amongst the Lake") {
      return { name: clean, category: "standard", targets: new Set(), fiveStar: new Set(), track: "solo", kind: "none", version: "1.0" };
    }
    if (key === "ripples on the water") {
      return { name: clean, category: "ripples", targets: new Set(), fiveStar: new Set(), track: "ripples", kind: "none", version: "" };
    }
    if (EVENT_LIMITED_NAMES.has(clean)) {
      return { name: clean, category: "event", targets: new Set(), fiveStar: new Set(), track: "rateUp", kind: "rateUp", version: "" };
    }
    if (SPECIAL_BANNER_NAMES.has(clean)) {
      return { name: clean, category: "special", targets: new Set(), fiveStar: new Set(), track: "solo", kind: "none", version: "" };
    }
    return { name: clean, category: "char", targets: new Set(), fiveStar: new Set(), track: "rateUp", kind: "rateUp", version: "" };
  }

  function getYearningTargets(ts) {
    const run = yearningRuns.find((r) => ts >= r.startMs && ts <= r.endMs);
    return run ? run.targets : null;
  }

  function getCategoryForPull(pull) {
    return getBannerInfo(pull.banner).category;
  }

  function getAnomalyTimestamps(sortedDesc) {
    const counts = {};
    sortedDesc.forEach((p) => {
      if (p.banner === "Ripples on the Water") return;
      counts[p.timestamp] = (counts[p.timestamp] || 0) + 1;
    });
    return new Set(
      Object.entries(counts)
        .filter(([, c]) => c !== 1 && c !== 10)
        .map(([ts]) => Number(ts))
    );
  }

  function computeAnalytics() {
    const mapped = pulls.map((p, idx) => {
      const m = /^korn_\d+_(\d+)$/.exec(String(p.id || ""));
      return {
        ...p,
        rarity: getArcanistRarity(p.arcanist, p.rarity),
        category: getCategoryForPull(p),
        _idx: idx,
        _kornIdx: m ? Number(m[1]) : null,
      };
    });

    // Kornblume assigns idx 0..N-1 in newest-first order; if an earlier import or export
    // preserved ascending _kornIdx within same-timestamp 10-pulls, sort them descending
    // (oldest-first) so 10-pull pity is computed in true chronological order.
    let kornIdxIsDesc = true;
    const kornPulls = mapped.filter((x) => x._kornIdx !== null);
    if (kornPulls.length > 1) {
      let minP = kornPulls[0];
      let maxP = kornPulls[0];
      for (const kp of kornPulls) {
        if (kp._kornIdx < minP._kornIdx) minP = kp;
        if (kp._kornIdx > maxP._kornIdx) maxP = kp;
      }
      if (minP.timestamp < maxP.timestamp) kornIdxIsDesc = false;
    }

    const chrono = mapped.sort((a, b) => {
      if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
      if (kornIdxIsDesc && a._kornIdx !== null && b._kornIdx !== null) {
        return b._kornIdx - a._kornIdx;
      }
      return a._idx - b._idx;
    });

    const trackState = new Map();
    const getTrack = (key) => {
      if (!trackState.has(key)) {
        trackState.set(key, { pity6: 0, pity5: 0, guaranteed6: false, guaranteed5: false, total: 0 });
      }
      return trackState.get(key);
    };

    const enriched = chrono.map((p, i) => {
      const info = getBannerInfo(p.banner);
      const trackKey = p.category === "char" ? "char_shared" : `${p.category}:${p.banner}`;
      const st = getTrack(trackKey);
      st.pity6 += 1;
      st.pity5 += 1;
      st.total += 1;

      let pullPity6 = null;
      let pullPity5 = null;
      let wl6 = "-";
      let wl5 = "-";

      if (p.rarity === 6) {
        pullPity6 = st.pity6;
        st.pity6 = 0;
        st.pity5 = 0;

        if (p.banner === "Ripples on the Water" || info.track === "ripples") {
          // Ripples has no 50/50 — don't count toward G or WR
          wl6 = "-";
        } else if (p.banner === "Yearning of the Water") {
          // Yearning has no guarantee — only Win (1) or Lose (0) against the 2-char pair for that run
          const yTargets = getYearningTargets(p.timestamp);
          if (yTargets && yTargets.size > 0) {
            wl6 = yTargets.has(p.arcanist) ? "W" : "L";
          }
        } else if (p.banner === "The Snow of Dushuo") {
          if (dushuoRateUp) {
            if (st.guaranteed6) {
              wl6 = "G";
              st.guaranteed6 = false;
            } else if (p.arcanist === dushuoRateUp) {
              wl6 = "W";
            } else {
              wl6 = "L";
              st.guaranteed6 = true;
            }
          }
        } else if ((p.category === "char" || p.category === "event") && info.targets.size > 0) {
          if (st.guaranteed6) {
            wl6 = "G";
            st.guaranteed6 = false;
          } else if (info.targets.has(p.arcanist)) {
            wl6 = "W";
          } else {
            wl6 = "L";
            st.guaranteed6 = true;
          }
        }
      } else if (p.rarity === 5) {
        pullPity5 = st.pity5;
        st.pity5 = 0;

        if ((p.category === "char" || p.category === "event") && info.fiveStar.size > 0) {
          if (st.guaranteed5) {
            wl5 = "G";
            st.guaranteed5 = false;
          } else if (info.fiveStar.has(p.arcanist)) {
            wl5 = "W";
          } else {
            wl5 = "L";
            st.guaranteed5 = true;
          }
        }
      }

      return {
        ...p,
        pullNumber: i + 1,
        pity6: pullPity6,
        pity5: pullPity5,
        wl6,
        wl5,
        trackKey,
      };
    });

    const summarizeList = (list, activePity6 = 0, guaranteed6 = false, activePity5 = 0) => {
      const total = list.length;
      const sixes = list.filter((x) => x.rarity === 6);
      const fives = list.filter((x) => x.rarity === 5);
      const w6 = sixes.filter((x) => x.wl6 === "W").length;
      const l6 = sixes.filter((x) => x.wl6 === "L").length;
      const g6 = sixes.filter((x) => x.wl6 === "G").length;
      const w5 = fives.filter((x) => x.wl5 === "W").length;
      const l5 = fives.filter((x) => x.wl5 === "L").length;
      const g5 = fives.filter((x) => x.wl5 === "G").length;

      const avg6 = sixes.length > 0 ? total / sixes.length : 0;
      const avg5 = fives.length > 0 ? total / fives.length : 0;

      return {
        total,
        sixCount: sixes.length,
        fiveCount: fives.length,
        avg6,
        avg5,
        wr6: w6 + l6 > 0 ? (w6 / (w6 + l6)) * 100 : null,
        wr5: w5 + l5 > 0 ? (w5 / (w5 + l5)) * 100 : null,
        w6,
        l6,
        g6,
        w5,
        l5,
        g5,
        rate6: total > 0 ? (sixes.length / total) * 100 : 0,
        rate5: total > 0 ? (fives.length / total) * 100 : 0,
        currentPity6: activePity6,
        currentPity5: activePity5,
        guaranteed6,
      };
    };

    const byPool = {
      all: enriched,
      char: enriched.filter((x) => x.category === "char"),
      event: enriched.filter((x) => x.category === "event"),
      ripples: enriched.filter((x) => x.category === "ripples"),
      special: enriched.filter((x) => x.category === "special"),
      standard: enriched.filter((x) => x.category === "standard" || x.category === "beginner"),
    };

    const charTrack = getTrack("char_shared");
    const latestEventPull = [...byPool.event].pop();
    const latestEventTrack = latestEventPull ? getTrack(latestEventPull.trackKey) : { pity6: 0, pity5: 0, guaranteed6: false };
    const ripplesTrack = getTrack("ripples:Ripples on the Water");
    const latestSpecialPull = [...byPool.special].pop();
    const latestSpecialTrack = latestSpecialPull ? getTrack(latestSpecialPull.trackKey) : { pity6: 0, pity5: 0, guaranteed6: false };
    const standardTrack = getTrack("standard:Amongst the Lake");

    const poolSummaries = {
      all: summarizeList(byPool.all, charTrack.pity6, charTrack.guaranteed6, charTrack.pity5),
      char: summarizeList(byPool.char, charTrack.pity6, charTrack.guaranteed6, charTrack.pity5),
      event: summarizeList(byPool.event, latestEventTrack.pity6, latestEventTrack.guaranteed6, latestEventTrack.pity5),
      ripples: summarizeList(byPool.ripples, ripplesTrack.pity6, false, ripplesTrack.pity5),
      special: summarizeList(byPool.special, latestSpecialTrack.pity6, false, latestSpecialTrack.pity5),
      standard: summarizeList(byPool.standard, standardTrack.pity6, false, standardTrack.pity5),
    };

    return {
      chrono: enriched,
      desc: [...enriched].reverse(),
      byPool,
      poolSummaries,
      summarizeList,
      getTrack,
    };
  }

  function pityColorClass(pity) {
    if (pity == null) return "";
    if (pity <= 39) return "tracker-val-good";
    if (pity <= 59) return "tracker-val-mid";
    return "tracker-val-bad";
  }

  function pityBarClass(pity) {
    if (pity <= 39) return "is-good";
    if (pity <= 59) return "is-mid";
    return "is-bad";
  }

  function avgColorClass(avg, isFive = false) {
    if (!avg) return "";
    if (isFive) return avg <= 10.5 ? "tracker-val-good" : avg <= 12.5 ? "tracker-val-mid" : "tracker-val-bad";
    return avg <= 40 ? "tracker-val-good" : avg <= 50 ? "tracker-val-mid" : "tracker-val-bad";
  }

  function wrColorClass(wr) {
    if (wr == null) return "";
    return wr >= 52 ? "tracker-val-good" : wr >= 45 ? "tracker-val-mid" : "tracker-val-bad";
  }

  function renderWlTag(wl) {
    if (wl === "W") return `<span class="tracker-wl-tag is-w">WIN</span>`;
    if (wl === "L") return `<span class="tracker-wl-tag is-l">LOSE</span>`;
    if (wl === "G") return `<span class="tracker-wl-tag is-g">GUARANTEED</span>`;
    return `<span class="tracker-wl-tag is-n">—</span>`;
  }

  function renderTracker() {
    const contentEl = document.getElementById("tracker-content");
    const anomalyEl = document.getElementById("tracker-anomaly-banner");
    const distTip = document.getElementById("tracker-dist-tooltip");
    if (distTip) distTip.style.display = "none";
    if (!contentEl) return;

    // Preserve scroll positions across re-renders (fixes jump-to-top on delete / pagination / filter)
    const prevDetailScroll = contentEl.querySelector(".tracker-detail")?.scrollTop || 0;
    const prevRailScroll = contentEl.querySelector(".tracker-rail")?.scrollTop || 0;

    const data = computeAnalytics();
    const anomalies = getAnomalyTimestamps(data.desc);

    if (anomalyEl) {
      if (anomalies.size > 0) {
        const list = [...anomalies]
          .slice(0, 4)
          .map((ts) => new Date(ts).toLocaleString())
          .join(", ");
        anomalyEl.style.display = "block";
        anomalyEl.textContent = `${tr("tracker.anomalyTitle", "Anomalous timestamps detected")}: ${list}${anomalies.size > 4 ? ` (+${anomalies.size - 4})` : ""}`;
      } else {
        anomalyEl.style.display = "none";
      }
    }

    if (pulls.length === 0) {
      contentEl.innerHTML = renderEmptyState();
      bindEmptyStateEvents();
      syncTrackerMobileView();
      return;
    }

    contentEl.innerHTML = renderSplitLayout(data, anomalies);
    bindSplitEvents(data, anomalies);
    syncTrackerMobileView();

    const newDetail = contentEl.querySelector(".tracker-detail");
    const newRail = contentEl.querySelector(".tracker-rail");
    if (newDetail) newDetail.scrollTop = prevDetailScroll;
    if (newRail) newRail.scrollTop = prevRailScroll;
  }

  function poolCardBox(card) {
    if (!card) return null;
    return { top: card.offsetTop, left: card.offsetLeft, width: card.offsetWidth, height: card.offsetHeight };
  }

  // Switching pools: a frame glides from the old card to the new one, and the
  // detail pane slides in from the side the reader moved towards.
  let reopenHistoryRarityMenu = false;
  /** Where each Summon Log row sat before a filter change, by pull. */
  function snapshotHistoryRows() {
    const map = new Map();
    document.querySelectorAll("#tracker-history-tbody tr[data-pull-key]").forEach((tr) => {
      map.set(tr.dataset.pullKey, { el: tr, rect: tr.getBoundingClientRect(), cells: [...tr.children].map((td) => td.getBoundingClientRect().width) });
    });
    return map;
  }

  /** Rows that stay glide to their new line; rows that arrive fade in one after another. */
  function playHistoryRows(before) {
    if (!before || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ease = "cubic-bezier(0.25, 0.8, 0.25, 1)";
    let arrived = 0;
    const seen = new Set();
    const table = document.getElementById("tracker-history-tbody")?.closest("table");
    document.querySelectorAll("#tracker-history-tbody tr[data-pull-key]").forEach((tr) => {
      const top = tr.getBoundingClientRect().top;
      const old = before.get(tr.dataset.pullKey);
      seen.add(tr.dataset.pullKey);
      if (old !== undefined) {
        const dy = old.rect.top - top;
        if (Math.abs(dy) > 0.5) tr.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 380, easing: ease });
      } else {
        tr.animate([{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], {
          duration: 300,
          delay: 60 + Math.min(arrived++, 12) * 22,
          easing: ease,
          fill: "backwards",
        });
      }
    });
    // Rows the filter took away fade out where they stood (a copy in a one-row table,
    // so its cells keep their widths).
    let ghosts = 0;
    before.forEach((old, key) => {
      if (seen.has(key) || ghosts >= 20 || !table) return;
      const r = old.rect;
      if (r.bottom < 0 || r.top > window.innerHeight) return;
      ghosts++;
      const ghost = document.createElement("table");
      ghost.className = table.className;
      const body = document.createElement("tbody");
      const row = old.el.cloneNode(true);
      [...row.children].forEach((td, i) => { td.style.width = `${old.cells[i]}px`; td.style.boxSizing = "border-box"; });
      body.appendChild(row);
      ghost.appendChild(body);
      Object.assign(ghost.style, { position: "fixed", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, margin: "0", pointerEvents: "none", zIndex: "5", tableLayout: "fixed", borderCollapse: getComputedStyle(table).borderCollapse });
      document.body.appendChild(ghost);
      ghost.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-4px)" }], { duration: 240, easing: "ease-in", fill: "forwards" })
        .finished.catch(() => {}).finally(() => ghost.remove());
      setTimeout(() => ghost.remove(), 420);
    });
  }

  /** The next Summon Log page: every row is new, so they settle in one after another. */
  function slideHistoryPage() {
    playHistoryRows(new Map());
  }

  function animatePoolSwitch(from, to) {
    const detail = document.querySelector("#tracker-content .tracker-detail");
    if (detail) detail.scrollTop = 0;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ease = "cubic-bezier(0.22, 1, 0.36, 1)";

    if (detail) {
      const shift = from && to && to.top < from.top ? -22 : 22;
      [...detail.children].forEach((el, i) => {
        el.animate(
          [{ opacity: 0, transform: `translateY(${shift}px)` }, { opacity: 1, transform: "none" }],
          { duration: 320, delay: Math.min(i, 5) * 45, easing: ease, fill: "backwards" }
        );
      });
      detail.querySelectorAll(".tracker-dist-bar").forEach((bar) => {
        bar.animate([{ transform: "scaleY(0)" }, { transform: "none" }], { duration: 480, delay: 160, easing: ease, fill: "backwards" });
      });
    }
  }

  function renderEmptyState() {
    return `
      <div class="tracker-empty-wrap">
        <div class="tracker-dropzone" id="tracker-empty-dropzone">
          <img src="images/items/icon/140001.png" alt="Unilog" class="tracker-dropzone-icon" />
          <div class="tracker-dropzone-text">${escapeHtml(tr("tracker.empty", "No pull records yet."))}</div>
          <div class="tracker-dropzone-text" style="opacity:0.75;font-size:0.7rem;">${escapeHtml(tr("tracker.dropHint", "Drop or select in-game Summon Record screenshots"))}</div>
          <div class="tracker-dropzone-actions">
            <button type="button" class="btn btn-secondary btn-sm tracker-btn-accent" id="tracker-empty-upload">${escapeHtml(tr("tracker.uploadScreens", "Upload Screenshots"))}</button>
            <button type="button" class="btn btn-secondary btn-sm" id="tracker-empty-korn">${escapeHtml(tr("tracker.importKornblume", "Import from Kornblume"))}</button>
            <button type="button" class="btn btn-secondary btn-sm" id="tracker-empty-add">${escapeHtml(tr("tracker.addPull", "+ Add Pull"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  function bindEmptyStateEvents() {
    document.getElementById("tracker-empty-upload")?.addEventListener("click", (e) => {
      e.stopPropagation();
      openTrackerUploadModal();
    });
    document.getElementById("tracker-empty-korn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      document.getElementById("tracker-korn-import-input")?.click();
    });
    document.getElementById("tracker-empty-add")?.addEventListener("click", (e) => {
      e.stopPropagation();
      addManualPull();
    });
    document.getElementById("tracker-empty-dropzone")?.addEventListener("click", () => {
      openTrackerUploadModal();
    });
  }

  function renderSplitLayout(data, anomalies) {
    const pools = [
      { id: "all", label: tr("tracker.totalSummary", "All Pools") },
      { id: "char", label: tr("tracker.cat.char", "Rate-Up Character") },
      { id: "event", label: tr("tracker.cat.event", "Limited Banners") },
      { id: "special", label: tr("tracker.cat.special", "Special Banners") },
      { id: "ripples", label: "Ripples on the Water" },
      { id: "standard", label: `${tr("tracker.cat.standard", "Standard")} & ${tr("tracker.cat.beginner", "Beginner")}` },
    ];

    const railPoolsHtml = pools
      .map((p) => {
        const s = data.poolSummaries[p.id];
        const active = selectedPool === p.id && !selectedBanner;
        const hidePityRow = p.id === "all" || p.id === "special";
        const pityRowHtml = hidePityRow
          ? ""
          : `
            <div class="tracker-pool-pities">
              <div class="tracker-pool-pity-item">
                <span class="tracker-pool-pity-val is-six">${s.currentPity6}/70</span>
                <span class="tracker-pool-pity-lbl">6✦ Pity</span>
              </div>
              <div class="tracker-pool-pity-item">
                <span class="tracker-pool-pity-val is-five">${s.currentPity5}/20</span>
                <span class="tracker-pool-pity-lbl">5✦ Pity</span>
              </div>
            </div>`;
        return `
          <button type="button" class="tracker-pool-card ${active ? "is-active" : ""}" data-select-pool="${p.id}">
            <div class="tracker-pool-top">
              <span class="tracker-pool-name">${escapeHtml(p.label)}</span>
              <span class="tracker-pool-count">${s.total}</span>
            </div>
            ${pityRowHtml}
          </button>
        `;
      })
      .join("");

    // Filter pulls for the right detail pane
    const poolChrono = data.byPool[selectedPool] || data.chrono;
    const activeChrono = selectedBanner ? poolChrono.filter((x) => x.banner === selectedBanner) : poolChrono;
    const activeDesc = [...activeChrono].reverse();

    // Overview Highlights for the Left Rail (from current pool)
    const sixesPool = poolChrono.filter((x) => x.rarity === 6 && x.pity6 != null);
    const earlyCount = sixesPool.filter((x) => x.pity6 <= 39).length;
    const softCount = sixesPool.filter((x) => x.pity6 >= 60).length;
    const earlyPct = sixesPool.length ? ((earlyCount / sixesPool.length) * 100).toFixed(0) + "%" : "—";
    const softPct = sixesPool.length ? ((softCount / sixesPool.length) * 100).toFixed(0) + "%" : "—";

    let curWinStreak = 0;
    let bestWinStreak = 0;
    let runWin = 0;
    let curLoseStreak = 0;
    let worstLoseStreak = 0;
    let runLose = 0;
    sixesPool.forEach((x) => {
      if (x.wl6 === "W") {
        runWin += 1;
        if (runWin > bestWinStreak) bestWinStreak = runWin;
        runLose = 0;
      } else if (x.wl6 === "L") {
        runLose += 1;
        if (runLose > worstLoseStreak) worstLoseStreak = runLose;
        runWin = 0;
      }
    });
    for (let i = sixesPool.length - 1; i >= 0; i--) {
      if (sixesPool[i].wl6 === "W") curWinStreak += 1;
      else if (sixesPool[i].wl6 === "L") break;
    }
    for (let i = sixesPool.length - 1; i >= 0; i--) {
      if (sixesPool[i].wl6 === "L") curLoseStreak += 1;
      else if (sixesPool[i].wl6 === "W") break;
    }

    const c6 = poolChrono.filter((x) => x.rarity === 6).length;
    const c5 = poolChrono.filter((x) => x.rarity === 5).length;
    const c4 = poolChrono.filter((x) => x.rarity === 4).length;
    const c3 = poolChrono.filter((x) => x.rarity === 3).length;
    const c2 = poolChrono.filter((x) => x.rarity === 2).length;
    const tot = poolChrono.length || 1;
    const r6p = (c6 / tot) * 100;
    const r5p = (c5 / tot) * 100;
    const r4p = (c4 / tot) * 100;
    const r3p = (c3 / tot) * 100;
    const r2p = poolChrono.length > 0 ? Math.max(0, 100 - r6p - r5p - r4p - r3p) : 0;

    const railHighlightsHtml = `
      <div class="tracker-rail-highlights">
        <div class="tracker-hl-row">
          <span>Early (≤43) / Soft (≥60)</span>
          <span class="tracker-hl-val">${earlyPct} / ${softPct}</span>
        </div>
        <div class="tracker-hl-row">
          <span>Win Streak (Current / Best)</span>
          <span class="tracker-hl-val tracker-val-good">${curWinStreak}W / ${bestWinStreak}W</span>
        </div>
        <div class="tracker-hl-row">
          <span>Lose Streak (Current / Worst)</span>
          <span class="tracker-hl-val tracker-val-bad">${curLoseStreak}L / ${worstLoseStreak}L</span>
        </div>
        <div class="tracker-rarity-stack" title="6✦ ${r6p.toFixed(1)}% • 5✦ ${r5p.toFixed(1)}% • 4✦ ${r4p.toFixed(1)}% • 3✦ ${r3p.toFixed(1)}% • 2✦ ${r2p.toFixed(1)}%">
          <div class="tracker-rarity-seg-6" style="width:${r6p.toFixed(2)}%"></div>
          <div class="tracker-rarity-seg-5" style="width:${r5p.toFixed(2)}%"></div>
          <div class="tracker-rarity-seg-4" style="width:${r4p.toFixed(2)}%"></div>
          <div class="tracker-rarity-seg-3" style="width:${r3p.toFixed(2)}%"></div>
          <div class="tracker-rarity-seg-2" style="width:${r2p.toFixed(2)}%"></div>
        </div>
        <div class="tracker-rarity-legend">
          <span><i class="tracker-dot is-6"></i>6✦ ${c6}</span>
          <span><i class="tracker-dot is-5"></i>5✦ ${c5}</span>
          <span><i class="tracker-dot is-4"></i>4✦ ${c4}</span>
          <span><i class="tracker-dot is-3"></i>3✦ ${c3}</span>
          <span><i class="tracker-dot is-2"></i>2✦ ${c2}</span>
        </div>
      </div>
    `;

    let activeSummary;
    if (selectedBanner) {
      const sample = activeChrono[0];
      const trk = sample ? data.getTrack(sample.trackKey) : { pity6: 0, guaranteed6: false };
      activeSummary = data.summarizeList(activeChrono, trk.pity6, trk.guaranteed6);
    } else {
      activeSummary = data.poolSummaries[selectedPool];
    }

    const activeTitle = selectedBanner
      ? selectedBanner
      : pools.find((p) => p.id === selectedPool)?.label || tr("tracker.totalSummary", "All Pools");

    const pityPct = Math.min(100, Math.round((activeSummary.currentPity6 / 70) * 100));
    // On a single banner view, compute avg from pulls on that banner (avoid carryover > total) & hide Current Pity
    const dispAvg6 = selectedBanner
      ? activeSummary.sixCount > 0 ? activeSummary.total / activeSummary.sixCount : 0
      : activeSummary.avg6;
    const dispAvg5 = selectedBanner
      ? activeSummary.fiveCount > 0 ? activeSummary.total / activeSummary.fiveCount : 0
      : activeSummary.avg5;

    const hideCurrentPity = selectedPool === "all" || selectedPool === "event" || selectedPool === "special" || Boolean(selectedBanner);
    const pityBadgeHtml = selectedPool === "ripples"
      ? ""
      : `<span class="tracker-badge-pill ${activeSummary.guaranteed6 ? "is-guaranteed" : "is-5050"}">${activeSummary.guaranteed6 ? escapeHtml(tr("tracker.guaranteed", "Guaranteed")) : escapeHtml(tr("tracker.fiftyFifty", "50/50"))}</span>`;
    const currentPityCardHtml = hideCurrentPity
      ? ""
      : `
        <div class="tracker-kpi-card">
          <div class="tracker-kpi-label">
            <span>${escapeHtml(tr("tracker.currentPity", "Current Pity"))}</span>
            ${pityBadgeHtml}
          </div>
          <div class="tracker-kpi-num">${activeSummary.currentPity6} <span style="font-size:0.78rem;color:var(--text-muted);font-family:var(--mono-font);">/ 70</span></div>
          <div class="tracker-pity-bar-wrap">
            <div class="tracker-pity-bar-track">
              <div class="tracker-pity-bar-fill" style="width:${pityPct}%"></div>
            </div>
          </div>
        </div>
      `;

    const kpiHtml = `
      <div class="tracker-kpi-grid ${hideCurrentPity ? "is-3col" : ""}">
        <div class="tracker-kpi-card is-highlight">
          <div class="tracker-kpi-label">
            <span>${escapeHtml(tr("tracker.summons", "Summons"))}</span>
          </div>
          <div class="tracker-kpi-num">${activeSummary.total.toLocaleString()}</div>
          <div class="tracker-kpi-foot">
            <span>6✦: ${activeSummary.sixCount} (${activeSummary.rate6.toFixed(2)}%)</span>
            <span>5✦: ${activeSummary.fiveCount} (${activeSummary.rate5.toFixed(2)}%)</span>
          </div>
        </div>

        <div class="tracker-kpi-card">
          <div class="tracker-kpi-label">
            <span>${escapeHtml(tr("tracker.sixStarStats", "6✦ Summary"))}</span>
            <span>${activeSummary.w6}W / ${activeSummary.l6}L${activeSummary.g6 ? ` / ${activeSummary.g6}G` : ""}</span>
          </div>
          <div class="tracker-kpi-num ${avgColorClass(dispAvg6, false)}">${dispAvg6 ? dispAvg6.toFixed(2) : "—"} <span style="font-size:0.7rem;color:var(--text-muted);font-family:var(--mono-font);">avg</span></div>
          <div class="tracker-kpi-foot">
            <span>${escapeHtml(tr("tracker.winRate5050", "50/50 WR"))}</span>
            <span class="${wrColorClass(activeSummary.wr6)}" style="font-weight:700;">${activeSummary.wr6 != null ? activeSummary.wr6.toFixed(2) + "%" : "—"}</span>
          </div>
        </div>

        <div class="tracker-kpi-card">
          <div class="tracker-kpi-label">
            <span>${escapeHtml(tr("tracker.fiveStarStats", "5✦ Summary"))}</span>
            <span>${activeSummary.w5}W / ${activeSummary.l5}L${activeSummary.g5 ? ` / ${activeSummary.g5}G` : ""}</span>
          </div>
          <div class="tracker-kpi-num ${avgColorClass(dispAvg5, true)}">${dispAvg5 ? dispAvg5.toFixed(2) : "—"} <span style="font-size:0.7rem;color:var(--text-muted);font-family:var(--mono-font);">avg</span></div>
          <div class="tracker-kpi-foot">
            <span>${escapeHtml(tr("tracker.winRate5050", "50/50 WR"))}</span>
            <span class="${wrColorClass(activeSummary.wr5)}" style="font-weight:700;">${activeSummary.wr5 != null ? activeSummary.wr5.toFixed(2) + "%" : "—"}</span>
          </div>
        </div>

        ${currentPityCardHtml}
      </div>
    `;

    // 6✦ Showcase (Timeline vs Compact Grid)
    const sixesDesc = activeDesc.filter((p) => p.rarity === 6);
    const recordsHtml =
      sixesDesc.length === 0
        ? `<div style="padding:14px;text-align:center;font-family:var(--mono-font);font-size:0.72rem;color:var(--text-muted);">${escapeHtml(tr("tracker.noPullsInCat", "No 6✦ pulls in this selection"))}</div>`
        : showcaseCompact
          ? `<div class="tracker-compact-grid">${sixesDesc
              .map((p) => {
                const pity = p.pity6 ?? 0;
                const pCls = pity <= 39 ? "" : pity <= 59 ? "is-mid" : "is-bad";
                const wlCls = p.wl6 === "W" || p.wl6 === "G" ? "is-win" : p.wl6 === "L" ? "is-lose" : "";
                const spark = p.wl6 === "W" ? `<span class="tracker-compact-spark">✦</span>` : "";
                return `
                  <div class="tracker-compact-item" data-select-banner="${escapeHtml(p.banner)}" data-c-name="${escapeHtml(getArcanistLabel(p.arcanist))}" data-c-banner="${escapeHtml(p.banner)}" data-c-pity="${pity}" data-c-wl="${escapeHtml(p.wl6)}" data-c-date="${escapeHtml(new Date(p.timestamp).toLocaleDateString())}">
                    <img src="${escapeHtml(getArcanistIcon(p.arcanist))}" alt="${escapeHtml(getArcanistLabel(p.arcanist))}" class="tracker-compact-avatar" loading="lazy" />
                    ${spark}
                    <span class="tracker-compact-pity ${pCls}">${p.pity6 ?? "?"}</span>
                  </div>
                `;
              })
              .join("")}</div>`
          : sixesDesc
              .map((p) => {
                const barPct = Math.min(100, Math.round(((p.pity6 || 0) / 70) * 100));
                return `
                  <div class="tracker-record-row">
                    <img src="${escapeHtml(getArcanistIcon(p.arcanist))}" alt="" class="tracker-record-avatar" loading="lazy" />
                    <div class="tracker-record-info">
                      <span class="tracker-record-name">${escapeHtml(getArcanistLabel(p.arcanist))}</span>
                      <button type="button" class="tracker-record-banner-btn" data-select-banner="${escapeHtml(p.banner)}" title="View banner pulls">${escapeHtml(p.banner)}</button>
                    </div>
                    <div class="tracker-record-bar-cell">
                      <div class="tracker-record-bar-track">
                        <div class="tracker-record-bar-fill ${pityBarClass(p.pity6 || 0)}" style="width:${barPct}%"></div>
                      </div>
                      <span class="tracker-record-pity-num ${pityColorClass(p.pity6)}">${p.pity6 ?? "?"}</span>
                    </div>
                    <div>${renderWlTag(p.wl6)}</div>
                    <div class="tracker-record-date">${new Date(p.timestamp).toLocaleDateString()}</div>
                  </div>
                `;
              })
              .join("");

    const hasDushuo = selectedBanner === "The Snow of Dushuo";
    const dushuoPickerHtml = hasDushuo && dushuoTargets.length > 0
      ? `<select id="tracker-dushuo-select" class="tracker-select-sm" title="Select your rate-up for The Snow of Dushuo">
          <option value="">Dushuo Rate-Up…</option>
          ${dushuoTargets.map((n) => `<option value="${escapeHtml(n)}" ${dushuoRateUp === n ? "selected" : ""}>${escapeHtml(getArcanistLabel(n))}</option>`).join("")}
        </select>`
      : "";

    // Category-specific pull numbers (#1..#N for the selected category/banner)
    const localNumMap = new Map();
    activeChrono.forEach((p, idx) => localNumMap.set(p._idx, idx + 1));

    // Banners in current category (every known banner in this category + any pulled banners)
    const bannerMap = new Map();
    const matchesSelectedPool = (cat) => {
      if (selectedPool === "all") return true;
      if (selectedPool === "standard") return cat === "standard" || cat === "beginner";
      return cat === selectedPool;
    };
    const trackerCnOn = typeof window.isCnEnabled === "function" ? window.isCnEnabled("tracker") : false;
    allBannerNames.forEach((rawName) => {
      const b = normalizeBannerName(rawName);
      if (!b) return;
      const key = b.toLowerCase();
      if (!trackerCnOn && globalBannerKeys.size > 0 && !globalBannerKeys.has(key) && !(BANNER_ALIASES[key] && globalBannerKeys.has(BANNER_ALIASES[key]))) return;
      if (key === "the myth at her fingertips" && bannerMap.has("myth at her fingertips")) return;
      if (key === "myth at her fingertips" && bannerMap.has("the myth at her fingertips")) return;
      const info = getBannerInfo(b);
      if (!matchesSelectedPool(info.category)) return;
      if (!bannerMap.has(key)) {
        bannerMap.set(key, { name: b, count: 0, sixCount: 0, lastTs: 0 });
      }
    });
    poolChrono.forEach((p) => {
      const b = normalizeBannerName(p.banner) || "Unknown";
      const key = b.toLowerCase();
      if (!bannerMap.has(key)) bannerMap.set(key, { name: b, count: 0, sixCount: 0, lastTs: 0 });
      const entry = bannerMap.get(key);
      entry.count += 1;
      if (p.rarity === 6) entry.sixCount += 1;
      if (p.timestamp > entry.lastTs) entry.lastTs = p.timestamp;
    });
    const categoryBanners = [...bannerMap.values()].sort((a, b) => {
      if (a.lastTs !== b.lastTs) return b.lastTs - a.lastTs;
      return a.name.localeCompare(b.name);
    });
    const showBannersToggleBtn = !selectedBanner && categoryBanners.length > 0;
    const isPoolBannersOpen = Boolean(categoryBannersOpen[selectedPool]);
    const categoryBannersHtml = showBannersToggleBtn
      ? `<div class="tracker-banner-collapse${isPoolBannersOpen ? " is-open" : ""}" id="tracker-banner-collapse" aria-hidden="${isPoolBannersOpen ? "false" : "true"}">
          <div class="tracker-banner-collapse-inner">
            <div class="tracker-banner-pills">${categoryBanners
              .map(
                (b) => `
                  <button type="button" class="tracker-banner-pill ${b.count === 0 ? "is-unpulled" : ""}" data-select-banner="${escapeHtml(b.name)}">
                    <span>${escapeHtml(b.name)}</span>
                    <span class="tracker-banner-pill-meta">${b.count}</span>
                    <span class="tracker-banner-pill-six ${b.sixCount === 0 ? "is-zero" : ""}">${b.sixCount} 6✦</span>
                  </button>`
              )
              .join("")}</div>
          </div>
        </div>`
      : "";

    const historyData = buildHistoryView(activeDesc, localNumMap, anomalies);

    const datalists = `
      <datalist id="tracker-arcanist-datalist">
        ${allArcanistNames.map((n) => `<option value="${escapeHtml(n)}"></option>`).join("")}
      </datalist>
      <datalist id="tracker-banner-datalist">
        ${allBannerNames.map((n) => `<option value="${escapeHtml(n)}"></option>`).join("")}
      </datalist>
    `;

    // Pity Distribution 6✦ (1..70, all orange) & 5✦ (1..20)
    const bins6 = Array.from({ length: 70 }, () => []);
    activeChrono.forEach((p) => {
      if (p.rarity === 6 && p.pity6 >= 1 && p.pity6 <= 70) {
        bins6[p.pity6 - 1].push(`${p.arcanist}\t${getArcanistLabel(p.arcanist)}\t${p.banner}`);
      }
    });
    const max6 = Math.max(1, ...bins6.map((b) => b.length));
    const total6InDist = bins6.reduce((s, b) => s + b.length, 0);
    const dist6Html = bins6
      .map((entries, idx) => {
        const cnt = entries.length;
        const hPct = cnt > 0 ? Math.max(6, Math.round((cnt / max6) * 100)) : 0;
        const pct = total6InDist > 0 ? ((cnt / total6InDist) * 100).toFixed(1) : "0.0";
        return `<div class="tracker-dist-col" data-dist-rarity="6" data-dist-pity="${idx + 1}" data-dist-count="${cnt}" data-dist-pct="${pct}" data-dist-entries="${escapeHtml(entries.join("\n"))}"><div class="tracker-dist-bar is-r6" style="height:${hPct}%"></div></div>`;
      })
      .join("");

    const bins5 = Array(20).fill(0);
    activeChrono.forEach((p) => {
      if (p.rarity === 5 && p.pity5 >= 1 && p.pity5 <= 20) bins5[p.pity5 - 1] += 1;
    });
    const max5 = Math.max(1, ...bins5);
    const total5InDist = bins5.reduce((s, c) => s + c, 0);
    const dist5Html = bins5
      .map((cnt, idx) => {
        const hPct = cnt > 0 ? Math.max(6, Math.round((cnt / max5) * 100)) : 0;
        const pct = total5InDist > 0 ? ((cnt / total5InDist) * 100).toFixed(1) : "0.0";
        return `<div class="tracker-dist-col" data-dist-rarity="5" data-dist-pity="${idx + 1}" data-dist-count="${cnt}" data-dist-pct="${pct}"><div class="tracker-dist-bar is-r5" style="height:${hPct}%"></div></div>`;
      })
      .join("");

    const distSectionHtml = `
      <div class="tracker-dist-grid">
        <div class="tracker-dist-card">
          <div class="tracker-dist-title">
            <span>Pity Distribution 6✦</span>
            <span style="font-family:var(--mono-font);font-size:0.65rem;color:rgb(var(--t-8f8a83));">${sixesDesc.length}</span>
          </div>
          <div class="tracker-dist-bars">${dist6Html}</div>
          <div class="tracker-dist-axis"><span>1</span><span style="left:${((20 - 0.5) / 70 * 100).toFixed(2)}%">20</span><span style="left:${((40 - 0.5) / 70 * 100).toFixed(2)}%">40</span><span style="left:${((60 - 0.5) / 70 * 100).toFixed(2)}%">60</span><span>70</span></div>
        </div>
        <div class="tracker-dist-card">
          <div class="tracker-dist-title">
            <span>Pity Distribution 5✦</span>
            <span style="font-family:var(--mono-font);font-size:0.65rem;color:rgb(var(--t-8f8a83));">${activeSummary.fiveCount}</span>
          </div>
          <div class="tracker-dist-bars">${dist5Html}</div>
          <div class="tracker-dist-axis"><span>1</span><span style="left:${((5 - 0.5) / 20 * 100).toFixed(2)}%">5</span><span style="left:${((10 - 0.5) / 20 * 100).toFixed(2)}%">10</span><span style="left:${((15 - 0.5) / 20 * 100).toFixed(2)}%">15</span><span>20</span></div>
        </div>
      </div>
    `;

    return `
      <aside class="tracker-rail">
        <div class="tracker-rail-section-head">
          <span>${escapeHtml(tr("tracker.allCategories", "Summon Pools"))}</span>
        </div>
        ${railPoolsHtml}
        <div class="tracker-rail-sep"></div>
        <div class="tracker-rail-section-head">
          <span>Overview Stats</span>
        </div>
        ${railHighlightsHtml}
      </aside>

      <section class="tracker-detail">
        <div class="tracker-detail-head">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            ${selectedBanner ? `<button type="button" class="btn btn-secondary btn-sm" id="tracker-back-pool">← Back</button>` : ""}
            <h3 class="tracker-detail-title">${escapeHtml(activeTitle)}</h3>
            ${showBannersToggleBtn ? `<button type="button" class="btn btn-secondary btn-sm" id="tracker-banners-toggle">Banners (${categoryBanners.length}) ${isPoolBannersOpen ? "▴" : "▾"}</button>` : ""}
          </div>
          <span class="tracker-detail-subtitle">${escapeHtml(tr("tracker.dropHint", "Drop screenshots anywhere to scan"))}</span>
        </div>

        ${categoryBannersHtml}

        ${kpiHtml}

        <div class="tracker-section">
          <div class="tracker-section-head">
            <h4 class="tracker-section-title">${escapeHtml(tr("tracker.showcase6", "6✦ Showcase"))} (${sixesDesc.length})</h4>
            <div style="display:flex;align-items:center;gap:8px;">
              ${dushuoPickerHtml}
              <button type="button" class="btn btn-secondary btn-sm" id="tracker-compact-toggle">${showcaseCompact ? "Timeline View" : "Compact View"}</button>
            </div>
          </div>
          <div class="tracker-records-list">${recordsHtml}</div>
        </div>

        ${distSectionHtml}

        <div class="tracker-section">
          <div class="tracker-section-head">
            <h4 class="tracker-section-title">${escapeHtml(tr("tracker.historyEditor", "Summon Log"))} <span id="tracker-history-count">(${historyData.filteredCount})</span></h4>
            <div class="tracker-filter-bar">
              <button type="button" class="btn btn-secondary btn-sm" id="tracker-add-pull-btn">${escapeHtml(tr("tracker.addPull", "+ Add Pull"))}</button>
              <input type="text" id="tracker-history-search" class="search-input" style="max-width:210px;height:28px;" placeholder="${escapeHtml(tr("tracker.search", "Search arcanist or banner..."))}" value="${escapeHtml(historySearch)}" />
              <div class="filter-btn-group" id="tracker-history-rarity-group">
                ${[6, 5, 4, 3, 2]
                  .map((r) => `<button type="button" class="filter-btn ${historyRarities.has(r) ? "active" : ""}" data-history-rarity="${r}">${r}✦</button>`)
                  .join("")}
              </div>
            </div>
          </div>

          ${datalists}
          <div class="tracker-history-table-wrap">
            <table class="tracker-history-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>${escapeHtml(tr("tracker.arcanist", "Name"))}</th>
                  <th>${escapeHtml(tr("tracker.banner", "Type"))}</th>
                  <th>${escapeHtml(tr("tracker.pity", "Pity"))}</th>
                  <th>${escapeHtml(tr("tracker.date", "Summon Time"))}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody id="tracker-history-tbody">${historyData.rowsHtml}</tbody>
            </table>
          </div>
          <div class="tracker-pagination" id="tracker-history-pagination">
            ${historyData.paginationHtml}
          </div>
        </div>
      </section>
    `;
  }

  function formatGameTimestamp(ts) {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return "—";
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function buildHistoryView(activeDesc, localNumMap, anomalies) {
    const q = historySearch.trim().toLowerCase();
    const filteredHistory = activeDesc.filter((p) => {
      if (historyRarities.size > 0 && !historyRarities.has(p.rarity)) return false;
      if (q) {
        const hay = `${p.arcanist} ${getArcanistLabel(p.arcanist)} ${p.banner}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filteredHistory.length / HISTORY_PAGE_SIZE));
    if (historyPage > totalPages) historyPage = totalPages;
    const start = (historyPage - 1) * HISTORY_PAGE_SIZE;
    const pageRows = filteredHistory.slice(start, start + HISTORY_PAGE_SIZE);

    const rowsHtml = pageRows
      .map((p) => {
        const dispNum = localNumMap.get(p._idx) ?? p.pullNumber;
        const isEditing = editingRowIndex === p._idx;
        const isAnomaly = anomalies.has(p.timestamp);
        const rowClass = `${p.rarity === 6 ? "is-r6" : p.rarity === 5 ? "is-r5" : ""} ${isAnomaly ? "is-anomaly" : ""}`;
        if (isEditing) {
          const dtLocal = new Date(p.timestamp - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19);
          return `
            <tr class="${rowClass}">
              <td>#${dispNum}</td>
              <td><input type="text" id="tracker-edit-arcanist" class="tracker-inline-input" list="tracker-arcanist-datalist" value="${escapeHtml(p.arcanist)}" style="width:140px;" /></td>
              <td><input type="text" id="tracker-edit-banner" class="tracker-inline-input" list="tracker-banner-datalist" value="${escapeHtml(p.banner)}" style="width:170px;" /></td>
              <td>-</td>
              <td><input type="datetime-local" step="1" id="tracker-edit-date" class="tracker-inline-input" value="${dtLocal}" /></td>
              <td style="white-space:nowrap;">
                <div class="tracker-row-actions">
                  <button type="button" class="btn btn-secondary btn-sm tracker-btn-accent tracker-row-save-btn" data-save-idx="${p._idx}">${escapeHtml(tr("tracker.save", "Save"))}</button>
                  <button type="button" class="btn btn-secondary btn-icon-tool tracker-row-icon-btn" data-cancel-edit="1" title="Cancel" aria-label="Cancel">✕</button>
                </div>
              </td>
            </tr>
          `;
        }
        const pityCell = p.rarity === 6 ? `<span style="color:rgb(var(--t-dd9925));font-weight:700;">${p.pity6}</span>` : p.rarity === 5 ? `<span style="color:rgb(var(--t-c7af6c));font-weight:700;">${p.pity5}</span>` : "—";
        const starTag = p.rarity >= 5 ? ` (${p.rarity}✦)` : "";
        return `
          <tr class="${rowClass}" data-pull-key="${p.timestamp}|${p._idx}">
            <td>#${dispNum}</td>
            <td class="tracker-cell-name">
              <div style="display:flex;align-items:center;justify-content:center;gap:7px;">
                <img src="${escapeHtml(getArcanistIcon(p.arcanist))}" alt="" class="tracker-pull-avatar" loading="lazy" />
                <span>${escapeHtml(getArcanistLabel(p.arcanist))}${starTag}</span>
              </div>
            </td>
            <td>${escapeHtml(p.banner)}</td>
            <td>${pityCell}</td>
            <td style="font-family:var(--mono-font);font-size:0.72rem;color:rgb(var(--t-b5b5b3));">${formatGameTimestamp(p.timestamp)}</td>
            <td style="white-space:nowrap;">
              <div class="tracker-row-actions">
                <button type="button" class="btn btn-secondary btn-icon-tool tracker-row-icon-btn" data-edit-idx="${p._idx}" title="Edit" aria-label="Edit">
                  <img src="images/random_icon/options.png" alt="" class="tracker-row-icon-img" />
                </button>
                <button type="button" class="btn btn-secondary btn-icon-tool tracker-row-icon-btn" data-del-idx="${p._idx}" title="${escapeHtml(tr("tracker.delete", "Delete"))}" aria-label="${escapeHtml(tr("tracker.delete", "Delete"))}" style="color:#E2726B;">✕</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    const paginationHtml = `
      <button type="button" class="btn btn-secondary btn-sm" id="tracker-page-prev" ${historyPage <= 1 ? "disabled" : ""}>‹</button>
      <span>${historyPage} / ${totalPages}</span>
      <button type="button" class="btn btn-secondary btn-sm" id="tracker-page-next" ${historyPage >= totalPages ? "disabled" : ""}>›</button>
    `;

    return {
      filteredCount: filteredHistory.length,
      rowsHtml,
      paginationHtml,
    };
  }

  function bindHistoryRowEvents() {
    document.getElementById("tracker-page-prev")?.addEventListener("click", () => {
      if (historyPage > 1) {
        historyPage -= 1;
        renderTracker();
        slideHistoryPage(-1);
      }
    });

    document.getElementById("tracker-page-next")?.addEventListener("click", () => {
      historyPage += 1;
      renderTracker();
      slideHistoryPage(1);
    });

    document.querySelectorAll("[data-edit-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        editingRowIndex = Number(btn.dataset.editIdx);
        renderTracker();
      });
    });

    document.querySelectorAll("[data-cancel-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        editingRowIndex = -1;
        renderTracker();
      });
    });

    document.querySelectorAll("[data-save-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.saveIdx);
        const arc = normalizeArcanistName(document.getElementById("tracker-edit-arcanist")?.value);
        const ban = String(document.getElementById("tracker-edit-banner")?.value || "").trim();
        const dtStr = document.getElementById("tracker-edit-date")?.value;
        const ts = dtStr ? new Date(dtStr).getTime() : pulls[idx].timestamp;
        if (!arc || !ban || isNaN(ts)) return;
        pulls[idx] = {
          ...pulls[idx],
          arcanist: arc,
          rarity: getArcanistRarity(arc, pulls[idx].rarity),
          banner: ban,
          timestamp: ts,
        };
        editingRowIndex = -1;
        savePullsToStorage();
        renderTracker();
      });
    });

    document.querySelectorAll("[data-del-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.delIdx);
        const [removed] = pulls.splice(idx, 1);
        editingRowIndex = -1;
        savePullsToStorage();
        renderTracker();
        notify(tr("toast.pullDeleted", "Pull deleted."), {
          undo: () => {
            pulls.splice(Math.min(idx, pulls.length), 0, removed);
            savePullsToStorage();
            renderTracker();
          },
        });
      });
    });
  }

  function bindSplitEvents(data, anomalies) {
    document.querySelectorAll("[data-select-pool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rail = btn.closest(".tracker-rail");
        const from = poolCardBox(rail?.querySelector(".tracker-pool-card.is-active"));
        const to = poolCardBox(btn);
        const changed = selectedPool !== btn.dataset.selectPool || !!selectedBanner;
        selectedPool = btn.dataset.selectPool;
        selectedBanner = null;
        historyPage = 1;
        trackerMobileView = "detail";
        renderTracker();
        if (changed) animatePoolSwitch(from, to);
      });
    });

    document.querySelectorAll("[data-select-banner]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const bName = btn.dataset.selectBanner;
        selectedBanner = selectedBanner === bName ? null : bName;
        historyPage = 1;
        trackerMobileView = "detail";
        renderTracker();
        animatePoolSwitch();
      });
    });

    document.getElementById("tracker-back-pool")?.addEventListener("click", () => {
      selectedBanner = null;
      historyPage = 1;
      renderTracker();
      animatePoolSwitch();
    });

    document.getElementById("tracker-banners-toggle")?.addEventListener("click", (e) => {
      const opening = !categoryBannersOpen[selectedPool];
      categoryBannersOpen[selectedPool] = opening;
      try {
        localStorage.setItem(CATEGORY_BANNERS_KEY, JSON.stringify(categoryBannersOpen));
      } catch {}
      const collapse = document.getElementById("tracker-banner-collapse");
      const btn = e.currentTarget;
      if (collapse) {
        collapse.classList.toggle("is-open", opening);
        collapse.setAttribute("aria-hidden", opening ? "false" : "true");
        if (btn) {
          btn.setAttribute("aria-expanded", opening ? "true" : "false");
          btn.textContent = btn.textContent.replace(/[▾▴]/, opening ? "▴" : "▾");
        }
      } else {
        renderTracker();
      }
    });

    document.getElementById("tracker-compact-toggle")?.addEventListener("click", () => {
      showcaseCompact = !showcaseCompact;
      localStorage.setItem(COMPACT_VIEW_KEY, showcaseCompact ? "1" : "0");
      renderTracker();
    });

    document.getElementById("tracker-dushuo-select")?.addEventListener("change", (e) => {
      dushuoRateUp = e.target.value;
      localStorage.setItem(DUSHUO_RATEUP_KEY, dushuoRateUp);
      renderTracker();
    });

    // Chess-piece-style hover tooltip for Pity Distribution bars
    let distTip = document.getElementById("tracker-dist-tooltip");
    if (!distTip) {
      distTip = document.createElement("div");
      distTip.id = "tracker-dist-tooltip";
      distTip.className = "tracker-dist-tooltip";
      document.body.appendChild(distTip);
    }
    document.querySelectorAll(".tracker-dist-col").forEach((col) => {
      col.addEventListener("mouseenter", () => {
        const rarity = col.dataset.distRarity;
        const pity = col.dataset.distPity;
        const count = Number(col.dataset.distCount || 0);
        const pct = col.dataset.distPct;
        const rawEntries = col.dataset.distEntries || "";
        const entriesHtml =
          rarity === "6" && rawEntries
            ? `<div class="tracker-dist-tip-list">${rawEntries
                .split("\n")
                .map((line) => {
                  const [key, label, ban] = line.split("\t");
                  const icon = getArcanistIcon(key);
                  return `<div class="tracker-dist-tip-row">${icon ? `<img src="${escapeHtml(icon)}" alt="" class="tracker-dist-tip-avatar" />` : ""}<span class="tracker-dist-tip-name">${escapeHtml(label || key)}</span><span class="tracker-dist-tip-ban">${escapeHtml(ban || "")}</span></div>`;
                })
                .join("")}</div>`
            : "";
        distTip.innerHTML = `
          <div style="font-weight: 700; color: #fff; margin-bottom: 2px;">Pity ${pity} (${rarity}✦)</div>
          <div>${count} character${count === 1 ? "" : "s"} (${pct}%)</div>
          ${entriesHtml}
        `;
        distTip.style.display = "block";
        const r = col.getBoundingClientRect();
        const tw = distTip.offsetWidth;
        const th = distTip.offsetHeight;
        const left = Math.max(8, Math.min(window.innerWidth - tw - 8, r.left + r.width / 2 - tw / 2));
        const top = Math.max(8, r.top - th - 8);
        distTip.style.left = `${left}px`;
        distTip.style.top = `${top}px`;
      });
      col.addEventListener("mouseleave", () => {
        distTip.style.display = "none";
      });
    });

    document.querySelectorAll(".tracker-compact-item").forEach((item) => {
      item.addEventListener("mouseenter", () => {
        const name = item.dataset.cName || "";
        const banner = item.dataset.cBanner || "";
        const pity = item.dataset.cPity || "?";
        const wl = item.dataset.cWl || "-";
        const date = item.dataset.cDate || "";
        const wlText = wl === "W" ? "WIN 50/50" : wl === "L" ? "LOSE 50/50" : wl === "G" ? "GUARANTEED" : "";
        distTip.innerHTML = `
          <div style="font-weight: 700; color: #fff; margin-bottom: 2px;">${escapeHtml(name)}</div>
          <div style="color:#9a9a9a;margin-bottom:4px;">${escapeHtml(banner)}</div>
          <div>Pity: <span style="color:#fff;font-weight:700;">${escapeHtml(pity)}</span></div>
          ${wlText ? `<div>${wlText}</div>` : ""}
          ${date ? `<div style="color:#9a9a9a;">${escapeHtml(date)}</div>` : ""}
        `;
        distTip.style.display = "block";
        const r = item.getBoundingClientRect();
        const tw = distTip.offsetWidth;
        const th = distTip.offsetHeight;
        const left = Math.max(8, Math.min(window.innerWidth - tw - 8, r.left + r.width / 2 - tw / 2));
        const top = Math.max(8, r.top - th - 8);
        distTip.style.left = `${left}px`;
        distTip.style.top = `${top}px`;
      });
      item.addEventListener("mouseleave", () => {
        distTip.style.display = "none";
      });
      item.addEventListener("click", () => {
        distTip.style.display = "none";
      });
    });

    const poolChrono = data.byPool[selectedPool] || data.chrono;
    const activeChrono = selectedBanner ? poolChrono.filter((x) => x.banner === selectedBanner) : poolChrono;
    const activeDesc = [...activeChrono].reverse();
    const localNumMap = new Map();
    activeChrono.forEach((p, idx) => localNumMap.set(p._idx, idx + 1));

    document.getElementById("tracker-history-search")?.addEventListener("input", (e) => {
      historySearch = e.target.value;
      historyPage = 1;
      const view = buildHistoryView(activeDesc, localNumMap, anomalies);
      const countEl = document.getElementById("tracker-history-count");
      const tbodyEl = document.getElementById("tracker-history-tbody");
      const pagEl = document.getElementById("tracker-history-pagination");
      if (countEl) countEl.textContent = `(${view.filteredCount})`;
      if (tbodyEl) tbodyEl.innerHTML = view.rowsHtml;
      if (pagEl) pagEl.innerHTML = view.paginationHtml;
      bindHistoryRowEvents();
    });
    document.getElementById("tracker-add-pull-btn")?.addEventListener("click", addManualPull);

    document.querySelectorAll("[data-history-rarity]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const r = Number(btn.dataset.historyRarity);
        if (historyRarities.has(r)) historyRarities.delete(r);
        else historyRarities.add(r);
        try {
          localStorage.setItem(HISTORY_RARITIES_KEY, JSON.stringify([...historyRarities]));
        } catch {}
        historyPage = 1;
        // The dropdown is rebuilt with the board: keep it open across the re-render.
        reopenHistoryRarityMenu = !!document.getElementById("tracker-history-rarity-group-menu")?.matches(":popover-open");
        const before = snapshotHistoryRows();
        renderTracker();
        playHistoryRows(before);
      });
    });
    if (typeof buildFilterDropdown === "function" && document.getElementById("tracker-history-rarity-group")) {
      buildFilterDropdown({ group: "tracker-history-rarity-group", title: "field.rarity", multi: true });
      if (reopenHistoryRarityMenu) {
        reopenHistoryRarityMenu = false;
        const menu = document.getElementById("tracker-history-rarity-group-menu");
        if (menu) {
          // Re-shown on the same spot, so it should not pop in a second time.
          menu.classList.add("is-reopened");
          menu.addEventListener("toggle", (e) => { if (e.newState === "closed") menu.classList.remove("is-reopened"); });
          try { menu.showPopover(); } catch {}
        }
      }
    }

    bindHistoryRowEvents();
  }

  async function addManualPull() {
    await ensureMetadataLoaded();
    const modal = document.getElementById("tracker-add-modal");
    if (!modal) return;
    const arcSelect = document.getElementById("tracker-add-arcanist");
    const rarSelect = document.getElementById("tracker-add-rarity");
    const banSelect = document.getElementById("tracker-add-banner");
    const dtInput = document.getElementById("tracker-add-date");
    const trackerCnOn = typeof window.isCnEnabled === "function" ? window.isCnEnabled("tracker") : false;
    if (arcSelect) {
      const sortedArcs = allArcanistNames
        .filter((n) => trackerCnOn || !cnOnlyChars.has(n))
        .sort((a, b) => getArcanistLabel(a).localeCompare(getArcanistLabel(b)));
      arcSelect.innerHTML = `<option value="">— Select Arcanist —</option>${sortedArcs
        .map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(getArcanistLabel(n))}</option>`)
        .join("")}`;
      arcSelect.value = "";
    }
    if (rarSelect) rarSelect.value = "6";
    if (banSelect) {
      const defaultBan = selectedBanner || "Amongst the Lake";
      const visibleBans = allBannerNames.filter(
        (b) => trackerCnOn || globalBannerKeys.size === 0 || globalBannerKeys.has(String(b).toLowerCase())
      );
      const bans = visibleBans.includes(defaultBan) ? visibleBans : [defaultBan, ...visibleBans];
      banSelect.innerHTML = bans
        .map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`)
        .join("");
      banSelect.value = defaultBan;
    }
    if (dtInput) {
      const now = new Date();
      dtInput.value = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
    }
    if (typeof window.enhanceDiscordSelect === "function") {
      [arcSelect, rarSelect, banSelect].forEach((el) => {
        if (!el) return;
        window.enhanceDiscordSelect(el);
        if (el._discordSync) el._discordSync();
      });
    }
    modal.style.display = "flex";
    const focusTarget = arcSelect?.classList.contains("is-enhanced-native") ? arcSelect.nextElementSibling : arcSelect;
    focusTarget?.focus();
  }

  function closeAddPullModal() {
    const modal = document.getElementById("tracker-add-modal");
    if (modal) modal.style.display = "none";
  }

  /* ---------------- Dual Export / Import ---------------- */

  function downloadJson(filename, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 0);
  }

  function stampForFilename() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  }

  function exportNativeJson() {
    const data = computeAnalytics();
    const g = data.poolSummaries.all;
    const payload = {
      app: "sothebys-mansion",
      kind: "pull-tracker",
      version: 1,
      exportedAt: new Date().toISOString(),
      summary: {
        totalPulls: g.total,
        sixStars: g.sixCount,
        fiveStars: g.fiveCount,
        sixStarAvg: Number(g.avg6.toFixed(2)),
        sixStar5050WinRate: g.wr6 != null ? Number(g.wr6.toFixed(2)) : null,
      },
      pulls: data.chrono.map((p) => ({
        id: p.id || `p_${p.timestamp}_${p.pullNumber}`,
        arcanist: p.arcanist,
        rarity: p.rarity,
        banner: p.banner,
        category: p.category,
        timestamp: p.timestamp,
        iso: new Date(p.timestamp).toISOString(),
      })),
    };
    downloadJson(`sotheby_pulls_${stampForFilename()}.json`, payload);
    notify(`Exported ${payload.pulls.length} pulls (Sotheby JSON).`);
  }

  function exportKornblumeJson() {
    const desc = computeAnalytics().desc;
    const kornPulls = desc.map((p) => ({
      ArcanistName: p.arcanist,
      Rarity: getArcanistRarity(p.arcanist, p.rarity),
      BannerType: p.banner,
      Timestamp: p.timestamp,
    }));
    downloadJson(`kornblume_pulls_${stampForFilename()}.json`, {
      pulls: JSON.stringify({ data: kornPulls }),
    });
    notify(`Exported ${kornPulls.length} pulls (Kornblume format).`);
  }

  /** Pulls the app can date: a timestamp outside this range cannot be exported. */
  function isUsableTimestamp(ts) {
    return Number.isFinite(ts) && ts > Date.UTC(2020, 0, 1) && ts < Date.UTC(2100, 0, 1);
  }

  /**
   * Put an imported list in. An empty one is refused; over saved pulls the reader
   * picks Merge (add what is missing) or Replace.
   */
  function confirmImport(imported) {
    if (!imported.length) throw new Error(tr("tracker.importEmpty", "no pulls found in this file"));
    const commit = (list) => {
      pulls = list;
      selectedPool = "all";
      selectedBanner = null;
      historyPage = 1;
      savePullsToStorage();
      renderTracker();
      notify(tr("tracker.importDone", "{n} pulls saved.").replace("{n}", String(pulls.length)));
    };
    if (!pulls.length || typeof showConfirmModal !== "function") {
      commit(imported);
      return;
    }
    const sig = (p) => `${p.timestamp}|${p.arcanist}|${p.banner}`;
    const merge = () => {
      const held = new Map();
      pulls.forEach((p) => held.set(sig(p), (held.get(sig(p)) || 0) + 1));
      // A ten-pull can hold the same arcanist twice, so count copies rather than names.
      const missing = imported.filter((p) => {
        const left = held.get(sig(p)) || 0;
        if (left > 0) held.set(sig(p), left - 1);
        return left === 0;
      });
      commit([...pulls, ...missing].sort((a, b) => a.timestamp - b.timestamp));
    };
    showConfirmModal(
      tr("tracker.importTitle", "Import pulls"),
      tr("tracker.importMsg", "You have {now} saved pulls and this file has {next}.")
        .replace("{now}", String(pulls.length))
        .replace("{next}", String(imported.length)),
      () => commit(imported),
      { yesLabel: tr("tracker.importReplace", "Replace"), alt: { label: tr("tracker.importMerge", "Merge"), onPick: merge } }
    );
  }

  function importNativeFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || "{}"));
        const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.pulls) ? parsed.pulls : null;
        if (!list) throw new Error("Invalid Sotheby pull JSON");
        const imported = list
          .filter((x) => x && (x.arcanist || x.ArcanistName) && (x.banner || x.BannerType))
          .map((x, idx) => {
            const arc = normalizeArcanistName(x.arcanist || x.ArcanistName);
            const ban = normalizeBannerName(x.banner || x.BannerType);
            const ts = Number(x.timestamp ?? x.Timestamp);
            return {
              id: x.id || `imp_${ts}_${idx}`,
              arcanist: arc,
              rarity: getArcanistRarity(arc, x.rarity ?? x.Rarity),
              banner: ban,
              timestamp: ts,
            };
          })
          .filter((x) => isUsableTimestamp(x.timestamp));
        confirmImport(imported);
      } catch (e) {
        notify(`Import failed: ${e.message}`);
      }
    };
    reader.readAsText(file);
  }

  function importKornblumeFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || "{}"));
        let rawList = null;
        if (typeof parsed.pulls === "string") {
          const inner = JSON.parse(parsed.pulls);
          rawList = inner.data || inner;
        } else if (parsed.pulls && Array.isArray(parsed.pulls.data)) {
          rawList = parsed.pulls.data;
        } else if (Array.isArray(parsed.data)) {
          rawList = parsed.data;
        } else if (Array.isArray(parsed)) {
          rawList = parsed;
        }
        if (!Array.isArray(rawList)) throw new Error("No Kornblume pulls array found");

        const imported = rawList
          .filter((x) => x && x.ArcanistName && x.BannerType && isUsableTimestamp(Number(x.Timestamp)))
          .map((x, idx) => {
            const arc = normalizeArcanistName(x.ArcanistName);
            return {
              id: `korn_${x.Timestamp}_${idx}`,
              arcanist: arc,
              rarity: getArcanistRarity(arc, x.Rarity),
              banner: normalizeBannerName(x.BannerType),
              timestamp: Number(x.Timestamp),
            };
          });
        // Kornblume stores pulls newest-first; reverse to oldest-first for accurate 10-pull pity
        if (imported.length > 1 && imported[0].timestamp >= imported[imported.length - 1].timestamp) {
          imported.reverse();
        }
        confirmImport(imported);
      } catch (e) {
        notify(`Kornblume import failed: ${e.message}`);
      }
    };
    reader.readAsText(file);
  }

  /* ---------------- OCR & Preprocessing ---------------- */

  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = TESSERACT_CDN;
      s.async = true;
      s.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error("Tesseract failed to load")));
      s.onerror = () => reject(new Error("Could not load Tesseract.js from CDN"));
      document.head.appendChild(s);
    });
  }

  /**
   * Load a screenshot onto a canvas at a size Tesseract reads well. Nothing is cropped:
   * the table is found from the text itself, so any resolution or aspect ratio works.
   * Returns the blob for the full-page pass and the colour canvas for re-reading cells.
   */
  function preprocessCanvas(file, mode) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          // Small phone screenshots are scaled up so text is ~1080p sized; huge ones are scaled down.
          const scale = img.height < 1000 ? Math.min(2.5, 1080 / img.height) : img.width > 2560 ? 2560 / img.width : 1;
          const w = Math.round(img.width * scale);
          const h = Math.round(img.height * scale);
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) return reject(new Error("Canvas context unavailable"));
          ctx.drawImage(img, 0, 0, w, h);

          if (mode !== "contrast") {
            return canvas.toBlob((blob) => resolve({ blob: blob || file, canvas, w, h }), "image/png");
          }

          // High-contrast grayscale preserving both dark charcoal AND burnt-orange 6✦ names on light parchment
          const outCanvas = document.createElement("canvas");
          outCanvas.width = w;
          outCanvas.height = h;
          const outCtx = outCanvas.getContext("2d", { willReadFrequently: true });
          outCtx.drawImage(canvas, 0, 0);
          const outData = outCtx.getImageData(0, 0, w, h);
          const d = outData.data;
          for (let i = 0; i < d.length; i += 4) {
            const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
            const val = lum > 175 ? 255 : Math.max(0, Math.round((lum - 40) * 1.3));
            d[i] = d[i + 1] = d[i + 2] = val;
          }
          outCtx.putImageData(outData, 0, 0);
          outCanvas.toBlob((blob) => resolve({ blob: blob || file, canvas, w, h }), "image/png");
        };
        img.onerror = reject;
        img.src = ev.target.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  /**
   * Crop one table cell, turn coloured text (orange 6✦, gold 5✦) dark on light and
   * enlarge it, so a single-line OCR pass can read names the full-page pass missed.
   */
  function buildCellCanvas(srcCanvas, cell) {
    const sx = Math.max(0, Math.round(cell.x));
    const sy = Math.max(0, Math.round(cell.y));
    const sw = Math.min(srcCanvas.width - sx, Math.round(cell.w));
    const sh = Math.min(srcCanvas.height - sy, Math.round(cell.h));
    if (sw < 4 || sh < 4) return null;
    const k = Math.max(1, Math.min(4, 120 / sh));
    const out = document.createElement("canvas");
    out.width = Math.round(sw * k);
    out.height = Math.round(sh * k);
    const ctx = out.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
    const data = ctx.getImageData(0, 0, out.width, out.height);
    const d = data.data;
    // Darkest channel: coloured and dark text both become dark, the pale parchment stays light.
    const hist = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 4) {
      const v = Math.min(d[i], d[i + 1], d[i + 2]);
      d[i] = v;
      hist[v] += 1;
    }
    const total = d.length / 4;
    let lo = 0;
    let hi = 255;
    for (let acc = 0; lo < 255 && acc + hist[lo] <= total * 0.02; lo += 1) acc += hist[lo];
    for (let acc = 0; hi > 0 && acc + hist[hi] <= total * 0.02; hi -= 1) acc += hist[hi];
    const span = Math.max(1, hi - lo);
    for (let i = 0; i < d.length; i += 4) {
      const v = Math.max(0, Math.min(255, Math.round(((d[i] - lo) * 255) / span)));
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    ctx.putImageData(data, 0, 0);
    return out;
  }

  function levenshtein(a, b) {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    const dp = Array.from({ length: n + 1 }, (_, i) => i);
    for (let i = 1; i <= m; i++) {
      let prev = i - 1;
      dp[0] = i;
      for (let j = 1; j <= n; j++) {
        const tmp = dp[j];
        dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
        prev = tmp;
      }
    }
    return dp[n];
  }

  function fuzzyScore(query, candidates) {
    const q = query.trim().toLowerCase();
    if (!q) return { best: null, score: Infinity };
    let best = null;
    let bestScore = Infinity;
    for (const c of candidates) {
      const cl = c.toLowerCase();
      if (cl === q) return { best: c, score: 0 };
      const norm = levenshtein(q, cl) / Math.max(q.length, cl.length, 1);
      if (norm < bestScore) {
        bestScore = norm;
        best = c;
      }
    }
    return { best, score: bestScore };
  }

  function bestFuzzyMatch(query, candidates) {
    const { best, score } = fuzzyScore(query, candidates);
    return score <= 0.45 ? best : null;
  }

  /** "Huntsworn Lilya(6✦)" -> "Huntsworn Lilya"; trims stray marks OCR adds around words. */
  function cleanOcrToken(text) {
    return String(text || "")
      .replace(/[([{].*$/, "")
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.]+$/gu, "")
      .trim();
  }

  /**
   * Find a known name inside a run of OCR words that may also hold text from next to
   * the table (side menu labels, separators). The whole run is tried first, then every
   * shorter run of neighbouring words, longest first, so "Ripples on the Water Sputnik"
   * gives "Sputnik" and "Huntsworn Lilya" is not cut down to "Lilya".
   */
  function matchNameInTokens(rawTokens, candidates) {
    const tokens = rawTokens.map(cleanOcrToken).filter(Boolean);
    if (tokens.length === 0) return null;
    const accept = (text, maxScore) => {
      const { best, score } = fuzzyScore(text, candidates);
      if (!best || score > maxScore) return null;
      // One or two letter names ("X", "J", "37") only count when the whole cell is exactly that.
      if (best.length <= 2 && (score > 0 || tokens.length !== 1)) return null;
      return { name: best, score };
    };
    const whole = accept(tokens.join(" "), 0.4);
    if (whole) return whole.name;
    for (let len = Math.min(tokens.length - 1, 4); len >= 1; len -= 1) {
      let pick = null;
      for (let i = 0; i + len <= tokens.length; i += 1) {
        const text = tokens.slice(i, i + len).join(" ");
        if (text.replace(/\s/g, "").length < 3 && len === 1 && tokens.length > 1) continue;
        const hit = accept(text, 0.34);
        if (hit && (!pick || hit.score < pick.score)) pick = hit;
      }
      if (pick) return pick.name;
    }
    return null;
  }

  /** "2026-12-17 10:26:44" (with OCR's stray or missing separators) -> epoch ms, or NaN. */
  function parseRecordTime(text) {
    const m = String(text || "").match(/(\d{4})\s*[-.]?\s*(\d{2})\s*[-.]?\s*(\d{2})\s*(\d{2})\s*[:.]?\s*(\d{2})\s*[:.]?\s*(\d{2})/);
    return m ? new Date(`${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`).getTime() : NaN;
  }

  function median(list) {
    if (list.length === 0) return NaN;
    const s = [...list].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }

  /**
   * Read the Summon Record table from Tesseract word boxes.
   * Rows are anchored on their "YYYY-MM-DD hh:mm:ss" time; the Type column is the block of
   * text just left of it, and the Name column is one column further left (the three columns
   * are equally wide), so every position is measured from this screenshot itself.
   * Returns one entry per time found; arcanist is null when the name could not be read, and
   * `cell` says where the name sits so it can be read again on its own.
   */
  function parseOcrWords(words, imgW, imgH, debugLines, arcCandidates, bannerCandidates) {
    if (!Array.isArray(words) || words.length === 0 || !imgW || !imgH) {
      if (debugLines) debugLines.push(`parseOcrWords skipped: words=${words?.length || 0}, img=${imgW}x${imgH}`);
      return [];
    }

    const cleanWords = words
      .map((w) => {
        const text = String(w.text || "").trim();
        const b = w.bbox || {};
        return {
          text,
          x0: b.x0 || 0,
          y0: b.y0 || 0,
          x1: b.x1 || 0,
          y1: b.y1 || 0,
          xc: ((b.x0 || 0) + (b.x1 || 0)) / 2,
          yc: ((b.y0 || 0) + (b.y1 || 0)) / 2,
          h: Math.max(1, (b.y1 || 0) - (b.y0 || 0)),
        };
      })
      .filter((w) => w.text && !/^[|¦]+$/.test(w.text));

    if (cleanWords.length === 0) return [];

    // Date & time tokens; the time column is always in the right part of the record table.
    const rightWords = cleanWords
      .filter((w) => w.xc > imgW * 0.4)
      .sort((a, b) => a.yc - b.yc || a.x0 - b.x0);

    const rowTol = Math.max(8, imgH * 0.02);
    const datePartRe = /(\d{4}-\d{2}-\d{2})/;
    const timePartRe = /(\d{2}:\d{2}:\d{2})/;
    const fullDateTimeRe = /(\d{4}[-\s]?\d{2}[-\s]?\d{2}\s*\d{2}[:\s]?\d{2}[:\s]?\d{2})/;

    const dateTokens = [];
    const timeTokens = [];
    const anchors = [];
    const usedTimes = new Set();

    for (const w of rightWords) {
      const fm = w.text.match(fullDateTimeRe);
      if (fm) {
        const dateStr = fm[1].replace(
          /(\d{4})[-\s]?(\d{2})[-\s]?(\d{2})\s*(\d{2})[:\s]?(\d{2})[:\s]?(\d{2})/,
          "$1-$2-$3 $4:$5:$6"
        );
        const ts = new Date(dateStr).getTime();
        if (!isNaN(ts)) {
          anchors.push({ ts, yc: w.yc, xStart: w.x0, xEnd: w.x1, h: w.h, hasTime: true });
          continue;
        }
      }
      const dm = w.text.match(datePartRe);
      if (dm) dateTokens.push({ val: dm[1], yc: w.yc, x0: w.x0, x1: w.x1, h: w.h });
      const tm = w.text.match(timePartRe);
      if (tm) timeTokens.push({ val: tm[1], yc: w.yc, x0: w.x0, x1: w.x1 });
    }

    for (const dt of dateTokens) {
      let bestIdx = -1;
      let bestDy = Infinity;
      for (let i = 0; i < timeTokens.length; i++) {
        if (usedTimes.has(i)) continue;
        const dy = Math.abs(timeTokens[i].yc - dt.yc);
        if (dy <= rowTol && timeTokens[i].x0 > dt.x0 && dy < bestDy) {
          bestDy = dy;
          bestIdx = i;
        }
      }
      const timeStr = bestIdx >= 0 ? timeTokens[bestIdx].val : "00:00:00";
      const xEnd = bestIdx >= 0 ? timeTokens[bestIdx].x1 : dt.x1 + (dt.x1 - dt.x0) * 0.8;
      if (bestIdx >= 0) usedTimes.add(bestIdx);
      const ts = new Date(`${dt.val} ${timeStr}`).getTime();
      if (!isNaN(ts)) {
        anchors.push({ ts, yc: dt.yc, xStart: dt.x0, xEnd, h: dt.h, hasTime: bestIdx >= 0 });
      }
    }

    if (anchors.length === 0) {
      if (debugLines) debugLines.push(`anchors=0 (dateTokens=${dateTokens.length}, timeTokens=${timeTokens.length}, words=${cleanWords.length}, img=${imgW}x${imgH})`);
      return [];
    }
    anchors.sort((a, b) => a.yc - b.yc);

    // Row height & half-row window (handles 2-line wrapped banner names)
    let rowStep = imgH * 0.07;
    if (anchors.length >= 2) {
      const diffs = [];
      for (let i = 1; i < anchors.length; i++) {
        const d = anchors[i].yc - anchors[i - 1].yc;
        if (d > imgH * 0.025 && d < imgH * 0.16) diffs.push(d);
      }
      if (diffs.length > 0) rowStep = median(diffs);
    }
    rowStep = Math.max(imgH * 0.025, Math.min(imgH * 0.16, rowStep));
    const halfRow = rowStep * 0.48;

    // One row can yield two date reads (e.g. the date and time land on different text lines):
    // keep a single anchor per row, preferring the one that has its time.
    for (let i = anchors.length - 1; i > 0; i -= 1) {
      const a = anchors[i - 1];
      const b = anchors[i];
      if (b.yc - a.yc >= rowStep * 0.5) continue;
      if (!a.hasTime && b.hasTime) anchors.splice(i - 1, 1);
      else anchors.splice(i, 1);
    }

    // A row whose time OCR missed completely leaves a double-height gap: add a placeholder
    // there so its cells are read on their own.
    for (let i = anchors.length - 2; i >= 0; i -= 1) {
      const gap = anchors[i + 1].yc - anchors[i].yc;
      const missingRows = Math.round(gap / rowStep) - 1;
      for (let k = missingRows; k >= 1; k -= 1) {
        anchors.splice(i + 1, 0, {
          ts: NaN,
          yc: anchors[i].yc + (gap * k) / (missingRows + 1),
          xStart: anchors[i].xStart,
          xEnd: anchors[i].xEnd,
          h: anchors[i].h,
          hasTime: false,
        });
      }
    }

    // Sanity checks, each marking the time for a second read of its cell:
    // a year OCR got wrong ("9026") takes the year of the nearest good row, and a time out of
    // order (the record lists newest first) is suspect.
    const plausible = (ts) => ts >= Date.UTC(2023, 0, 1) && ts <= Date.now() + 3 * 86400000;
    anchors.forEach((a, i) => {
      if (plausible(a.ts)) return;
      const ref = [...anchors].sort((x, y) => Math.abs(x.yc - a.yc) - Math.abs(y.yc - a.yc)).find((x) => plausible(x.ts));
      const d = new Date(a.ts);
      if (ref && !isNaN(d.getTime())) {
        d.setFullYear(new Date(ref.ts).getFullYear());
        a.ts = d.getTime();
      }
      a.suspect = true;
      if (!plausible(a.ts)) a.hasTime = false;
      anchors[i] = a;
    });
    for (let i = 0; i < anchors.length; i += 1) {
      const up = anchors[i - 1];
      const down = anchors[i + 1];
      if ((up && anchors[i].ts > up.ts && (!down || down.ts <= up.ts)) || (down && anchors[i].ts < down.ts && (!up || down.ts <= up.ts))) {
        anchors[i].suspect = true;
      }
    }
    const textH = median(anchors.map((a) => a.h)) || rowStep * 0.45;

    const timeColX = median(anchors.map((a) => a.xStart)) - textH * 0.3;
    const timeCenter = median(anchors.map((a) => (a.xStart + a.xEnd) / 2));

    // Type column: per row, the right-most block of words left of the time (blocks are split
    // by gaps much wider than a space). Its centre and left edge, over all rows, place the column.
    const gapMin = textH * 1.6;
    const banCenters = [];
    const banLefts = [];
    for (const anc of anchors) {
      const band = cleanWords
        .filter((w) => Math.abs(w.yc - anc.yc) <= halfRow && w.x1 <= timeColX)
        .sort((a, b) => a.x0 - b.x0);
      if (band.length === 0) continue;
      const blocks = [];
      for (const w of band) {
        const last = blocks[blocks.length - 1];
        if (last && w.x0 - last.x1 <= gapMin) {
          last.x1 = Math.max(last.x1, w.x1);
        } else {
          blocks.push({ x0: w.x0, x1: w.x1 });
        }
      }
      if (blocks.length < 2) continue;
      const ban = blocks[blocks.length - 1];
      banCenters.push((ban.x0 + ban.x1) / 2);
      banLefts.push(ban.x0);
    }
    const timeTextW = median(anchors.map((a) => a.xEnd - a.xStart));
    let banCenter = median(banCenters);
    if (!isFinite(banCenter) || banCenter >= timeColX) banCenter = timeCenter - timeTextW * 1.45;
    const colW = Math.max(timeTextW * 0.9, timeCenter - banCenter);
    const banLeft = isFinite(median(banLefts)) ? Math.min(median(banLefts), banCenter - colW * 0.3) : banCenter - colW * 0.5;
    const nameCenter = banCenter - colW;
    const nameX0 = Math.max(0, nameCenter - colW * 0.5);
    const nameX1 = Math.min(nameCenter + colW * 0.5, banLeft - textH * 0.2);

    if (debugLines) {
      debugLines.push(
        `img=${imgW}x${imgH} words=${cleanWords.length} anchors=${anchors.length} rowStep=${rowStep.toFixed(1)} textH=${textH.toFixed(1)} nameCol=${nameX0.toFixed(0)}..${nameX1.toFixed(0)} typeCenter=${banCenter.toFixed(0)} (from ${banCenters.length} rows) timeColX=${timeColX.toFixed(0)}`
      );
    }

    const timeCellX0 = Math.max(0, timeColX - textH * 0.5);
    const timeCellX1 = Math.min(imgW, timeCenter + colW * 0.5);
    const out = [];
    for (const anc of anchors) {
      const nameWords = cleanWords
        .filter((w) => Math.abs(w.yc - anc.yc) <= halfRow * 0.6 && w.xc >= nameX0 && w.xc <= nameX1)
        .sort((a, b) => a.x0 - b.x0);
      const banWords = cleanWords
        .filter((w) => Math.abs(w.yc - anc.yc) <= halfRow && w.xc > nameX1 && w.x1 <= timeColX)
        .sort((a, b) => (Math.abs(a.yc - b.yc) > textH * 0.6 ? a.yc - b.yc : a.x0 - b.x0));

      const rawArc = nameWords.map((w) => w.text).join(" ").trim();
      const rawBanner = banWords.map((w) => w.text).join(" ").trim();
      let arcanist = matchNameInTokens(nameWords.map((w) => w.text), arcCandidates);
      if (arcanist === "3uma") arcanist = "Зима";
      const bannerHit = matchNameInTokens(banWords.map((w) => w.text), bannerCandidates) || bestFuzzyMatch(rawBanner, bannerCandidates);
      out.push({
        ts: anc.ts,
        yc: anc.yc,
        rawArc,
        rawBanner,
        arcanist,
        banner: bannerHit || rawBanner,
        bannerMatched: Boolean(bannerHit),
        banCell: { x: nameX1, y: anc.yc - rowStep * 0.48, w: timeColX - nameX1, h: rowStep * 0.96 },
        hasTime: anc.hasTime,
        suspectTime: Boolean(anc.suspect),
        cell: { x: nameX0, y: anc.yc - rowStep * 0.45, w: nameX1 - nameX0, h: rowStep * 0.9 },
        timeCell: { x: timeCellX0, y: anc.yc - rowStep * 0.45, w: timeCellX1 - timeCellX0, h: rowStep * 0.9 },
      });
    }
    return out;
  }

  function parseOcrText(rawText) {
    const lines = String(rawText || "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const excludeRe = /(?:<\s*)?(\d+)\s*\/\s*(\d+)(?:\s*>)?|(Name\s+Type\s+Summon\s+Time)/i;
    const dateRe = /(\d{4}[-\s]?\d{2}[-\s]?\d{2}\s*\d{2}[:\s]?\d{2}[:\s]?\d{2})/;
    const arcCandidates = allArcanistNames.map((n) => (n === "Зима" ? "3uma" : n));

    const parsed = [];
    for (const line of lines) {
      if (excludeRe.test(line)) continue;
      const dMatch = line.match(dateRe);
      if (!dMatch) continue;

      const dateStr = dMatch[1].replace(
        /(\d{4})[-\s]?(\d{2})[-\s]?(\d{2})\s*(\d{2})[:\s]?(\d{2})[:\s]?(\d{2})/,
        "$1-$2-$3 $4:$5:$6"
      );
      const ts = new Date(dateStr).getTime();
      if (isNaN(ts)) continue;

      const beforeDate = line.slice(0, dMatch.index).replace(/\|/g, "  ").trim();
      const parenMatch = beforeDate.match(/^(.*?)\([^)]*\)\s*(.*)$/);
      let rawArc = "";
      let rawBanner = "";
      if (parenMatch) {
        rawArc = parenMatch[1].replace(/^\W+/, "").trim();
        rawBanner = parenMatch[2].trim();
      } else {
        const matchedBanner = allBannerNames.find((b) => beforeDate.toLowerCase().endsWith(b.toLowerCase()));
        if (matchedBanner) {
          rawBanner = matchedBanner;
          rawArc = beforeDate.slice(0, beforeDate.length - matchedBanner.length).replace(/^\W+/, "").trim();
        } else {
          const parts = beforeDate.split(/\s{2,}/);
          rawArc = (parts[0] || "").replace(/^\W+/, "").trim();
          rawBanner = (parts.slice(1).join(" ") || "").trim();
        }
      }

      if (!rawArc) continue;
      let matchedArc = bestFuzzyMatch(rawArc, arcCandidates);
      if (!matchedArc) continue;
      if (matchedArc === "3uma") matchedArc = "Зима";

      const matchedBanner = normalizeBannerName(bestFuzzyMatch(rawBanner, allBannerNames) || rawBanner || "Amongst the Lake");
      parsed.push({
        id: `ocr_${ts}_${Math.random().toString(36).slice(2, 6)}`,
        arcanist: matchedArc,
        rarity: getArcanistRarity(matchedArc),
        banner: matchedBanner,
        timestamp: ts,
      });
    }
    return parsed;
  }

  /**
   * Join one timestamp's saved pulls with the rows just scanned, both oldest first.
   * A rescan of part of a ten-pull adds nothing; pages that overlap are joined where
   * they overlap.
   */
  function joinPullGroup(saved, scanned) {
    const sig = (p) => `${p.arcanist}|${p.banner}`;
    const a = saved.map(sig);
    const b = scanned.map(sig);
    const contains = (big, small) =>
      big.some((_, i) => i + small.length <= big.length && small.every((s, j) => s === big[i + j]));
    if (contains(a, b)) return saved;
    if (contains(b, a)) return scanned;
    // An earlier scan that missed some rows: the fuller scan replaces it.
    const within = (big, small) => {
      let j = 0;
      for (let i = 0; i < big.length && j < small.length; i += 1) if (big[i] === small[j]) j += 1;
      return j === small.length;
    };
    if (b.length > a.length && within(b, a)) return scanned;
    for (let k = Math.min(a.length, b.length) - 1; k > 0; k -= 1) {
      if (a.length + b.length - k > 10) continue;
      if (a.slice(-k).every((s, i) => s === b[i])) return [...saved, ...scanned.slice(k)];
      if (b.slice(-k).every((s, i) => s === a[i])) return [...scanned, ...saved.slice(k)];
    }
    // Two pages of one ten-pull: the page scanned later is the older half.
    if (a.length + b.length <= 10) return [...scanned, ...saved];
    return a.length >= b.length ? saved : scanned;
  }

  /** Saved pulls and a scan, oldest first like everything in storage. */
  function mergeOcrPulls(existing, incoming) {
    const groupByTs = (list) => {
      const m = new Map();
      list.forEach((p) => {
        if (!m.has(p.timestamp)) m.set(p.timestamp, []);
        m.get(p.timestamp).push(p);
      });
      return m;
    };
    const groups = groupByTs(existing);
    // The in-game record lists the newest pull first, so each scanned group is reversed.
    groupByTs(incoming).forEach((rows, ts) => {
      const scanned = [...rows].reverse();
      groups.set(ts, groups.has(ts) ? joinPullGroup(groups.get(ts), scanned) : scanned);
    });
    return [...groups.keys()].sort((x, y) => x - y).flatMap((ts) => groups.get(ts));
  }

  async function handleOcrFiles(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0 || isScanning) return;
    closeTrackerUploadModal();
    await ensureMetadataLoaded();
    isScanning = true;

    const bannerEl = document.getElementById("tracker-ocr-banner");
    const statusEl = document.getElementById("tracker-ocr-status");
    const fillEl = document.getElementById("tracker-ocr-progress-fill");
    const mode = document.getElementById("tracker-ocr-mode")?.value || "auto";
    const debugEnabled = Boolean(document.getElementById("tracker-ocr-debug-check")?.checked);
    const debugLines = debugEnabled ? [`=== OCR Scan (${new Date().toISOString()}) mode=${mode} files=${files.length} ===`] : null;

    if (bannerEl) bannerEl.style.display = "flex";
    if (fillEl) fillEl.style.width = "5%";

    let worker = null;
    try {
      const Tesseract = await loadTesseract();
      worker = await Tesseract.createWorker("eng");
      const arcCandidates = allArcanistNames.map((n) => (n === "Зима" ? "3uma" : n));
      let newlyFound = [];

      for (let i = 0; i < files.length; i++) {
        if (statusEl) {
          statusEl.textContent = tr("tracker.ocrProcessing", "Scanning screenshot {current} / {total}...")
            .replace("{current}", String(i + 1))
            .replace("{total}", String(files.length));
        }
        if (fillEl) fillEl.style.width = `${Math.round(((i + 0.3) / files.length) * 100)}%`;
        const prep = await preprocessCanvas(files[i], mode);
        const res = await worker.recognize(prep.blob);
        if (debugLines) {
          debugLines.push(`\n--- File ${i + 1}: ${files[i].name} (${files[i].size}B) ---`);
        }
        let rows = [];
        if (res?.data?.words?.length) {
          const entries = parseOcrWords(res.data.words, prep.w, prep.h, debugLines, arcCandidates, allBannerNames);
          // Names the full-page pass missed (coloured 5✦/6✦ names, text run into the side menu):
          // read that one cell again on its own.
          // The same goes for a time whose clock part was lost.
          const missing = entries.filter((e) => !e.arcanist || !e.hasTime || e.suspectTime || !e.bannerMatched);
          if (missing.length > 0) {
            await worker.setParameters({ tessedit_pageseg_mode: "7" });
            const readCell = async (cell) => {
              const cellCanvas = buildCellCanvas(prep.canvas, cell);
              if (!cellCanvas) return "";
              const cellRes = await worker.recognize(cellCanvas);
              return String(cellRes?.data?.text || "").replace(/\s+/g, " ").trim();
            };
            try {
              for (const e of missing) {
                if (!e.hasTime || e.suspectTime) {
                  e.timeText = await readCell(e.timeCell);
                  const ts = parseRecordTime(e.timeText);
                  if (!isNaN(ts) && ts >= Date.UTC(2023, 0, 1) && ts <= Date.now() + 3 * 86400000) {
                    e.ts = ts;
                    e.hasTime = true;
                  }
                }
                if (!e.bannerMatched) {
                  await worker.setParameters({ tessedit_pageseg_mode: "6" });
                  const banText = await readCell(e.banCell);
                  await worker.setParameters({ tessedit_pageseg_mode: "7" });
                  const hit = matchNameInTokens(banText.split(/\s+/), allBannerNames);
                  if (hit) {
                    e.banner = hit;
                    e.bannerMatched = true;
                  }
                }
                if (e.arcanist) continue;
                e.cellText = await readCell(e.cell);
                let hit = matchNameInTokens(e.cellText.split(" "), arcCandidates);
                if (hit === "3uma") hit = "Зима";
                if (hit) {
                  e.arcanist = hit;
                  e.fromCell = true;
                }
              }
            } finally {
              await worker.setParameters({ tessedit_pageseg_mode: "6" });
            }
          }
          // A banner still unread takes the banner of the nearest row that was read.
          entries.forEach((e) => {
            if (e.bannerMatched) return;
            const ref = entries
              .filter((x) => x.bannerMatched)
              .sort((x, y) => Math.abs(x.yc - e.yc) - Math.abs(y.yc - e.yc))[0];
            if (ref) e.banner = ref.banner;
          });
          entries.forEach((e) => {
            const banner = normalizeBannerName(e.banner || "Amongst the Lake");
            if (debugLines) {
              const at = `  [${new Date(e.ts).toISOString()} y=${e.yc.toFixed(0)}]`;
              debugLines.push(
                e.arcanist
                  ? `${at} OK "${e.fromCell ? e.cellText : e.rawArc}"->"${e.arcanist}"${e.fromCell ? " (cell re-read)" : ""} | "${e.rawBanner}"->"${banner}"`
                  : `${at} SKIP noMatch rawArc="${e.rawArc}" cell="${e.cellText || ""}" | rawBan="${e.rawBanner}"`
              );
            }
            if (!e.arcanist) return;
            if (!e.hasTime) {
              if (debugLines) debugLines.push(`    ^ SKIP noTime cell="${e.timeText || ""}"`);
              return;
            }
            rows.push({
              id: `ocr_${e.ts}_${Math.random().toString(36).slice(2, 6)}`,
              arcanist: e.arcanist,
              rarity: getArcanistRarity(e.arcanist),
              banner,
              timestamp: e.ts,
            });
          });
        } else if (debugLines) {
          debugLines.push("No res.data.words returned");
        }
        if (rows.length === 0) {
          rows = parseOcrText(res?.data?.text || "");
          if (debugLines) debugLines.push(`Fallback parseOcrText -> ${rows.length} rows`);
        }
        if (debugLines) {
          debugLines.push(`Raw text:\n${String(res?.data?.text || "").trim()}`);
        }
        newlyFound = newlyFound.concat(rows);
        if (fillEl) fillEl.style.width = `${Math.round(((i + 1) / files.length) * 100)}%`;
      }

      if (newlyFound.length === 0) {
        notify(tr("tracker.ocrFailed", "No valid pulls recognized. Try another OCR mode or add/edit manually."));
      } else {
        pulls = mergeOcrPulls(pulls, newlyFound);
        savePullsToStorage();
        const addToRoster = document.getElementById("tracker-add-to-roster-check")?.checked;
        let rosterNote = "";
        if (addToRoster && typeof window.addScannedCharactersToRoster === "function") {
          // Copies over the whole saved history (pages scanned before included) give the Portray.
          const copiesByName = {};
          pulls.forEach((p) => {
            copiesByName[p.arcanist] = (copiesByName[p.arcanist] || 0) + 1;
          });
          const res = window.addScannedCharactersToRoster(newlyFound.map((p) => p.arcanist), copiesByName);
          const parts = [];
          if (res?.added > 0) parts.push(`${res.added} added to roster`);
          if (res?.raised > 0) parts.push(`${res.raised} Portray raised`);
          if (parts.length > 0) rosterNote = ` (${parts.join(", ")})`;
        }
        renderTracker();
        notify(`Recognized ${newlyFound.length} pull rows${rosterNote}.`);
      }
    } catch (e) {
      console.error("OCR error:", e);
      notify(`OCR error: ${e.message}`);
    } finally {
      if (worker) {
        try {
          await worker.terminate();
        } catch {}
      }
      isScanning = false;
      if (bannerEl) bannerEl.style.display = "none";
      if (debugLines) {
        const logText = debugLines.join("\n");
        console.log(logText);
        const debugWrap = document.getElementById("tracker-ocr-debug-wrap");
        const debugLog = document.getElementById("tracker-ocr-debug-log");
        if (debugLog) debugLog.textContent = logText;
        if (debugWrap) debugWrap.style.display = "flex";
        openTrackerUploadModal();
      }
    }
  }

  async function openTrackerModal() {
    if (!document.getElementById("tracker-board")) return;
    trackerMobileView = "list";
    await ensureMetadataLoaded();
    pulls = loadPullsFromStorage();
    renderTracker();
  }

  function closeTrackerModal() {
    const dataModal = document.getElementById("tracker-data-modal");
    if (dataModal) dataModal.style.display = "none";
    closeTrackerUploadModal();
    closeAddPullModal();
    const distTip = document.getElementById("tracker-dist-tooltip");
    if (distTip) distTip.style.display = "none";
  }

  function openTrackerUploadModal() {
    const m = document.getElementById("tracker-upload-modal");
    if (m) m.style.display = "flex";
  }

  function closeTrackerUploadModal() {
    const m = document.getElementById("tracker-upload-modal");
    if (m) m.style.display = "none";
  }

  function openTrackerDataModal() {
    const m = document.getElementById("tracker-data-modal");
    if (m) m.style.display = "flex";
  }

  function closeTrackerDataModal() {
    const m = document.getElementById("tracker-data-modal");
    if (m) m.style.display = "none";
  }

  function initTracker() {
    pulls = loadPullsFromStorage();

    document.getElementById("btn-tracker")?.addEventListener("click", () => {
      if (typeof switchBoard === "function") switchBoard("tracker");
      else openTrackerModal();
    });
    document.getElementById("tracker-back")?.addEventListener("click", () => {
      trackerMobileView = "list";
      syncTrackerMobileView();
    });
    if (typeof trackerStackedMedia.addEventListener === "function") {
      trackerStackedMedia.addEventListener("change", syncTrackerMobileView);
    }
    document.getElementById("drawer-nav-tracker")?.addEventListener("click", () => {
      document.getElementById("navbar-menu")?.classList.remove("open");
      if (typeof switchBoard === "function") switchBoard("tracker");
      else openTrackerModal();
    });

    const dataModal = document.getElementById("tracker-data-modal");
    document.getElementById("tracker-data-btn")?.addEventListener("click", openTrackerDataModal);
    document.getElementById("tracker-data-btn-close")?.addEventListener("click", closeTrackerDataModal);
    dataModal?.addEventListener("click", (e) => {
      if (e.target === dataModal) closeTrackerDataModal();
    });

    const addModal = document.getElementById("tracker-add-modal");
    document.getElementById("tracker-add-btn-close")?.addEventListener("click", closeAddPullModal);
    document.getElementById("tracker-add-cancel")?.addEventListener("click", closeAddPullModal);
    addModal?.addEventListener("click", (e) => {
      if (e.target === addModal) closeAddPullModal();
    });
    const addArcSelect = document.getElementById("tracker-add-arcanist");
    addArcSelect?.addEventListener("change", (e) => {
      const norm = normalizeArcanistName(e.target.value);
      if (rarityMap[norm]) {
        const sel = document.getElementById("tracker-add-rarity");
        if (sel) sel.value = String(rarityMap[norm]);
      }
    });
    document.getElementById("tracker-add-confirm")?.addEventListener("click", () => {
      const arc = normalizeArcanistName(document.getElementById("tracker-add-arcanist")?.value);
      const rar = Number(document.getElementById("tracker-add-rarity")?.value || 6);
      const ban = String(document.getElementById("tracker-add-banner")?.value || "").trim() || "Amongst the Lake";
      const dtStr = document.getElementById("tracker-add-date")?.value;
      const ts = dtStr ? new Date(dtStr).getTime() : Date.now();
      if (!arc || isNaN(ts)) {
        notify("Please enter a valid character and date.");
        return;
      }
      pulls.push({
        id: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        arcanist: arc,
        rarity: getArcanistRarity(arc, rar),
        banner: ban,
        timestamp: ts,
      });
      pulls.sort((a, b) => a.timestamp - b.timestamp);
      savePullsToStorage();
      closeAddPullModal();
      renderTracker();
    });

    const ocrModeEl = document.getElementById("tracker-ocr-mode");
    if (ocrModeEl) {
      const savedMode = localStorage.getItem(OCR_MODE_KEY);
      if (savedMode) ocrModeEl.value = savedMode;
      ocrModeEl.addEventListener("change", (e) => {
        try {
          localStorage.setItem(OCR_MODE_KEY, e.target.value);
        } catch {}
      });
      if (typeof window.enhanceDiscordSelect === "function") {
        window.enhanceDiscordSelect(ocrModeEl);
        if (ocrModeEl._discordSync) ocrModeEl._discordSync();
      }
    }

    const ocrDebugCheck = document.getElementById("tracker-ocr-debug-check");
    if (ocrDebugCheck) {
      ocrDebugCheck.checked = localStorage.getItem(OCR_DEBUG_KEY) === "1";
      ocrDebugCheck.addEventListener("change", (e) => {
        try {
          localStorage.setItem(OCR_DEBUG_KEY, e.target.checked ? "1" : "0");
        } catch {}
        if (!e.target.checked) {
          const debugWrap = document.getElementById("tracker-ocr-debug-wrap");
          if (debugWrap) debugWrap.style.display = "none";
        }
      });
    }

    document.getElementById("tracker-ocr-debug-copy")?.addEventListener("click", async () => {
      const txt = document.getElementById("tracker-ocr-debug-log")?.textContent || "";
      if (!txt) return;
      try {
        await navigator.clipboard.writeText(txt);
        notify("Copied OCR debug log.");
      } catch {
        notify("Could not copy automatically — select & copy manually.");
      }
    });
    const addRosterCheck = document.getElementById("tracker-add-to-roster-check");
    if (addRosterCheck) {
      addRosterCheck.checked = localStorage.getItem(ADD_ROSTER_KEY) === "1";
      addRosterCheck.addEventListener("change", (e) => {
        try {
          localStorage.setItem(ADD_ROSTER_KEY, e.target.checked ? "1" : "0");
        } catch {}
      });
    }

    const uploadModal = document.getElementById("tracker-upload-modal");
    document.getElementById("tracker-upload-btn")?.addEventListener("click", openTrackerUploadModal);
    document.getElementById("tracker-upload-btn-close")?.addEventListener("click", closeTrackerUploadModal);
    uploadModal?.addEventListener("click", (e) => {
      if (e.target === uploadModal) closeTrackerUploadModal();
    });
    document.getElementById("tracker-upload-choose-btn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      document.getElementById("tracker-ocr-input")?.click();
    });
    const uploadDropzone = document.getElementById("tracker-upload-dropzone");
    uploadDropzone?.addEventListener("click", () => {
      document.getElementById("tracker-ocr-input")?.click();
    });
    uploadDropzone?.addEventListener("dragover", (e) => {
      e.preventDefault();
    });
    uploadDropzone?.addEventListener("drop", (e) => {
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length) {
        handleOcrFiles(files);
      }
    });

    document.getElementById("tracker-ocr-input")?.addEventListener("change", (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = "";
      handleOcrFiles(files);
    });

    document.getElementById("tracker-export-native-btn")?.addEventListener("click", () => {
      closeTrackerDataModal();
      exportNativeJson();
    });
    document.getElementById("tracker-import-native-btn")?.addEventListener("click", () => {
      closeTrackerDataModal();
      document.getElementById("tracker-native-import-input")?.click();
    });
    document.getElementById("tracker-native-import-input")?.addEventListener("change", (e) => {
      const f = e.target.files?.[0];
      if (f) importNativeFile(f);
      e.target.value = "";
    });

    document.getElementById("tracker-import-korn-btn")?.addEventListener("click", () => {
      closeTrackerDataModal();
      document.getElementById("tracker-korn-import-input")?.click();
    });
    document.getElementById("tracker-korn-import-input")?.addEventListener("change", (e) => {
      const f = e.target.files?.[0];
      if (f) importKornblumeFile(f);
      e.target.value = "";
    });
    document.getElementById("tracker-export-korn-btn")?.addEventListener("click", () => {
      closeTrackerDataModal();
      exportKornblumeJson();
    });

    document.getElementById("tracker-reset-btn")?.addEventListener("click", () => {
      closeTrackerDataModal();
      const msg = tr("tracker.resetConfirm", "Delete all saved pull records? This cannot be undone.");
      if (typeof showConfirmModal === "function") {
        showConfirmModal(tr("tracker.reset", "Reset Tracker"), msg, () => {
          pulls = [];
          savePullsToStorage();
          renderTracker();
        });
      } else if (window.confirm(msg)) {
        pulls = [];
        savePullsToStorage();
        renderTracker();
      }
    });

    const bodyEl = document.getElementById("tracker-body");
    if (bodyEl) {
      bodyEl.addEventListener("dragover", (e) => {
        e.preventDefault();
        bodyEl.classList.add("is-dragover");
      });
      bodyEl.addEventListener("dragleave", () => {
        bodyEl.classList.remove("is-dragover");
      });
      bodyEl.addEventListener("drop", (e) => {
        e.preventDefault();
        bodyEl.classList.remove("is-dragover");
        const files = Array.from(e.dataTransfer?.files || []);
        if (files.length) {
          handleOcrFiles(files);
        }
      });
    }

  }

  /** The counters the Planner's calculator can copy, or null without pulls. */
  window.getTrackerPity = async () => {
    await ensureMetadataLoaded();
    if (!pulls.length) pulls = loadPullsFromStorage();
    if (!pulls.length) return null;
    const { getTrack } = computeAnalytics();
    const rateUp = getTrack("char_shared");
    return {
      rateUp: { pity: rateUp.pity6, guaranteed: rateUp.guaranteed6 },
      ripples: { pity: getTrack("ripples:Ripples on the Water").pity6 },
    };
  };
  window.renderTrackerModal = renderTracker;
  window.openTrackerModal = openTrackerModal;
  window.closeTrackerModal = closeTrackerModal;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initTracker);
  } else {
    initTracker();
  }
})();
