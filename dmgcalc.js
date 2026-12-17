/* ==========================================================================
   DMG Calc board — loaded after app.js (it uses app.js globals: t, currentLang,
   characterDb, psychubeDb, psychubesDetailedData, characterResoShape, buildsData,
   characterProfilesData, displayCharName, psychubeName, escapeHtml, ...).

   Three tabs:
     lab     Build Lab: two builds of one character side by side, the resonance
             board as real pieces, and which stat or piece is worth most next.
     team    Team DPR: the CN community spreadsheets in data/dmg_calc_data,
             extracted by scripts/dmgcalc/extract_sheets.py into
             data/dmg_calc_teams.json. With the sheet's boss the numbers are the
             sheet's own; the boss can be edited.
     formula How the numbers are computed and where each one comes from.

   The damage formula is the one every sheet uses:
     ATK-DEF  = ATK - DEF x (1 - DEF down) x (1 - Penetration)
     DMG      = ATK-DEF x (1 + DMG Bonus - DMG Taken Reduction)
                       x crit term x (1 + Might) x Multiplier x Afflatus
     crit term = Crit Rate >= 100% ? (Crit DMG - Crit DEF)
                 : 1 - Crit Rate + Crit Rate x (Crit DMG - Crit DEF)
   Character stats before battle (sheet "<name>属性" row 26):
     ATK       = floor(base x (1 + piece ATK% + psychube ATK%)) + psychube ATK
                 + floor(base x pattern ATK%)
     Crit Rate = Technic / 3000 + bonuses;  Crit DMG = 130% + Technic / 2000 + bonuses
   ========================================================================== */

const DMC_STORAGE_KEY = "r1999_dmgcalc_v1";
const DMC_PIECE_ORDER = ["L", "J", "S", "O", "T", "I", "tri", "duo", "dmg1", "Z", "red1"];
const DMC_OFFENSIVE_PIECES = ["L", "J", "S", "O", "T", "I", "tri", "duo", "dmg1"];
// The CN sheets' base ATK / Technic (I3 Lv60) sit above character_level.json's
// level-180 row by about these factors for all 16 sheet characters (R10 and R15
// alike). Their source is not in the tables we sync, so the Lab applies them as an
// estimate and lets the user type the in-game numbers instead.
const DMC_ATK_CAL = 1.0975;
const DMC_TECHNIC_CAL = 1.4;
const DMC_BOSS_PRESETS = {
  sheet: { def: 1100, dmgRed: 50, critDef: 30 },
  afterglow: { def: 850, dmgRed: 25, critDef: 30 },
  none: { def: 0, dmgRed: 0, critDef: 0 },
};
const DMC_INSIGHT_BANDS = [
  { start: 0, maxLv: 30 },
  { start: 30, maxLv: 40 },
  { start: 70, maxLv: 50 },
  { start: 120, maxLv: 60 },
];

let dmcStats = null; // data/character_stats.json
let dmcTeams = null; // data/dmg_calc_teams.json
let dmcLoading = null;
let dmcPicker = null; // { kind: "char" | "chube", build?: "A" | "B", query, rarity:Set }
let dmcTeamView = "breakdown";

const dmcState = dmcLoadState();

function dmcT(key, vars) {
  return t("dmg." + key, vars);
}

function dmcDefaultBuild() {
  return {
    insight: 3,
    level: 60,
    baseAtk: null,
    technic: null,
    psychube: "",
    chubeCustom: null, // stats of a sheet psychube no catalogue entry matches (psychube = "__sheet")
    reso: 15,
    pattern: "",
    pieces: { L: 0, J: 0, S: 0, O: 0, T: 0, I: 0, tri: 0, duo: 0, dmg1: 0, Z: 0, red1: 0 },
    extra: { atkPct: 0, atkFlat: 0, dmgBonus: 0, critRate: 0, critDmg: 0, might: 0, pen: 0 },
  };
}

function dmcLoadState() {
  const base = {
    tab: "lab",
    lab: {
      character: "",
      skill: "incant",
      mult: 200,
      boss: { preset: "sheet", def: 1100, dmgRed: 50, critDef: 30, afflatus: 1 },
      buffs: { atkPct: 0, dmgBonus: 0, critRate: 0, critDmg: 0, might: 0, defShred: 0, pen: 0 },
      builds: { A: dmcDefaultBuild(), B: dmcDefaultBuild() },
      recent: [],
      recentChubes: [],
    },
    team: { id: "", p: "0", boss: null },
  };
  try {
    const saved = JSON.parse(localStorage.getItem(DMC_STORAGE_KEY) || "null");
    if (saved && typeof saved === "object") {
      const lab = saved.lab || {};
      return {
        tab: ["lab", "team", "formula"].includes(saved.tab) ? saved.tab : "lab",
        lab: {
          ...base.lab,
          ...lab,
          boss: { ...base.lab.boss, ...(lab.boss || {}) },
          buffs: { ...base.lab.buffs, ...(lab.buffs || {}) },
          builds: {
            A: dmcMergeBuild(lab.builds?.A),
            B: dmcMergeBuild(lab.builds?.B),
          },
          recent: Array.isArray(lab.recent) ? lab.recent.slice(0, 10) : [],
          recentChubes: Array.isArray(lab.recentChubes) ? lab.recentChubes.slice(0, 10) : [],
        },
        team: { ...base.team, ...(saved.team || {}) },
      };
    }
  } catch {}
  return base;
}

function dmcMergeBuild(b) {
  const d = dmcDefaultBuild();
  if (!b || typeof b !== "object") return d;
  return { ...d, ...b, pieces: { ...d.pieces, ...(b.pieces || {}) }, extra: { ...d.extra, ...(b.extra || {}) } };
}

function dmcSave() {
  try {
    localStorage.setItem(DMC_STORAGE_KEY, JSON.stringify(dmcState));
  } catch {}
}

function dmcEnsureData() {
  if (dmcStats && dmcTeams) return Promise.resolve();
  if (dmcLoading) return dmcLoading;
  const get = (url, fallback) =>
    fetch(url)
      .then((r) => (r.ok ? r.json() : fallback))
      .catch(() => fallback);
  dmcLoading = Promise.all([
    get("data/character_stats.json?v=20261207k", { characters: {}, patterns: {}, resonance: { pieces: {}, boards: {} } }),
    get("data/dmg_calc_teams.json?v=20261207k", { teams: [], nameZh: {} }),
  ]).then(([stats, teams]) => {
    dmcStats = stats;
    dmcTeams = teams;
    if (typeof activeBoard !== "undefined" && activeBoard === "dmgcalc") renderDmgCalcBoard();
  });
  return dmcLoading;
}

/* ---------------- small helpers ---------------- */

const dmcNum = (v, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
const dmcPct = (v, digits = 1) => `${(v * 100).toFixed(digits)}%`;
const dmcInt = (v) => Math.round(v).toLocaleString(currentLang === "cn" ? "zh-CN" : currentLang === "vi" ? "vi-VN" : "en-US");
function dmcShort(v) {
  const abs = Math.abs(v);
  if (abs >= 1e8 && currentLang === "cn") return `${(v / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4 && currentLang === "cn") return `${(v / 1e4).toFixed(1)}万`;
  if (abs >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e4) return `${(v / 1e3).toFixed(1)}K`;
  return dmcInt(v);
}
function dmcSigned(v, digits = 1) {
  if (!Number.isFinite(v)) return "—";
  const s = (v * 100).toFixed(digits);
  return `${v > 0 ? "+" : ""}${s}%`;
}
function dmcDeltaClass(v, eps = 0.0005) {
  return v > eps ? "is-up" : v < -eps ? "is-down" : "is-flat";
}

function dmcShapeOf(name) {
  const canon = typeof resolveCharacterName === "function" ? resolveCharacterName(name) : name;
  return characterResoShape[name] || characterResoShape[canon] || "Plus shape";
}

function dmcProfile(name) {
  if (typeof characterProfilesData !== "object") return null;
  return characterProfilesData[name] || characterProfilesData[resolveCharacterName(name)] || null;
}

function dmcAfflatusIcon(name) {
  const a = typeof getCharacterAfflatus === "function" ? getCharacterAfflatus(name) : null;
  return a ? `images/afflatus_icon/${a}.png` : "";
}

function dmcRarity(name) {
  return typeof getCharacterRarity === "function" ? getCharacterRarity(name) : 5;
}

function dmcStars(n) {
  return `<span class="dmc-stars" aria-label="${n}★">${"✦".repeat(Math.max(0, Math.min(6, n)))}</span>`;
}

/* ---------------- engine: one character build ---------------- */

function dmcBaseStats(name, insight, level) {
  const entry = dmcStats?.characters?.[name] || dmcStats?.characters?.[resolveCharacterName(name)];
  const list = entry?.stats || [];
  if (!list.length) return { atk: 1000, technic: 300, maxIns: 3, maxLv: 60, known: false };
  const maxCum = list[list.length - 1].level;
  const maxIns = maxCum >= 180 ? 3 : maxCum >= 120 ? 2 : maxCum >= 70 ? 1 : 0;
  const ins = Math.max(0, Math.min(maxIns, dmcNum(insight)));
  const band = DMC_INSIGHT_BANDS[ins];
  const lv = Math.max(1, Math.min(band.maxLv, dmcNum(level, 1)));
  const cum = ins === 0 ? lv : band.start + lv;
  let lo = list[0];
  let hi = list[list.length - 1];
  for (const row of list) {
    if (row.level <= cum) lo = row;
    if (row.level >= cum) {
      hi = row;
      break;
    }
  }
  const span = hi.level - lo.level;
  const r = span > 0 ? (cum - lo.level) / span : 0;
  const atk = lo.atk + (hi.atk - lo.atk) * r;
  const lerp = (f) => Math.round(dmcNum(lo[f]) + (dmcNum(hi[f]) - dmcNum(lo[f])) * r);
  return {
    hp: lerp("hp"),
    def: lerp("def"),
    mdef: lerp("mdef"),
    atk: Math.round(atk * DMC_ATK_CAL),
    technic: Math.round((lo.technic || 0) * DMC_TECHNIC_CAL),
    maxIns,
    maxLv: band.maxLv,
    level: lv,
    insight: ins,
    known: true,
  };
}

function dmcChubeStats(key) {
  const d = (typeof psychubesDetailedData === "object" && psychubesDetailedData[key]) || null;
  if (!d) return { atk: 0, atkPct: 0, dmgBonus: 0, critRate: 0, critDmg: 0, incantMight: 0, ultMight: 0 };
  const brk = Array.isArray(d.breakAttrs) && d.breakAttrs.length ? d.breakAttrs[d.breakAttrs.length - 1] : {};
  return {
    atk: dmcNum(d.baseStats?.atk),
    atkPct: dmcNum(brk.attack) / 1000,
    dmgBonus: dmcNum(brk.addDmg) / 1000,
    critRate: dmcNum(brk.cri) / 1000,
    critDmg: dmcNum(brk.criDmg) / 1000,
    incantMight: dmcNum(brk.normalSkillRate) / 1000,
    ultMight: dmcNum(brk.clutch) / 1000,
  };
}

function dmcBuildChube(build) {
  if (build.psychube === "__sheet" && build.chubeCustom) {
    const c = build.chubeCustom;
    return {
      atk: dmcNum(c.atk),
      atkPct: dmcNum(c.atkPct),
      dmgBonus: dmcNum(c.dmgBonus),
      critRate: dmcNum(c.critRate),
      critDmg: dmcNum(c.critDmg),
      incantMight: dmcNum(c.incantMight),
      ultMight: dmcNum(c.ultMight),
    };
  }
  return dmcChubeStats(build.psychube);
}

function dmcPatternList(shape) {
  return Object.keys(dmcStats?.patterns?.[shape] || {});
}

function dmcPatternStats(shape, pattern, reso) {
  const p = dmcStats?.patterns?.[shape]?.[pattern];
  if (!p) return { atkPct: 0, dmgBonus: 0, critRate: 0, critDmg: 0, incantMight: 0, ultMight: 0, pen: 0 };
  return p.byReso?.[reso] || p.byReso?.[String(reso)] || (reso >= 15 ? p.r15 : p.r10) || p.r15;
}

function dmcBoard(shape, reso) {
  return dmcStats?.resonance?.boards?.[shape]?.[reso] || dmcStats?.resonance?.boards?.[shape]?.[String(reso)] || null;
}

function dmcPieceStats(key, shape, reso) {
  const id = dmcStats?.resonance?.pieces?.[key]?.id;
  return dmcAttrToStats(dmcCubeAttr(id, dmcPieceLevel(key, shape, reso)).v);
}

function dmcBoardUsage(shape, build) {
  const board = dmcBoard(shape, build.reso);
  const pieces = dmcStats?.resonance?.pieces || {};
  let used = Array.isArray(build.board) && !build.board.some((p) => p[0] === "main") ? 0 : 5; // the main piece
  for (const key of DMC_PIECE_ORDER) used += dmcNum(build.pieces[key]) * (pieces[key]?.size || 0);
  return { used, cap: board?.cells || 49, board };
}

/* ---------------- resonance board (7x7 placement, as in game) ---------------- */
// A build's board is a list of [pieceKey, quarterTurnsClockwise, column, row]; "main" is the
// character's main piece. Same convention as the game's talent_scheme rows (checked on all 120).

let dmcBoardSel = null; // { build: "A" | "B", key, rot }

function dmcRotate(cells, rot) {
  let m = cells;
  for (let i = 0; i < ((rot % 4) + 4) % 4; i++) {
    const rows = m.length;
    const cols = Math.max(...m.map((r) => r.length));
    const out = Array.from({ length: cols }, () => Array(rows).fill(0));
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) out[x][rows - 1 - y] = m[y][x] || 0;
    m = out;
  }
  return m;
}

function dmcPieceCells(key, shape) {
  if (key === "main") return dmcStats?.resonance?.mains?.[shape] || [[1]];
  return dmcStats?.resonance?.pieces?.[key]?.cells || [[1]];
}

function dmcBoardDims(shape, reso) {
  const b = dmcBoard(shape, reso);
  return { w: b?.w || 7, h: b?.h || 7 };
}

/** Cells a placement covers, as [x, y]. */
function dmcFootprint(key, rot, x, y, shape) {
  const out = [];
  dmcRotate(dmcPieceCells(key, shape), rot).forEach((row, dy) => row.forEach((v, dx) => v && out.push([x + dx, y + dy])));
  return out;
}

/** grid[y][x] = index into board, or -1. */
function dmcBoardGrid(board, shape, w, h) {
  const grid = Array.from({ length: h }, () => Array(w).fill(-1));
  (board || []).forEach(([key, rot, x, y], i) => {
    for (const [cx, cy] of dmcFootprint(key, rot, x, y, shape)) if (cy >= 0 && cy < h && cx >= 0 && cx < w) grid[cy][cx] = i;
  });
  return grid;
}

function dmcFits(grid, w, h, cells) {
  return cells.every(([x, y]) => x >= 0 && y >= 0 && x < w && y < h && grid[y][x] === -1);
}

function dmcCountsFromBoard(board) {
  const out = { L: 0, J: 0, S: 0, O: 0, T: 0, I: 0, tri: 0, duo: 0, dmg1: 0, Z: 0, red1: 0 };
  for (const [key] of board || []) if (key in out) out[key] += 1;
  return out;
}

function dmcGameLayout(shape, reso) {
  return JSON.parse(JSON.stringify(dmcBoard(shape, reso)?.layout || []));
}

/**
 * Packs piece counts onto the board. Walks the cells in reading order: the first empty cell is
 * either covered by a piece (any type left, any turn, that piece's first cell on it) or left as
 * a hole while the spare-cell budget allows. Identical pieces are grouped, so the search stays
 * small. Returns null when the pieces cannot all fit (or the search runs too long).
 */
function dmcPackBoard(shape, reso, counts) {
  const { w, h } = dmcBoardDims(shape, reso);
  const pieces = dmcStats?.resonance?.pieces || {};
  const left = { main: 1 };
  let need = (dmcPieceCells("main", shape).flat().filter(Boolean).length);
  for (const key of DMC_PIECE_ORDER) {
    const n = dmcNum(counts[key]);
    if (n > 0) {
      left[key] = n;
      need += n * (pieces[key]?.size || 1);
    }
  }
  let holes = w * h - need;
  if (holes < 0) return null;
  const types = Object.keys(left).sort((a, b) => (a === "main" ? -1 : b === "main" ? 1 : (pieces[b]?.size || 1) - (pieces[a]?.size || 1)));
  const turns = {};
  for (const k of types) {
    const seen = new Set();
    turns[k] = [];
    for (let r = 0; r < 4; r++) {
      const m = dmcRotate(dmcPieceCells(k, shape), r);
      const sig = JSON.stringify(m);
      if (seen.has(sig)) continue;
      seen.add(sig);
      const cells = [];
      m.forEach((row, dy) => row.forEach((v, dx) => v && cells.push([dx, dy])));
      const dx0 = m[0].findIndex((v) => v);
      turns[k].push({ r, dx0, cells });
    }
  }
  const grid = new Int8Array(w * h);
  const placed = [];
  let budget = 400000;
  const step = (from) => {
    let idx = from;
    while (idx < w * h && grid[idx]) idx++;
    if (idx >= w * h) return types.every((k) => left[k] === 0);
    if (--budget < 0) return false;
    const x = idx % w;
    const y = (idx / w) | 0;
    for (const k of types) {
      if (!left[k]) continue;
      for (const t of turns[k]) {
        const ox = x - t.dx0;
        let ok = true;
        for (const [cx, cy] of t.cells) {
          const X = ox + cx;
          const Y = y + cy;
          if (X < 0 || X >= w || Y >= h || grid[Y * w + X]) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        for (const [cx, cy] of t.cells) grid[(y + cy) * w + ox + cx] = 1;
        left[k]--;
        placed.push([k, t.r, ox, y]);
        if (step(idx + 1)) return true;
        placed.pop();
        left[k]++;
        for (const [cx, cy] of t.cells) grid[(y + cy) * w + ox + cx] = 0;
      }
    }
    if (holes > 0) {
      holes--;
      grid[idx] = 2;
      if (step(idx + 1)) return true;
      grid[idx] = 0;
      holes++;
    }
    return false;
  };
  return step(0) ? placed : null;
}

/** Packs counts; when they cannot all fit, drops the least useful pieces one at a time. */
function dmcPackFitting(shape, reso, counts) {
  const c = { ...counts };
  const dropOrder = ["red1", "Z", "dmg1", "duo", "tri", "I", "T", "O", "S", "L", "J"];
  for (let tries = 0; tries < 40; tries++) {
    const board = dmcPackBoard(shape, reso, c);
    if (board) return board;
    const k = dropOrder.find((key) => dmcNum(c[key]) > 0);
    if (!k) break;
    c[k] -= 1;
  }
  return dmcGameLayout(shape, reso);
}

/** Makes sure a build has a board; old saves and sheet presets only have counts. */
function dmcEnsureBoard(build, shape, name) {
  if (name) build.reso = Math.max(1, Math.min(dmcMaxReso(name), dmcNum(build.reso, 15)));
  if (Array.isArray(build.board) && build.boardShape === shape) return;
  build.boardShape = shape;
  build.board = dmcPackFitting(shape, build.reso, build.pieces || {});
  build.pieces = dmcCountsFromBoard(build.board);
}

function dmcSetBoard(build, board) {
  build.board = board;
  build.pieces = dmcCountsFromBoard(board);
}

/** After a resonance change: drop the pieces the new level does not hand out. */
function dmcTrimBoard(build, shape) {
  const inv = dmcBoard(shape, build.reso)?.pieces || {};
  const { w, h } = dmcBoardDims(shape, build.reso);
  const used = {};
  const kept = [];
  for (const p of build.board || []) {
    const [key, rot, x, y] = p;
    const inside = dmcFootprint(key, rot, x, y, shape).every(([cx, cy]) => cx < w && cy < h);
    if (!inside) continue;
    if (key !== "main") {
      used[key] = (used[key] || 0) + 1;
      if (used[key] > (inv[key]?.count || 0)) continue;
    }
    kept.push(p);
  }
  dmcSetBoard(build, kept);
}

function dmcPieceTone(key) {
  if (key === "main") return "main";
  if (["O", "T", "I"].includes(key)) return "atk";
  if (["J", "duo", "L", "tri"].includes(key)) return "crit";
  if (["S", "dmg1"].includes(key)) return "dmg";
  return "def";
}

/* ---------- resonance, as the game shows it: R tabs, board, piece list, totals ---------- */

const DMC_RESO_FIELDS = [
  ["hp", "flat"], ["atk", "flat"], ["def", "flat"], ["mdef", "flat"],
  ["cri", "pct"], ["recri", "pct"], ["cri_dmg", "pct"], ["cri_def", "pct"],
  ["add_dmg", "pct"], ["drop_dmg", "pct"], ["revive", "pct"], ["absorb", "pct"],
  ["clutch", "pct"], ["heal", "pct"], ["defenseIgnore", "pct"], ["normalSkillRate", "pct"],
];
const DMC_BASE_FIELD = { hp: "hp", atk: "atk", def: "def", mdef: "mdef" };

function dmcCubeAttr(id, lv) {
  const a = dmcStats?.resonance?.attrs?.[id];
  if (!a) return { calc: 2, v: {} };
  const levels = Object.keys(a.levels).map(Number);
  const l = levels.includes(lv) ? lv : Math.max(...levels);
  return { calc: a.calc, v: a.levels[l] || {} };
}

function dmcMaxReso(name) {
  const lv = dmcStats?.characters?.[name]?.mainLv;
  return Array.isArray(lv) && lv.length ? lv.length : 15;
}

function dmcMainLevel(name, reso) {
  const lv = dmcStats?.characters?.[name]?.mainLv;
  if (Array.isArray(lv) && lv[reso - 1]) return lv[reso - 1];
  return [1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 7, 8, 9, 10][reso - 1] || 10;
}

/** The main piece's cube: the pattern's own cube from R10 on, the default one before. */
function dmcMainCube(shape, pattern, reso) {
  const pats = dmcStats?.patterns?.[shape] || {};
  const p = pats[pattern];
  if (p && reso >= (p.unlock || 0)) return p.cube;
  const base = Object.values(pats).find((x) => !x.unlock);
  return base?.cube || p?.cube || 0;
}

function dmcPieceLevel(key, shape, reso) {
  return dmcBoard(shape, reso)?.pieces?.[key]?.level || 1;
}

/** One placed item's stats as { field: thousandths } plus its calc type. */
function dmcItemAttr(key, name, build) {
  const shape = dmcShapeOf(name);
  if (key === "main") return dmcCubeAttr(dmcMainCube(shape, build.pattern, build.reso), dmcMainLevel(name, build.reso));
  return dmcCubeAttr(dmcStats?.resonance?.pieces?.[key]?.id, dmcPieceLevel(key, shape, build.reso));
}

function dmcItemCube(key, name, build) {
  const shape = dmcShapeOf(name);
  return key === "main" ? dmcMainCube(shape, build.pattern, build.reso) : dmcStats?.resonance?.pieces?.[key]?.id;
}

/** The game's art for a cube (pattern main pieces use the "mk_" set), or "" when unknown. */
function dmcCubeArt(id) {
  const icon = dmcStats?.resonance?.attrs?.[id]?.icon;
  if (!icon) return "";
  return `images/resonance/${Number(id) > 600 ? "mk_" : ""}${icon}.webp`;
}

/** Art for a list or board item: the main piece shows its pattern art (Placidity until R10). */
function dmcItemArt(key, name, build) {
  if (key !== "main") return dmcCubeArt(dmcItemCube(key, name, build));
  const shape = dmcShapeOf(name);
  const pats = dmcStats?.patterns?.[shape] || {};
  const cube = dmcMainCube(shape, build.pattern, build.reso);
  const pattern = Object.keys(pats).find((p) => pats[p].cube === cube) || build.pattern;
  return typeof getPatternIconPathForShape === "function" ? getPatternIconPathForShape(shape, pattern) : "";
}

/** Art loaded: its cells on the board switch from solid colour to the game's look. */
/** Art files already loaded once: a re-render marks them ready in the markup, so nothing flashes. */
const dmcArtReady = new Set();
const dmcArtTried = new Set();

/** Warms the browser cache with every piece's art (and this character's pattern art). */
function dmcPreloadArt(name) {
  const urls = Object.values(dmcStats?.resonance?.pieces || {}).map((p) => dmcCubeArt(p.id));
  const shape = name ? dmcShapeOf(name) : "";
  if (shape && typeof getPatternIconPathForShape === "function")
    for (const p of Object.keys(dmcStats?.patterns?.[shape] || {})) urls.push(getPatternIconPathForShape(shape, p));
  for (const url of urls) {
    if (!url || dmcArtReady.has(url) || dmcArtTried.has(url)) continue;
    dmcArtTried.add(url);
    const img = new Image();
    img.onload = () => dmcArtReady.add(url);
    img.src = url;
  }
}

function dmcArtLoaded(img) {
  dmcArtReady.add(img.getAttribute("src"));
  const i = img.dataset.i;
  const host = img.closest(".dmc-board, .dmc-inv-shape");
  if (!host) return;
  if (i != null) host.querySelectorAll(`.dmc-cell[data-i="${i}"]`).forEach((c) => c.classList.add("has-art"));
  else host.classList.add("has-art");
}

/** Engine-facing stats of a cube level (fractions). */
function dmcAttrToStats(v) {
  return {
    atkPct: dmcNum(v.atk) / 1000,
    dmgBonus: dmcNum(v.add_dmg) / 1000,
    critRate: dmcNum(v.cri) / 1000,
    critDmg: dmcNum(v.cri_dmg) / 1000,
    incantMight: dmcNum(v.normalSkillRate) / 1000,
    ultMight: dmcNum(v.clutch) / 1000,
    pen: dmcNum(v.defenseIgnore) / 1000,
  };
}

/** Sum of everything on the board: percent fields in thousandths, base-stat fields as flat values. */
function dmcResoTotals(name, build, base) {
  const pct = {};
  const flatMain = {};
  const flatPiece = {};
  for (const [key] of build.board || []) {
    const { calc, v } = dmcItemAttr(key, name, build);
    for (const [f, n] of Object.entries(v)) {
      const bucket = DMC_BASE_FIELD[f] ? (calc === 1 ? flatMain : flatPiece) : pct;
      bucket[f] = (bucket[f] || 0) + n;
    }
  }
  const out = {};
  for (const [f, kind] of DMC_RESO_FIELDS) {
    if (kind === "flat") {
      const b = dmcNum(base[DMC_BASE_FIELD[f]]);
      out[f] = Math.floor((b * dmcNum(flatPiece[f])) / 1000) + Math.floor((b * dmcNum(flatMain[f])) / 1000);
    } else out[f] = dmcNum(pct[f]) / 10;
  }
  return out;
}

function dmcFieldLabel(f) {
  return dmcT("rf." + f);
}

function dmcAttrLines(calc, v, base) {
  return DMC_RESO_FIELDS.filter(([f]) => dmcNum(v[f]))
    .map(([f, kind]) => {
      const val = kind === "flat" && calc === 1 ? `+${Math.floor((dmcNum(base[DMC_BASE_FIELD[f]]) * v[f]) / 1000)}` : `+${+(v[f] / 10).toFixed(1)}%`;
      return `<span class="dmc-inv-stat"><span>${escapeHtml(dmcFieldLabel(f))}</span><b>${val}</b></span>`;
    })
    .join("");
}

/** Outline of a piece: an edge wherever a filled cell meets an empty one. */
function dmcPieceOutlineSvg(cells, cls = "dmc-outline-svg") {
  const rows = cells.length;
  const cols = Math.max(...cells.map((r) => r.length));
  const u = 10;
  const on = (x, y) => y >= 0 && y < rows && x >= 0 && x < cols && cells[y][x];
  const lines = [];
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      if (!on(x, y)) continue;
      const X = x * u + 1;
      const Y = y * u + 1;
      if (!on(x, y - 1)) lines.push(`M${X} ${Y}h${u}`);
      if (!on(x, y + 1)) lines.push(`M${X} ${Y + u}h${u}`);
      if (!on(x - 1, y)) lines.push(`M${X} ${Y}v${u}`);
      if (!on(x + 1, y)) lines.push(`M${X + u} ${Y}v${u}`);
    }
  const dots = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (on(x, y)) dots.push(`<rect x="${x * u + 4.5}" y="${y * u + 4.5}" width="3" height="3" />`);
  return `<svg class="${cls}" viewBox="0 0 ${cols * u + 2} ${rows * u + 2}" width="${(cols * u + 2) * 2.4}" height="${(rows * u + 2) * 2.4}" aria-hidden="true"><path d="${lines.join("")}" />${dots.join("")}</svg>`;
}

function dmcResoSummary(key, name, b) {
  const placed = (b.board || []).length;
  const shape = dmcShapeOf(name);
  return `<div class="dmc-reso-summary">
    <span class="dmc-tag">R${b.reso}</span>
    <span>${escapeHtml(dmcPatternName(shape, b.reso >= 10 ? b.pattern : dmcPatternList(shape)[0]))}</span>
    <span class="dmc-hint">${escapeHtml(dmcT("piecesPlaced", { n: placed }))}</span>
    <button type="button" class="dmc-link-btn" data-dmc-reso-edit="${key}">${escapeHtml(dmcT("editReso"))}</button>
  </div>`;
}

function dmcResoPanelHtml(name, resA, resB) {
  const lab = dmcState.lab;
  const key = lab.resoBuild === "B" ? "B" : "A";
  const b = lab.builds[key];
  const res = key === "A" ? resA : resB;
  const shape = dmcShapeOf(name);
  const maxR = dmcMaxReso(name);
  const { w, h } = dmcBoardDims(shape, b.reso);
  const grid = dmcBoardGrid(b.board, shape, w, h);
  const inv = dmcBoard(shape, b.reso)?.pieces || {};
  const counts = dmcCountsFromBoard(b.board);
  const pieces = dmcStats?.resonance?.pieces || {};
  const color = typeof getPatternColor === "function" ? getPatternColor(b.pattern) : "";
  const sel = dmcBoardSel && dmcBoardSel.build === key ? dmcBoardSel : null;
  const mainPlaced = (b.board || []).some((p) => p[0] === "main");
  const baseFlat = { ...res.base, atk: res.baseAtk };
  const pats = dmcPatternList(shape);

  dmcPreloadArt(name);
  const artOf = (b.board || []).map(([k]) => dmcItemArt(k, name, b));
  const cells = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = grid[y][x];
      const p = i >= 0 ? b.board[i] : null;
      const edge = (nx, ny) => (ny < 0 || ny >= h || nx < 0 || nx >= w || grid[ny][nx] !== i ? 1 : 0);
      const cls = p
        ? ` is-filled tone-${dmcPieceTone(p[0])}${dmcArtReady.has(artOf[i]) ? " has-art" : ""}${edge(x, y - 1) ? " e-t" : ""}${edge(x + 1, y) ? " e-r" : ""}${edge(x, y + 1) ? " e-b" : ""}${edge(x - 1, y) ? " e-l" : ""}`
        : "";
      cells.push(`<span class="dmc-cell${cls}" data-x="${x}" data-y="${y}"${p ? ` data-i="${i}" title="${escapeHtml(p[0] === "main" ? dmcT("mainPiece") : dmcT("piece." + p[0]))}"` : ""}></span>`);
    }

  // Game art over each placed piece, turned with it (cells stay underneath for clicks and drops).
  const boardArt = (b.board || [])
    .map(([k, rot, x, y], i) => {
      const art = artOf[i];
      if (!art) return "";
      const m = dmcPieceCells(k, shape);
      const rows = m.length;
      const cols = Math.max(...m.map((r) => r.length));
      const [bw, bh] = rot % 2 ? [rows, cols] : [cols, rows];
      return `<span class="dmc-art" style="--x:${x};--y:${y};--bw:${bw};--bh:${bh};--iw:${cols};--ih:${rows};--rot:${rot * 90}deg"><img src="${escapeHtml(art)}" alt="" data-i="${i}" onload="dmcArtLoaded(this)" onerror="this.parentNode.remove()" /></span>`;
    })
    .join("");

  const card = (k) => {
    const have = k === "main" ? 1 : inv[k]?.count || 0;
    const used = k === "main" ? (mainPlaced ? 1 : 0) : counts[k];
    const left = have - used;
    const { calc, v } = dmcItemAttr(k, name, b);
    const lv = k === "main" ? dmcMainLevel(name, b.reso) : dmcPieceLevel(k, shape, b.reso);
    const active = sel && sel.key === k;
    const baseCells = dmcPieceCells(k, shape);
    const shapeCells = dmcRotate(baseCells, active ? sel.rot : 0);
    const art = dmcItemArt(k, name, b);
    return `<div class="dmc-inv-card tone-${dmcPieceTone(k)}${active ? " is-active" : ""}${left <= 0 ? " is-empty" : ""}" data-dmc-sel="${key}.${k}" role="button" tabindex="0"
      title="${escapeHtml(k === "main" ? dmcT("mainPiece") : dmcT("piece." + k))}">
      <span class="dmc-inv-shape${art && dmcArtReady.has(art) ? " has-art" : ""}" style="--bw:${shapeCells[0].length};--bh:${shapeCells.length}"><span class="dmc-inv-fit">${dmcPieceOutlineSvg(shapeCells)}${art ? `<img class="dmc-inv-art" src="${escapeHtml(art)}" alt="" style="--iw:${baseCells[0].length};--ih:${baseCells.length};--rot:${(active ? sel.rot : 0) * 90}deg" onload="dmcArtLoaded(this)" onerror="this.remove()" />` : ""}</span><span class="dmc-inv-count">${left}/${have}</span></span>
      <span class="dmc-inv-info"><b class="dmc-inv-lv">Lv. ${lv}</b>${dmcAttrLines(calc, v, baseFlat)}</span>
    </div>`;
  };
  const keys = ["main", ...DMC_PIECE_ORDER.filter((k) => pieces[k] && (inv[k]?.count || 0) > 0)];
  const totals = dmcResoTotals(name, b, baseFlat);

  return `
  <section class="dmc-panel dmc-reso" id="dmc-reso" data-build="${key}">
    <header class="dmc-reso-head">
      <h3 class="dmc-reso-title">${escapeHtml(dmcT("resonance"))}</h3>
      <div class="dmc-seg dmc-seg-sm" role="tablist">
        ${["A", "B"].map((k) => `<button type="button" class="dmc-seg-btn${k === key ? " is-active" : ""}" data-dmc-reso-build="${k}">${escapeHtml(dmcT(k === "A" ? "buildA" : "buildB"))}</button>`).join("")}
      </div>
      <div class="dmc-reso-tabs" role="tablist">
        ${Array.from({ length: maxR }, (_, i) => i + 1)
          .map((r) => `<button type="button" class="dmc-reso-tab${b.reso === r ? " is-active" : ""}" data-dmc-b="${key}.reso" data-val="${r}">${r}</button>`)
          .join("")}
      </div>
    </header>
    <div class="dmc-patterns">
      ${pats
        .map((p) => {
          const locked = b.reso < (dmcStats.patterns[shape][p].unlock || 0);
          const icon = typeof getPatternIconPathForShape === "function" ? getPatternIconPathForShape(shape, p) : "";
          const pc = typeof getPatternColor === "function" ? getPatternColor(p) : "";
          return `<button type="button" class="dmc-pattern${b.pattern === p ? " is-active" : ""}" data-dmc-b="${key}.pattern" data-val="${escapeHtml(p)}" style="--pat:${escapeHtml(pc)}"${locked ? ` disabled title="${escapeHtml(dmcT("patternLocked"))}"` : ""}>
            ${icon ? `<img src="${escapeHtml(icon)}" alt="" loading="lazy" />` : ""}<span>${escapeHtml(dmcPatternName(shape, p))}</span></button>`;
        })
        .join("")}
    </div>
    <div class="dmc-reso-body">
      <div class="dmc-reso-boardcol">
        <div class="dmc-board-frame">
          <button type="button" class="dmc-reso-clear" data-dmc-clear="${key}" title="${escapeHtml(dmcT("clearBoard"))}" aria-label="${escapeHtml(dmcT("clearBoard"))}">✕</button>
          <div class="dmc-board${sel ? " is-placing" : ""}" style="--w:${w};--h:${h};--pat:${escapeHtml(color || "#D05126")}" data-dmc-board="${key}" role="grid" aria-label="${escapeHtml(dmcT("resonance"))}">${cells.join("")}${boardArt}</div>
        </div>
        <div class="dmc-reso-actions">
          <button type="button" class="btn btn-primary btn-sm" data-dmc-layout="${key}" title="${escapeHtml(dmcT("gameLayoutHint"))}">${escapeHtml(dmcT("gameLayout"))}</button>
          ${dmcInfobookSelect(name, key)}
        </div>
        <div class="dmc-cells-line"><span class="dmc-cells ${res.usage.used > res.usage.cap ? "is-over" : ""}">${dmcCellsHtml(res.usage)}</span></div>
      </div>
      <div class="dmc-reso-inv">${keys.map(card).join("")}</div>
      <div class="dmc-reso-total">
        ${DMC_RESO_FIELDS.map(([f, kind]) => {
          const v = totals[f];
          return `<div class="dmc-total-row${v ? " is-on" : ""}"><span>${escapeHtml(dmcFieldLabel(f))}</span><b>+${kind === "flat" ? v : `${+v.toFixed(1)}%`}</b></div>`;
        }).join("")}
      </div>
    </div>
    <p class="dmc-board-hint">${escapeHtml(dmcT(sel ? "boardHintPlace" : "boardHint"))}</p>
  </section>`;
}

/* ---------------- InfoBook resonance codes ---------------- */

/**
 * Reads an in-game resonance share code: base64 bytes, byte 0 the board style, then two bytes
 * per piece, (cubeId - 1) << 2 | quarter turns and column << 4 | row of the turned piece's
 * top-left corner. Returns board items, or null when the code is unreadable or a cube is unknown.
 */
function dmcDecodeResoCode(code) {
  let bytes;
  try {
    bytes = Array.from(atob(String(code || "").trim()), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  if (bytes.length < 3 || bytes.length % 2 !== 1) return null;
  const byId = {};
  for (const [k, p] of Object.entries(dmcStats?.resonance?.pieces || {})) byId[p.id] = k;
  const out = [];
  for (let i = 1; i < bytes.length; i += 2) {
    const id = (bytes[i] >> 2) + 1;
    const rot = bytes[i] & 3;
    const key = (id >= 41 && id <= 44) || (id >= 61 && id <= 64) ? "main" : byId[id];
    if (!key) return null;
    out.push([key, rot, bytes[i + 1] >> 4, bytes[i + 1] & 15]);
  }
  return out;
}

/** True when the items fit the board of that resonance level and its piece supply. */
function dmcBoardValid(board, shape, reso) {
  const { w, h } = dmcBoardDims(shape, reso);
  const inv = dmcBoard(shape, reso)?.pieces || {};
  const grid = Array.from({ length: h }, () => Array(w).fill(-1));
  let mains = 0;
  for (const [key, rot, x, y] of board) {
    if (key === "main" && ++mains > 1) return false;
    for (const [cx, cy] of dmcFootprint(key, rot, x, y, shape)) {
      if (cx < 0 || cy < 0 || cx >= w || cy >= h || grid[cy][cx] !== -1) return false;
      grid[cy][cx] = 1;
    }
  }
  const used = dmcCountsFromBoard(board);
  return Object.keys(used).every((k) => used[k] <= (inv[k]?.count || 0));
}

function dmcInfobookCodes(name) {
  const entry = typeof getBuild === "function" ? getBuild(name) : null;
  return Object.entries(entry?.resonance || {}).filter(([, code]) => typeof code === "string" && code);
}

function dmcInfobookSelect(name, key) {
  const codes = dmcInfobookCodes(name);
  if (!codes.length) return "";
  const label = (l) => (typeof displayResonanceLabel === "function" ? displayResonanceLabel(l) : l);
  return `<select class="dmc-select dmc-infobook" data-dmc-infobook="${key}" aria-label="${escapeHtml(dmcT("infobookReso"))}">
    <option value="">${escapeHtml(dmcT("infobookReso"))}</option>
    ${codes.map(([l], i) => `<option value="${i}">${escapeHtml(label(l))}</option>`).join("")}
  </select>`;
}

/**
 * Loads an InfoBook layout into a build. Keeps the current resonance level when the layout fits
 * it, otherwise moves to the lowest level (R10 and up) that holds it. Returns false if none does.
 */
function dmcApplyResoCode(name, build, code) {
  const shape = dmcShapeOf(name);
  const board = dmcDecodeResoCode(code);
  if (!board) return false;
  const maxR = dmcMaxReso(name);
  const levels = [build.reso, ...Array.from({ length: maxR }, (_, i) => i + 1).filter((r) => r >= Math.min(10, maxR))];
  const reso = levels.find((r) => r <= maxR && dmcBoardValid(board, shape, r));
  if (!reso) return false;
  build.reso = reso;
  dmcSetBoard(build, board);
  return true;
}

/** Placement anchored so the cell under the pointer is the piece's first filled cell. */
function dmcPlacementAt(shape, key, rot, x, y) {
  const m = dmcRotate(dmcPieceCells(key, shape), rot);
  const dx = m[0].findIndex((v) => v);
  return [key, rot, x - Math.max(0, dx), y];
}

/**
 * Turns a placed piece a quarter clockwise where it sits. Tries the same corner, then the
 * same centre, then the nearest spot that fits; returns the new board or null when none does.
 */
function dmcRotatePlaced(board, i, shape, w, h) {
  const [key, rot, x, y] = board[i];
  const others = board.filter((_, j) => j !== i);
  const grid = dmcBoardGrid(others, shape, w, h);
  const r = (rot + 1) % 4;
  const m0 = dmcRotate(dmcPieceCells(key, shape), rot);
  const m1 = dmcRotate(dmcPieceCells(key, shape), r);
  const cx = x + (Math.max(...m0.map((row) => row.length)) - Math.max(...m1.map((row) => row.length))) / 2;
  const cy = y + (m0.length - m1.length) / 2;
  const tries = [[x, y]];
  for (let d = 0; d <= 2; d++)
    for (let oy = -d; oy <= d; oy++)
      for (let ox = -d; ox <= d; ox++)
        if (Math.max(Math.abs(ox), Math.abs(oy)) === d) tries.push([Math.round(cx) + ox, Math.round(cy) + oy]);
  for (const [nx, ny] of tries) {
    if (dmcFits(grid, w, h, dmcFootprint(key, r, nx, ny, shape))) {
      const next = board.slice();
      next[i] = [key, r, nx, ny];
      return next;
    }
  }
  return null;
}

let dmcLastTap = null; // { build, i, t } for double tap on a placed piece

/**
 * Pointer drag (mouse, pen and touch): a piece icon from the list, or a placed piece.
 * Over the board it shows where it lands; let go outside the board and a placed piece is removed.
 */
function dmcStartDrag(e, ctx) {
  const { boardEl, b, bk, shape, key, rot, from, grab, art, rerender } = ctx;
  const { w, h } = dmcBoardDims(shape, b.reso);
  const sx = e.clientX;
  const sy = e.clientY;
  let moving = false;
  let float = null;
  let last = null;
  const cellPx = () => boardEl.querySelector(".dmc-cell")?.getBoundingClientRect().width || 40;
  const clearGhost = () => boardEl.querySelectorAll(".is-ghost, .is-ghost-bad").forEach((c) => c.classList.remove("is-ghost", "is-ghost-bad"));
  const others = from >= 0 ? b.board.filter((_, j) => j !== from) : b.board;
  const target = (px, py) => {
    const cell = document.elementFromPoint(px, py)?.closest(".dmc-cell");
    if (!cell || !boardEl.contains(cell)) return null;
    const placement = [key, rot, +cell.dataset.x - grab[0], +cell.dataset.y - grab[1]];
    const cells = dmcFootprint(...placement, shape);
    return { placement, cells, ok: dmcFits(dmcBoardGrid(others, shape, w, h), w, h, cells) };
  };
  const begin = () => {
    moving = true;
    const m = dmcRotate(dmcPieceCells(key, shape), rot);
    const px = cellPx();
    const base = dmcPieceCells(key, shape);
    float = document.createElement("div");
    float.className = "dmc-drag-float";
    float.style.cssText = `width:${Math.max(...m.map((r) => r.length)) * px}px;height:${m.length * px}px;--gx:${(grab[0] + 0.5) * px}px;--gy:${(grab[1] + 0.5) * px}px`;
    if (art) {
      const img = document.createElement("img");
      img.src = art;
      img.alt = "";
      img.style.cssText = `width:${Math.max(...base.map((r) => r.length)) * px}px;height:${base.length * px}px;--rot:${rot * 90}deg`;
      float.appendChild(img);
    } else float.innerHTML = dmcPieceOutlineSvg(m);
    document.body.appendChild(float);
    if (from >= 0) boardEl.querySelectorAll(`[data-i="${from}"]`).forEach((c) => c.classList.add("is-lifted"));
    document.body.classList.add("dmc-dragging");
  };
  const move = (ev) => {
    if (!moving) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      begin();
    }
    ev.preventDefault();
    // Near the top or bottom edge the page scrolls, so the list can reach the board on phones.
    const edge = 70;
    if (ev.clientY < edge) window.scrollBy(0, -Math.ceil((edge - ev.clientY) / 4));
    else if (ev.clientY > window.innerHeight - edge) window.scrollBy(0, Math.ceil((ev.clientY - window.innerHeight + edge) / 4));
    float.style.left = `${ev.clientX}px`;
    float.style.top = `${ev.clientY}px`;
    clearGhost();
    last = target(ev.clientX, ev.clientY);
    float.classList.toggle("is-off", !last);
    if (last) last.cells.forEach(([cx, cy]) => boardEl.querySelector(`[data-x="${cx}"][data-y="${cy}"]`)?.classList.add(last.ok ? "is-ghost" : "is-ghost-bad"));
  };
  const end = (ev) => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", end);
    document.removeEventListener("pointercancel", end);
    if (!moving) return ctx.onTap?.();
    float?.remove();
    document.body.classList.remove("dmc-dragging");
    // Swallow only the click this drag would fire.
    const swallow = (ce) => {
      ce.stopPropagation();
      ce.preventDefault();
    };
    document.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => document.removeEventListener("click", swallow, { capture: true }), 60);
    const t = ev.type === "pointercancel" ? null : target(ev.clientX, ev.clientY);
    if (t && t.ok) dmcSetBoard(b, [...others, t.placement]);
    else if (!t && from >= 0 && ev.type !== "pointercancel") dmcSetBoard(b, others); // dropped off the board
    rerender();
  };
  document.addEventListener("pointermove", move, { passive: false });
  document.addEventListener("pointerup", end);
  document.addEventListener("pointercancel", end);
}

function dmcBindBoard(host, name, rerender) {
  const lab = dmcState.lab;
  const shape = dmcShapeOf(name);
  const pick = (el) => {
    const [bk, k] = el.dataset.dmcSel.split(".");
    const same = dmcBoardSel && dmcBoardSel.build === bk && dmcBoardSel.key === k;
    if (!same && el.classList.contains("is-empty")) return;
    dmcBoardSel = same ? null : { build: bk, key: k, rot: 0 };
    rerender();
  };
  host.querySelectorAll("[data-dmc-sel]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest(".dmc-inv-shape")) return; // the icon handles its own taps
      pick(el);
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        pick(el);
      }
    });
    // Only the piece icon is dragged onto the board; the card stays in the list.
    const icon = el.querySelector(".dmc-inv-shape");
    icon?.addEventListener("pointerdown", (e) => {
      if (e.button > 0 || el.classList.contains("is-empty")) return;
      const [bk, k] = el.dataset.dmcSel.split(".");
      const boardEl = host.querySelector(`[data-dmc-board="${bk}"]`);
      if (!boardEl) return;
      e.preventDefault();
      const rot = dmcBoardSel && dmcBoardSel.build === bk && dmcBoardSel.key === k ? dmcBoardSel.rot : 0;
      const m = dmcRotate(dmcPieceCells(k, shape), rot);
      const b = lab.builds[bk];
      dmcStartDrag(e, {
        boardEl, b, bk, shape, key: k, rot, from: -1,
        grab: [Math.max(0, m[0].findIndex((v) => v)), 0],
        art: dmcItemArt(k, name, b),
        rerender,
        onTap: () => {
          // Tapping the icon of the piece in hand turns it; otherwise it picks the piece up.
          if (dmcBoardSel && dmcBoardSel.build === bk && dmcBoardSel.key === k) {
            dmcBoardSel.rot = (dmcBoardSel.rot + 1) % 4;
            rerender();
          } else pick(el);
        },
      });
    });
  });
  host.querySelectorAll("[data-dmc-reso-build]").forEach((el) =>
    el.addEventListener("click", () => {
      lab.resoBuild = el.dataset.dmcResoBuild;
      dmcBoardSel = null;
      rerender();
    })
  );
  host.querySelectorAll("[data-dmc-reso-edit]").forEach((el) =>
    el.addEventListener("click", () => {
      lab.resoBuild = el.dataset.dmcResoEdit;
      dmcBoardSel = null;
      rerender();
      document.getElementById("dmc-reso")?.scrollIntoView({ behavior: "smooth", block: "start" });
    })
  );
  host.querySelectorAll("[data-dmc-board]").forEach((boardEl) => {
    const bk = boardEl.dataset.dmcBoard;
    const b = lab.builds[bk];
    const { w, h } = dmcBoardDims(shape, b.reso);
    const clearGhost = () => boardEl.querySelectorAll(".is-ghost, .is-ghost-bad").forEach((c) => c.classList.remove("is-ghost", "is-ghost-bad"));
    const flashBad = (i) =>
      boardEl.querySelectorAll(`[data-i="${i}"]`).forEach((c) => {
        c.classList.remove("is-shake");
        void c.offsetWidth;
        c.classList.add("is-shake");
      });
    boardEl.addEventListener("mouseover", (e) => {
      const cell = e.target.closest(".dmc-cell");
      clearGhost();
      if (!cell || !dmcBoardSel || dmcBoardSel.build !== bk || document.body.classList.contains("dmc-dragging")) return;
      const [k, r, x, y] = dmcPlacementAt(shape, dmcBoardSel.key, dmcBoardSel.rot, +cell.dataset.x, +cell.dataset.y);
      const cells = dmcFootprint(k, r, x, y, shape);
      const ok = dmcFits(dmcBoardGrid(b.board, shape, w, h), w, h, cells);
      cells.forEach(([cx, cy]) => boardEl.querySelector(`[data-x="${cx}"][data-y="${cy}"]`)?.classList.add(ok ? "is-ghost" : "is-ghost-bad"));
    });
    boardEl.addEventListener("mouseleave", clearGhost);
    // A placed piece: drag to move it (off the board removes it), tap twice to turn it.
    boardEl.addEventListener("pointerdown", (e) => {
      const cell = e.target.closest(".dmc-cell[data-i]");
      if (!cell || e.button > 0) return;
      e.preventDefault();
      const i = +cell.dataset.i;
      const [k, rot, px, py] = b.board[i];
      dmcStartDrag(e, {
        boardEl, b, bk, shape, key: k, rot, from: i,
        grab: [+cell.dataset.x - px, +cell.dataset.y - py],
        art: dmcItemArt(k, name, b),
        rerender,
        onTap: () => {
          const now = Date.now();
          const prev = dmcLastTap;
          dmcLastTap = { build: bk, i, t: now };
          if (!prev || prev.build !== bk || prev.i !== i || now - prev.t > 450) return;
          dmcLastTap = null;
          const next = dmcRotatePlaced(b.board, i, shape, w, h);
          if (!next) return flashBad(i);
          dmcSetBoard(b, next);
          rerender();
        },
      });
    });
    boardEl.addEventListener("contextmenu", (e) => {
      const cell = e.target.closest(".dmc-cell[data-i]");
      if (!cell) return;
      e.preventDefault();
      dmcSetBoard(b, b.board.filter((_, i) => i !== +cell.dataset.i));
      rerender();
    });
    // With a piece in hand: tap an empty cell to put it down.
    boardEl.addEventListener("click", (e) => {
      const cell = e.target.closest(".dmc-cell");
      if (!cell || cell.dataset.i != null) return;
      const sel = dmcBoardSel && dmcBoardSel.build === bk ? dmcBoardSel : null;
      if (!sel) return;
      const placement = dmcPlacementAt(shape, sel.key, sel.rot, +cell.dataset.x, +cell.dataset.y);
      const cells = dmcFootprint(...placement, shape);
      if (!dmcFits(dmcBoardGrid(b.board, shape, w, h), w, h, cells)) return;
      dmcSetBoard(b, [...b.board, placement]);
      const inv = dmcBoard(shape, b.reso)?.pieces || {};
      const left = sel.key === "main" ? 0 : (inv[sel.key]?.count || 0) - b.pieces[sel.key];
      if (left <= 0) dmcBoardSel = null;
      rerender();
    });
  });
  host.querySelectorAll("[data-dmc-layout]").forEach((el) =>
    el.addEventListener("click", () => {
      const b = lab.builds[el.dataset.dmcLayout];
      dmcSetBoard(b, dmcGameLayout(shape, b.reso));
      dmcBoardSel = null;
      rerender();
    })
  );
  host.querySelectorAll("[data-dmc-infobook]").forEach((el) =>
    el.addEventListener("change", () => {
      const codes = dmcInfobookCodes(name);
      const entry = codes[+el.value];
      if (!entry) return;
      const b = lab.builds[el.dataset.dmcInfobook];
      dmcBoardSel = null;
      if (!dmcApplyResoCode(name, b, entry[1])) {
        el.value = "";
        if (typeof showToast === "function") showToast(dmcT("infobookResoBad"));
        else alert(dmcT("infobookResoBad"));
        return;
      }
      rerender();
    })
  );
  host.querySelectorAll("[data-dmc-clear]").forEach((el) =>
    el.addEventListener("click", () => {
      const b = lab.builds[el.dataset.dmcClear];
      dmcSetBoard(b, (b.board || []).filter((p) => p[0] === "main"));
      dmcBoardSel = null;
      rerender();
    })
  );
}

document.addEventListener("keydown", (e) => {
  if (!dmcBoardSel || !document.querySelector("[data-dmc-board]")) return;
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.key === "r" || e.key === "R") {
    dmcBoardSel.rot = (dmcBoardSel.rot + 1) % 4;
    dmcSave();
    renderDmgCalcBoard();
  } else if (e.key === "Escape") {
    dmcBoardSel = null;
    renderDmgCalcBoard();
  }
});

/** Everything the formula needs for one build, before and after battle buffs. */
function dmcEvalBuild(name, build, lab, overrides) {
  const shape = dmcShapeOf(name);
  const base = dmcBaseStats(name, build.insight, build.level);
  const baseAtk = build.baseAtk != null && build.baseAtk !== "" ? dmcNum(build.baseAtk) : base.atk;
  const technic = build.technic != null && build.technic !== "" ? dmcNum(build.technic) : base.technic;
  const chube = dmcBuildChube(build);
  // Only what sits on the board counts, the main piece included (as in game).
  const mainOn = !Array.isArray(build.board) || build.board.some((p) => p[0] === "main");
  const pat = mainOn ? dmcAttrToStats(dmcItemAttr("main", name, build).v) : dmcAttrToStats({});
  const pieceSum = { atkPct: 0, dmgBonus: 0, critRate: 0, critDmg: 0, incantMight: 0, ultMight: 0, pen: 0 };
  for (const key of DMC_PIECE_ORDER) {
    const n = dmcNum(build.pieces[key]);
    if (!n) continue;
    const s = dmcAttrToStats(dmcItemAttr(key, name, build).v);
    for (const k in pieceSum) pieceSum[k] += n * dmcNum(s[k]);
  }
  const ex = { ...build.extra, ...(overrides || {}) };
  const buffs = lab.buffs;
  const skill = lab.skill;
  const preAtk =
    Math.floor(baseAtk * (1 + pieceSum.atkPct + chube.atkPct)) + chube.atk + Math.floor(baseAtk * dmcNum(pat.atkPct));
  const atk = preAtk * (1 + dmcNum(ex.atkPct) / 100 + dmcNum(buffs.atkPct) / 100) + dmcNum(ex.atkFlat);
  const preCr = technic / 3000 + pieceSum.critRate + chube.critRate + dmcNum(pat.critRate);
  const preCd = 1.3 + technic / 2000 + pieceSum.critDmg + chube.critDmg + dmcNum(pat.critDmg);
  const preDmg = pieceSum.dmgBonus + chube.dmgBonus + dmcNum(pat.dmgBonus);
  const preMight =
    skill === "ult"
      ? chube.ultMight + dmcNum(pat.ultMight) + pieceSum.ultMight
      : skill === "incant"
        ? chube.incantMight + dmcNum(pat.incantMight) + pieceSum.incantMight
        : 0;
  const cr = preCr + dmcNum(ex.critRate) / 100 + dmcNum(buffs.critRate) / 100;
  const cd = preCd + dmcNum(ex.critDmg) / 100 + dmcNum(buffs.critDmg) / 100;
  const dmg = preDmg + dmcNum(ex.dmgBonus) / 100 + dmcNum(buffs.dmgBonus) / 100;
  const might = preMight + dmcNum(ex.might) / 100 + dmcNum(buffs.might) / 100;
  const pen = dmcNum(pat.pen) + pieceSum.pen + dmcNum(ex.pen) / 100 + dmcNum(buffs.pen) / 100;
  const hit = dmcHit({
    atk,
    def: dmcNum(lab.boss.def),
    defShred: dmcNum(buffs.defShred) / 100,
    pen,
    dmg,
    dmgRed: dmcNum(lab.boss.dmgRed) / 100,
    cr,
    cd,
    critDef: dmcNum(lab.boss.critDef) / 100,
    might,
    mult: dmcNum(lab.mult, 100) / 100,
    afflatus: dmcNum(lab.boss.afflatus, 1) > 1 ? 1.3 : 1,
  });
  return {
    shape,
    base,
    baseAtk,
    technic,
    chube,
    pat,
    pieceSum,
    pre: { atk: preAtk, cr: preCr, cd: preCd, dmg: preDmg, might: preMight },
    atk,
    cr,
    cd,
    dmg,
    might,
    pen,
    hit,
    usage: dmcBoardUsage(shape, build),
  };
}

function dmcCritTerm(cr, cdNet) {
  if (cr >= 1) return cdNet;
  const c = Math.max(0, cr);
  return 1 - c + c * cdNet;
}

function dmcHit(p) {
  // Floors as measured in game: ATK−DEF never drops under 10% of ATK, the DMG bonus term
  // under 0.3, the crit multiplier (Crit DMG − Crit DEF) under 1.1, Might under 0.
  const atkDef = Math.max(p.atk * 0.1, p.atk - Math.max(0, p.def * (1 - p.defShred) * (1 - p.pen)));
  const dmgMult = Math.max(0.3, 1 + p.dmg - p.dmgRed);
  const cdNet = Math.max(1.1, p.cd - p.critDef);
  const crit = dmcCritTerm(p.cr, cdNet);
  const mightMult = Math.max(0, 1 + p.might);
  const base = atkDef * dmgMult * mightMult * p.mult * p.afflatus;
  return { atkDef, dmgMult, cdNet, crit, mightMult, nonCrit: base, critHit: base * cdNet, expected: base * crit, excessCr: Math.max(0, p.cr - 1) };
}

/** Gain in expected damage from one more of each stat / piece, for build A. */
function dmcPriority(name, buildKey) {
  const lab = dmcState.lab;
  const build = lab.builds[buildKey];
  const base = dmcEvalBuild(name, build, lab).hit.expected;
  if (!(base > 0)) return { stats: [], pieces: [] };
  const statRows = [
    ["atkPct", dmcT("statAtk")],
    ["dmgBonus", dmcT("statDmg")],
    ["critRate", dmcT("statCr")],
    ["critDmg", dmcT("statCd")],
    ["might", dmcT("statMight")],
    ["pen", dmcT("statPen")],
  ].map(([k, label]) => {
    const extra = { ...build.extra, [k]: dmcNum(build.extra[k]) + 10 };
    const v = dmcEvalBuild(name, build, lab, extra).hit.expected;
    return { key: k, label, gain: v / base - 1 };
  });
  const shape = dmcShapeOf(name);
  const pieces = dmcStats?.resonance?.pieces || {};
  const pieceRows = DMC_OFFENSIVE_PIECES.filter((k) => pieces[k]).map((k) => {
    const b2 = { ...build, pieces: { ...build.pieces, [k]: dmcNum(build.pieces[k]) + 1 } };
    const v = dmcEvalBuild(name, b2, lab).hit.expected;
    const gain = v / base - 1;
    return { key: k, gain, perCell: gain / (pieces[k].size || 1), size: pieces[k].size, stats: dmcPieceStats(k, shape, build.reso) };
  });
  statRows.sort((a, b) => b.gain - a.gain);
  pieceRows.sort((a, b) => b.perCell - a.perCell);
  return { stats: statRows, pieces: pieceRows };
}

/* ---------------- engine: team sheets ---------------- */

function dmcTeamRows(sheet, boss) {
  const b0 = sheet.boss || {};
  const out = [];
  let plainSum = 0;
  for (const r of sheet.rows) {
    if (r.derived) continue;
    const ct0 = r.critMode === "expected" ? dmcCritTerm(r.critRate, r.critDmgNet) : r.critMode === "always" ? r.critDmgNet : 1;
    const f0 = r.atkDef * (1 + r.dmgNet) * ct0;
    const k = f0 ? r.dmg / f0 : 0;
    const atkDef = Math.max(0, r.atkSum - boss.def * r.defCoef);
    const dmgNet = r.dmgNet + (dmcNum(b0.dmgRed) - boss.dmgRed);
    const cdNet = r.critDmgNet + (dmcNum(b0.critDef) - boss.critDef);
    const ct = r.critMode === "expected" ? dmcCritTerm(r.critRate, cdNet) : r.critMode === "always" ? cdNet : 1;
    const dmg = k * atkDef * Math.max(0, 1 + dmgNet) * ct;
    plainSum += dmg;
    out.push({ ...r, atkDefNow: atkDef, dmgNetNow: dmgNet, cdNow: cdNet, critNow: ct, dmgNow: dmg });
  }
  for (const r of sheet.rows) {
    if (!r.derived) continue;
    const dmg = r.ratio != null ? plainSum * r.ratio : r.dmg;
    out.push({ ...r, dmgNow: dmg });
  }
  return out;
}

function dmcTeamEval(team, p, boss) {
  const sheet = team.portraits[p];
  if (!sheet) return null;
  const rows = dmcTeamRows(sheet, boss);
  const total = rows.reduce((s, r) => s + r.dmgNow, 0);
  const turns = sheet.turns || 1;
  const perMember = {};
  for (const m of team.members) perMember[m.name] = 0;
  const copyTo = team.members.find((m) => m.nameZh === "赫多涅")?.name;
  let other = 0;
  for (const r of rows) {
    const who = r.member || (r.derived === "copy" ? copyTo : null);
    if (who) perMember[who] = (perMember[who] || 0) + r.dmgNow;
    else other += r.dmgNow;
  }
  return { rows, total, turns, dpr: total / turns, perMember, other, sheet };
}

function dmcTeamBoss(team) {
  const st = dmcState.team;
  const anySheet = team.portraits["0"] || Object.values(team.portraits)[0];
  const b = anySheet?.boss || { def: 1100, dmgRed: 0.5, critDef: 0.3 };
  if (st.boss && st.boss.team === team.id) return st.boss;
  return { team: team.id, def: b.def, dmgRed: b.dmgRed, critDef: b.critDef };
}

function dmcSheetPortrait(team, p) {
  if (team.portraits[p]) return p;
  // Igor's sheet has no P3 page: P3 changes nothing, the curve repeats P2.
  const keys = Object.keys(team.portraits).sort();
  let best = keys[0];
  for (const k of keys) if (Number(k) <= Number(p)) best = k;
  return best;
}

/* ---------------- render: shell ---------------- */

let dmcLastTabAnim = "";

function renderDmgCalcBoard() {
  const host = document.getElementById("dmgcalc-board");
  if (!host) return;
  document.querySelectorAll("[data-dmgcalc-tab]").forEach((btn) => {
    const tab = btn.dataset.dmgcalcTab;
    btn.classList.toggle("is-active", tab === dmcState.tab);
    btn.setAttribute("aria-selected", String(tab === dmcState.tab));
    btn.textContent = dmcT("tab." + tab);
    if (!btn.dataset.bound) {
      btn.dataset.bound = "1";
      btn.addEventListener("click", () => {
        if (dmcState.tab === tab) return;
        dmcState.tab = tab;
        dmcSave();
        renderDmgCalcBoard();
      });
    }
  });
  if (!dmcStats || !dmcTeams) {
    host.innerHTML = `<div class="dmc-loading">${escapeHtml(dmcT("loading"))}</div>`;
    dmcEnsureData();
    return;
  }
  const tabChanged = dmcLastTabAnim && dmcLastTabAnim !== dmcState.tab;
  dmcLastTabAnim = dmcState.tab;
  if (dmcState.tab === "team") dmcRenderTeam(host);
  else if (dmcState.tab === "formula") dmcRenderFormula(host);
  else dmcRenderLab(host);
  if (tabChanged && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    host.animate(
      [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }],
      { duration: 210, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
    );
  }
  dmcRenderPicker();
}

/* ---------------- render: Build Lab ---------------- */

function dmcLabCharacter() {
  const lab = dmcState.lab;
  const names = Object.keys(dmcStats?.characters || {}).filter((n) => characterDb[n]);
  if (!lab.character || !names.includes(lab.character)) {
    lab.character = names.includes("Evelyn") ? "Evelyn" : names[0] || "";
    dmcApplyCharacterDefaults(lab.character);
  }
  return lab.character;
}

function dmcRecommended(name) {
  const entry = (typeof buildsData === "object" && (buildsData[name] || buildsData[resolveCharacterName(name)])) || null;
  const chubes = (entry?.psychubes || []).map((n) => (typeof psychubeKeyFromName === "function" ? psychubeKeyFromName(n) : null)).filter(Boolean);
  return { pattern: entry?.pattern || "", chubes };
}

function dmcSheetMember(name) {
  for (const team of dmcTeams?.teams || []) {
    const m = team.members.find((x) => x.name === name);
    if (m) return { team, member: m };
  }
  return null;
}

/** Picks pattern, psychubes and a sensible board for a newly chosen character. */
function dmcApplyCharacterDefaults(name) {
  const lab = dmcState.lab;
  const shape = dmcShapeOf(name);
  const pats = dmcPatternList(shape);
  const rec = dmcRecommended(name);
  const sheet = dmcSheetMember(name);
  ["A", "B"].forEach((k, i) => {
    const b = dmcDefaultBuild();
    if (sheet && i === 0) {
      dmcApplySheetPreset(b, sheet.member);
    } else {
      b.pattern = pats.includes(rec.pattern) ? rec.pattern : pats.find((p) => p !== "Placidity") || pats[0] || "";
      b.pieces = dmcDefaultPieces(shape, 15);
    }
    b.board = null;
    b.psychube = rec.chubes[i] || rec.chubes[0] || b.psychube || dmcTopChube();
    if (i === 1) {
      // B starts as A with the second pattern / psychube, so the diff means something.
      const alt = pats.find((p) => p !== b.pattern && p !== "Placidity");
      if (!rec.chubes[1] && alt) b.pattern = alt;
    }
    lab.builds[k] = b;
  });
  if (sheet) lab.builds.B = { ...dmcMergeBuild(JSON.parse(JSON.stringify(lab.builds.A))), psychube: rec.chubes[1] || lab.builds.A.psychube };
}

function dmcTopChube() {
  const keys = Object.keys(psychubeDb || {}).sort((a, b) => (psychubeDb[b]?.rarity || 0) - (psychubeDb[a]?.rarity || 0) || Number(psychubeDb[b]?.id || 0) - Number(psychubeDb[a]?.id || 0));
  return keys[0] || "";
}

/** A full offensive board within the level's inventory (crit pieces first, then ATK). */
function dmcDefaultPieces(shape, reso) {
  const board = dmcBoard(shape, reso);
  const pieces = dmcStats?.resonance?.pieces || {};
  const out = { L: 0, J: 0, S: 0, O: 0, T: 0, I: 0, tri: 0, duo: 0, dmg1: 0, Z: 0, red1: 0 };
  let left = (board?.cells || 49) - 5;
  for (const key of ["J", "L", "S", "O", "T", "I", "duo", "tri", "dmg1", "Z", "red1"]) {
    const have = board?.pieces?.[key]?.count || 0;
    const size = pieces[key]?.size || 1;
    const n = Math.min(have, Math.floor(left / size));
    out[key] = n;
    left -= n * size;
  }
  return out;
}

/**
 * Insight or level changed: a typed (or sheet) Base ATK / Technic was set for the old level, so
 * it moves with the game's growth instead of pinning the stat. Keeps the ratio to the game value.
 */
function dmcRescaleOverrides(name, b, prevIns, prevLv) {
  // Always scale from where the value was typed, so stepping through levels does not drift.
  const a = b.ovAnchor || { ins: prevIns, lv: prevLv, baseAtk: b.baseAtk, technic: b.technic };
  b.ovAnchor = a;
  const before = dmcBaseStats(name, a.ins, a.lv);
  const after = dmcBaseStats(name, b.insight, b.level);
  for (const f of ["baseAtk", "technic"]) {
    if (b[f] == null || b[f] === "" || a[f] == null) continue;
    const k = f === "baseAtk" ? "atk" : "technic";
    b[f] = before[k] > 0 ? Math.round((dmcNum(a[f]) * after[k]) / before[k]) : null;
  }
}

/** Fills a build from a CN sheet member (their exact numbers). */
function dmcApplySheetPreset(b, m) {
  b.insight = 3;
  b.level = 60;
  b.baseAtk = m.baseAtk;
  b.technic = m.technic;
  b.ovAnchor = null;
  b.reso = m.resonance || 15;
  b.pattern = m.pattern;
  const p = m.pieces || {};
  const ti = dmcNum(p.TI);
  b.pieces = {
    L: dmcNum(p.L), J: dmcNum(p.J), S: dmcNum(p.S), O: dmcNum(p.O),
    T: Math.min(2, ti), I: Math.max(0, ti - Math.min(2, ti)),
    tri: dmcNum(p.tri), duo: dmcNum(p.duo), dmg1: dmcNum(p.dmg1), Z: dmcNum(p.Z), red1: dmcNum(p.red1),
  };
  b.board = null; // packed onto the 7x7 board on the next render
  const tr = m.triggered || {};
  const might = dmcNum(tr.incantMight) || dmcNum(tr.ultMight);
  b.extra = {
    atkPct: +(dmcNum(tr.atkPct) * 100).toFixed(2),
    atkFlat: dmcNum(tr.atk),
    dmgBonus: +(dmcNum(tr.dmgBonus) * 100).toFixed(2),
    critRate: +(dmcNum(tr.critRate) * 100).toFixed(2),
    critDmg: +(dmcNum(tr.critDmg) * 100).toFixed(2),
    might: +(might * 100).toFixed(2),
    pen: +(dmcNum(tr.pen) * 100).toFixed(2),
  };
  const match = dmcMatchChube(m.psychube || {});
  if (match) {
    b.psychube = match;
    b.chubeCustom = null;
  } else {
    // The sheet's psychube line includes amplification or Euphoria extras no catalogue
    // entry has; keep the sheet's numbers so the build matches the sheet.
    b.psychube = "__sheet";
    b.chubeCustom = { ...(m.psychube || {}) };
  }
}

function dmcMatchChube(ps) {
  const want = {
    atk: dmcNum(ps.atk),
    atkPct: dmcNum(ps.atkPct),
    dmgBonus: dmcNum(ps.dmgBonus),
    critRate: dmcNum(ps.critRate),
    critDmg: dmcNum(ps.critDmg),
    incantMight: dmcNum(ps.incantMight),
    ultMight: dmcNum(ps.ultMight),
  };
  const keys = Object.keys(psychubeDb || {});
  const close = (a, b) => Math.abs(a - b) < 1e-6;
  const hits = keys.filter((k) => {
    const s = dmcChubeStats(k);
    return Object.keys(want).every((f) => close(s[f], want[f]));
  });
  return hits.sort((a, b) => Number(psychubeDb[b]?.id || 0) - Number(psychubeDb[a]?.id || 0))[0] || "";
}

function dmcRenderLab(host) {
  const lab = dmcState.lab;
  const name = dmcLabCharacter();
  const shape = dmcShapeOf(name);
  dmcEnsureBoard(lab.builds.A, shape, name);
  dmcEnsureBoard(lab.builds.B, shape, name);
  const resA = dmcEvalBuild(name, lab.builds.A, lab);
  const resB = dmcEvalBuild(name, lab.builds.B, lab);
  const diff = resA.hit.expected > 0 ? resB.hit.expected / resA.hit.expected - 1 : 0;
  const profile = dmcProfile(name);
  const sheet = dmcSheetMember(name);
  const aff = dmcAfflatusIcon(name);
  const prio = dmcPriority(name, "A");

  host.innerHTML = `
    <div class="dmc-lab">
      <section class="dmc-hero">
        <button type="button" class="dmc-char-btn" data-dmc-open="char" title="${escapeHtml(dmcT("pickCharacter"))}">
          <span class="dmc-char-portrait">${characterDb[name] ? `<img src="${escapeHtml(characterDb[name])}" alt="" />` : ""}</span>
          <span class="dmc-char-text">
            <span class="dmc-char-name${typeof isItalicNameCharacter === "function" && isItalicNameCharacter(name) ? " is-italic-name" : ""}">${escapeHtml(displayCharName(name))}</span>
            <span class="dmc-char-meta">
              ${dmcStars(dmcRarity(name))}
              ${aff ? `<img class="dmc-aff-icon" src="${escapeHtml(aff)}" alt="" />` : ""}
            </span>
          </span>
          <span class="dmc-char-change">${escapeHtml(dmcT("change"))}</span>
        </button>
        <div class="dmc-hero-fields">
          <div class="dmc-field">
            <span class="dmc-label">${escapeHtml(dmcT("skillType"))}</span>
            <select class="dmc-select" data-dmc-skill-select aria-label="${escapeHtml(dmcT("skillType"))}">
              ${["incant", "ult", "none"].map((s) => `<option value="${s}"${lab.skill === s ? " selected" : ""}>${escapeHtml(dmcT("skill." + s))}</option>`).join("")}
            </select>
          </div>
          <label class="dmc-field dmc-field-sm">
            <span class="dmc-label">${escapeHtml(dmcT("multiplier"))}</span>
            <span class="dmc-input-suffix"><input type="number" min="1" step="10" value="${escapeHtml(String(lab.mult))}" data-dmc-lab="mult" inputmode="decimal" /><em>%</em></span>
          </label>
          ${sheet ? `<button type="button" class="btn btn-secondary btn-sm dmc-sheet-btn" data-dmc-sheet-preset title="${escapeHtml(dmcT("sheetPresetHint"))}">${escapeHtml(dmcT("sheetPreset"))}</button>` : ""}
        </div>
        <div class="dmc-verdict ${dmcDeltaClass(diff)}" data-dmc-live="verdict">${dmcVerdictHtml(diff, resA, resB)}</div>
      </section>

      <div class="dmc-builds">
        ${dmcBuildCardHtml("A", name, shape, resA, resB)}
        ${dmcBuildCardHtml("B", name, shape, resB, resA)}
      </div>

      ${dmcResoPanelHtml(name, resA, resB)}

      <div class="dmc-lower">
        <section class="dmc-panel dmc-priority" data-dmc-live="priority">${dmcPriorityHtml(prio, resA)}</section>
        <section class="dmc-panel dmc-shared">
          ${dmcSharedHtml()}
        </section>
      </div>
    </div>`;

  dmcBindLab(host, name);
}

function dmcShapeLabel(shape) {
  return dmcT("shape." + String(shape || "").split(" ")[0].toLowerCase());
}

function dmcVerdictHtml(diff, a, b) {
  const label = Math.abs(diff) < 0.0005 ? dmcT("verdictEqual") : diff > 0 ? dmcT("verdictB") : dmcT("verdictA");
  return `
    <span class="dmc-verdict-label">${escapeHtml(dmcT("bVsA"))}</span>
    <strong class="dmc-verdict-val">${dmcSigned(diff, 2)}</strong>
    <span class="dmc-verdict-sub">${escapeHtml(label)}</span>`;
}

function dmcBuildCardHtml(key, name, shape, res, other) {
  const b = dmcState.lab.builds[key];
  const base = res.base;
  const chube = psychubeDb?.[b.psychube];
  const isSheetChube = b.psychube === "__sheet";
  const pats = dmcPatternList(shape);
  const usage = res.usage;
  const board = usage.board;
  const pieces = dmcStats?.resonance?.pieces || {};
  const resoLevels = [10, 11, 12, 13, 14, 15];
  return `
  <section class="dmc-panel dmc-build" data-build="${key}">
    <header class="dmc-build-head">
      <div class="dmc-build-title">
        <span class="dmc-build-badge">${key}</span>
        <span>${escapeHtml(dmcT(key === "A" ? "buildA" : "buildB"))}</span>
      </div>
      <div class="dmc-build-dmg" data-dmc-live="dmg-${key}">${dmcBuildDmgHtml(res, other, key)}</div>
      <div class="dmc-build-actions">
        <button type="button" class="dmc-icon-btn" data-dmc-copy="${key}" title="${escapeHtml(dmcT(key === "A" ? "copyAB" : "copyBA"))}">${key === "A" ? "A→B" : "B→A"}</button>
      </div>
    </header>

    <div class="dmc-block">
      <div class="dmc-block-title">${escapeHtml(dmcT("character"))}</div>
      <div class="dmc-row">
        <div class="dmc-field">
          <span class="dmc-label">${escapeHtml(dmcT("insight"))}</span>
          <select class="dmc-select" data-dmc-b="${key}.insight" aria-label="${escapeHtml(dmcT("insight"))}">
            ${[0, 1, 2, 3].filter((i) => i <= base.maxIns).map((i) => `<option value="${i}"${base.insight === i ? " selected" : ""}>I${i}</option>`).join("")}
          </select>
        </div>
        <label class="dmc-field dmc-field-sm">
          <span class="dmc-label">${escapeHtml(dmcT("level"))} <em>1–${base.maxLv}</em></span>
          <input type="number" min="1" max="${base.maxLv}" value="${base.level}" data-dmc-b="${key}.level" inputmode="numeric" />
        </label>
        <label class="dmc-field dmc-field-sm">
          <span class="dmc-label">${escapeHtml(dmcT("baseAtk"))}</span>
          <input type="number" min="0" placeholder="${base.atk}" value="${b.baseAtk ?? ""}" data-dmc-b="${key}.baseAtk" inputmode="numeric" title="${escapeHtml(dmcT("baseHint"))}" />
        </label>
        <label class="dmc-field dmc-field-sm">
          <span class="dmc-label">${escapeHtml(dmcT("technic"))}</span>
          <input type="number" min="0" placeholder="${base.technic}" value="${b.technic ?? ""}" data-dmc-b="${key}.technic" inputmode="numeric" title="${escapeHtml(dmcT("baseHint"))}" />
        </label>
      </div>
    </div>

    <div class="dmc-block">
      <div class="dmc-block-title">${escapeHtml(dmcT("psychube"))}</div>
      <button type="button" class="dmc-chube-btn" data-dmc-open="chube" data-build="${key}">
        <span class="dmc-chube-icon">${chube?.iconUrl ? `<img src="${escapeHtml(chube.iconUrl)}" alt="" />` : ""}</span>
        <span class="dmc-chube-text">
          <span class="dmc-chube-name">${escapeHtml(chube ? psychubeName(b.psychube) : isSheetChube ? dmcT("sheetChube") : dmcT("pickPsychube"))}</span>
          <span class="dmc-chube-stats">${dmcChubeChips(b)}</span>
        </span>
        <span class="dmc-char-change">${escapeHtml(dmcT("change"))}</span>
      </button>
    </div>

    <div class="dmc-block">
      <div class="dmc-block-title">${escapeHtml(dmcT("resonance"))}</div>
      ${dmcResoSummary(key, name, b)}
    </div>

    <details class="dmc-block dmc-extra"${Object.values(b.extra).some((v) => dmcNum(v)) ? " open" : ""}>
      <summary class="dmc-block-title">${escapeHtml(dmcT("inBattle"))}<span class="dmc-hint">${escapeHtml(dmcT("inBattleHint"))}</span></summary>
      <div class="dmc-grid-inputs">
        ${[
          ["atkPct", "statAtk", "%"],
          ["atkFlat", "statAtkFlat", ""],
          ["dmgBonus", "statDmg", "%"],
          ["critRate", "statCr", "%"],
          ["critDmg", "statCd", "%"],
          ["might", "statMight", "%"],
          ["pen", "statPen", "%"],
        ]
          .map(
            ([f, lbl, suf]) => `<label class="dmc-field"><span class="dmc-label">${escapeHtml(dmcT(lbl))}</span>
            <span class="dmc-input-suffix"><input type="number" step="1" value="${escapeHtml(String(b.extra[f] ?? 0))}" data-dmc-b="${key}.extra.${f}" inputmode="decimal" />${suf ? `<em>${suf}</em>` : ""}</span></label>`
          )
          .join("")}
      </div>
    </details>

    <div class="dmc-block dmc-statsheet" data-dmc-live="sheet-${key}">${dmcStatSheetHtml(res, other)}</div>
  </section>`;
}

function dmcBuildDmgHtml(res, other, key) {
  const d = other.hit.expected > 0 ? res.hit.expected / other.hit.expected - 1 : 0;
  return `<strong>${dmcInt(res.hit.expected)}</strong>
    <span class="dmc-build-dmg-sub">${escapeHtml(dmcT("expected"))}${key === "B" ? ` - <b class="${dmcDeltaClass(d)}">${dmcSigned(d, 2)}</b>` : ""}</span>`;
}

function dmcCellsHtml(usage) {
  return `${escapeHtml(dmcT("cells", { used: usage.used, cap: usage.cap }))}`;
}

function dmcPatternName(shape, p) {
  const zh = dmcStats?.patterns?.[shape]?.[p]?.nameZh;
  if (currentLang === "cn" && zh) return zh;
  return p;
}

function dmcStatLine(s) {
  if (!s) return "";
  const parts = [];
  if (dmcNum(s.atkPct)) parts.push(`${dmcT("short.atk")} +${dmcPct(s.atkPct)}`);
  if (dmcNum(s.dmgBonus)) parts.push(`${dmcT("short.dmg")} +${dmcPct(s.dmgBonus)}`);
  if (dmcNum(s.critRate)) parts.push(`${dmcT("short.cr")} +${dmcPct(s.critRate)}`);
  if (dmcNum(s.critDmg)) parts.push(`${dmcT("short.cd")} +${dmcPct(s.critDmg)}`);
  if (dmcNum(s.incantMight)) parts.push(`${dmcT("short.incant")} +${dmcPct(s.incantMight)}`);
  if (dmcNum(s.ultMight)) parts.push(`${dmcT("short.ult")} +${dmcPct(s.ultMight)}`);
  if (dmcNum(s.pen)) parts.push(`${dmcT("short.pen")} +${dmcPct(s.pen)}`);
  return parts.join(" - ");
}

function dmcChubeChips(build) {
  if (!psychubeDb?.[build.psychube] && build.psychube !== "__sheet") return "";
  const s = dmcBuildChube(build);
  const chips = [`${dmcT("short.atk")} ${s.atk}`];
  const line = dmcStatLine(s);
  if (line) chips.push(...line.split(" - "));
  return chips.map((c) => `<span>${escapeHtml(c)}</span>`).join("");
}

function dmcPieceSvg(cells) {
  const rows = cells.length;
  const cols = Math.max(...cells.map((r) => r.length));
  const u = 7;
  const rects = [];
  cells.forEach((r, y) => r.forEach((v, x) => v && rects.push(`<rect x="${x * u + 0.5}" y="${y * u + 0.5}" width="${u - 1}" height="${u - 1}" rx="1"/>`)));
  return `<svg class="dmc-piece-svg" viewBox="0 0 ${cols * u} ${rows * u}" width="${cols * u * 2}" height="${rows * u * 2}" aria-hidden="true">${rects.join("")}</svg>`;
}

function dmcStatSheetHtml(res, other) {
  const rows = [
    ["statAtk", res.atk, other.atk, (v) => dmcInt(v), true],
    ["statCr", res.cr, other.cr, (v) => dmcPct(v), false],
    ["statCd", res.cd, other.cd, (v) => dmcPct(v), false],
    ["statDmg", res.dmg, other.dmg, (v) => dmcPct(v), false],
    ["statMight", res.might, other.might, (v) => dmcPct(v), false],
    ["statPen", res.pen, other.pen, (v) => dmcPct(v), false],
  ];
  const h = res.hit;
  return `
    <table class="dmc-stat-table">
      <tbody>
        ${rows
          .map(([k, v, o, fmt, rel]) => {
            const d = rel ? (o ? v / o - 1 : 0) : v - o;
            const dTxt = Math.abs(d) < 0.0005 ? "" : rel ? dmcSigned(d) : `${d > 0 ? "+" : ""}${(d * 100).toFixed(1)}`;
            return `<tr><th>${escapeHtml(dmcT(k))}</th><td>${fmt(v)}</td><td class="dmc-delta ${dmcDeltaClass(d)}">${dTxt}</td></tr>`;
          })
          .join("")}
      </tbody>
    </table>
    ${h.excessCr > 0 ? `<div class="dmc-warn">${escapeHtml(dmcT("critOver", { pct: (h.excessCr * 100).toFixed(1) }))}</div>` : ""}
    <div class="dmc-hitline">
      <span>${escapeHtml(dmcT("nonCrit"))} <b>${dmcInt(h.nonCrit)}</b></span>
      <span>${escapeHtml(dmcT("critHit"))} <b>${dmcInt(h.critHit)}</b></span>
    </div>
    <div class="dmc-chain" title="${escapeHtml(dmcT("chainHint"))}">
      <span>${escapeHtml(dmcT("chain.atkDef"))} <b>${dmcInt(h.atkDef)}</b></span>
      <span>× ${escapeHtml(dmcT("chain.dmg"))} <b>${h.dmgMult.toFixed(3)}</b></span>
      <span>× ${escapeHtml(dmcT("chain.crit"))} <b>${h.crit.toFixed(3)}</b></span>
      <span>× ${escapeHtml(dmcT("chain.might"))} <b>${h.mightMult.toFixed(3)}</b></span>
    </div>`;
}

function dmcPriorityHtml(prio, resA) {
  if (!prio.stats.length) return `<div class="dmc-empty">${escapeHtml(dmcT("noPriority"))}</div>`;
  const maxStat = Math.max(...prio.stats.map((r) => r.gain), 1e-9);
  const maxPiece = Math.max(...prio.pieces.map((r) => r.perCell), 1e-9);
  return `
    <header class="dmc-panel-head"><h3>${escapeHtml(dmcT("priorityTitle"))}</h3><span class="dmc-hint">${escapeHtml(dmcT("priorityHint"))}</span></header>
    <div class="dmc-prio-cols">
      <div>
        <div class="dmc-sub">${escapeHtml(dmcT("perTen"))}</div>
        ${prio.stats
          .map(
            (r, i) => `<div class="dmc-bar-row${i === 0 ? " is-top" : ""}">
            <span class="dmc-bar-label">${escapeHtml(r.label)}</span>
            <span class="dmc-bar"><span style="width:${Math.max(2, (r.gain / maxStat) * 100).toFixed(1)}%"></span></span>
            <span class="dmc-bar-val">${dmcSigned(r.gain, 2)}</span>
          </div>`
          )
          .join("")}
      </div>
      <div>
        <div class="dmc-sub">${escapeHtml(dmcT("perPiece"))}</div>
        ${prio.pieces
          .map(
            (r, i) => `<div class="dmc-bar-row${i === 0 ? " is-top" : ""}" title="${escapeHtml(dmcStatLine(r.stats))}">
            <span class="dmc-bar-label">${escapeHtml(dmcT("piece." + r.key))} <em>${r.size}</em></span>
            <span class="dmc-bar"><span style="width:${Math.max(2, (r.perCell / maxPiece) * 100).toFixed(1)}%"></span></span>
            <span class="dmc-bar-val">${dmcSigned(r.gain, 2)}</span>
          </div>`
          )
          .join("")}
      </div>
    </div>
    ${resA.hit.excessCr > 0 ? `<div class="dmc-warn">${escapeHtml(dmcT("critOverTip"))}</div>` : ""}`;
}

function dmcSharedHtml() {
  const lab = dmcState.lab;
  const boss = lab.boss;
  const buffs = lab.buffs;
  return `
    <header class="dmc-panel-head"><h3>${escapeHtml(dmcT("enemy"))}</h3></header>
    <div class="dmc-field">
      <select class="dmc-select" data-dmc-boss-preset-select aria-label="${escapeHtml(dmcT("enemy"))}">
        ${["sheet", "afterglow", "none", "custom"].map((p) => `<option value="${p}"${boss.preset === p ? " selected" : ""}>${escapeHtml(dmcT("boss." + p))}</option>`).join("")}
      </select>
    </div>
    <div class="dmc-grid-inputs">
      ${[
        ["def", "bossDef", ""],
        ["dmgRed", "bossRed", "%"],
        ["critDef", "bossCritDef", "%"],
      ]
        .map(
          ([f, lbl, suf]) => `<label class="dmc-field"><span class="dmc-label">${escapeHtml(dmcT(lbl))}</span>
          <span class="dmc-input-suffix"><input type="number" value="${escapeHtml(String(boss[f]))}" data-dmc-boss="${f}" inputmode="decimal" />${suf ? `<em>${suf}</em>` : ""}</span></label>`
        )
        .join("")}
      <div class="dmc-field dmc-field-wide">
        <span class="dmc-label">${escapeHtml(dmcT("afflatus"))}</span>
        <select class="dmc-select" data-dmc-aff-select aria-label="${escapeHtml(dmcT("afflatus"))}">
          ${[
            [1, "affNeutral"],
            [1.3, "affStrong"],
          ]
            .map(([v, l]) => `<option value="${v}"${dmcNum(boss.afflatus) === v ? " selected" : ""}>${v}× — ${escapeHtml(dmcT(l))}</option>`)
            .join("")}
        </select>
      </div>
    </div>
    <header class="dmc-panel-head"><h3>${escapeHtml(dmcT("teamBuffs"))}</h3><span class="dmc-hint">${escapeHtml(dmcT("teamBuffsHint"))}</span></header>
    <div class="dmc-grid-inputs">
      ${[
        ["atkPct", "statAtk"],
        ["dmgBonus", "statDmg"],
        ["critRate", "statCr"],
        ["critDmg", "statCd"],
        ["might", "statMight"],
        ["defShred", "statDefDown"],
        ["pen", "statPen"],
      ]
        .map(
          ([f, lbl]) => `<label class="dmc-field"><span class="dmc-label">${escapeHtml(dmcT(lbl))}</span>
          <span class="dmc-input-suffix"><input type="number" value="${escapeHtml(String(buffs[f]))}" data-dmc-buff="${f}" inputmode="decimal" /><em>%</em></span></label>`
        )
        .join("")}
    </div>`;
}

/** Updates the numbers in place so typing never loses focus. */
function dmcRefreshLab(host, name) {
  const lab = dmcState.lab;
  const resA = dmcEvalBuild(name, lab.builds.A, lab);
  const resB = dmcEvalBuild(name, lab.builds.B, lab);
  const diff = resA.hit.expected > 0 ? resB.hit.expected / resA.hit.expected - 1 : 0;
  const set = (sel, html) => {
    const el = host.querySelector(`[data-dmc-live="${sel}"]`);
    if (el) el.innerHTML = html;
    return el;
  };
  const v = set("verdict", dmcVerdictHtml(diff, resA, resB));
  if (v) v.className = `dmc-verdict ${dmcDeltaClass(diff)}`;
  set("dmg-A", dmcBuildDmgHtml(resA, resB, "A"));
  set("dmg-B", dmcBuildDmgHtml(resB, resA, "B"));
  set("sheet-A", dmcStatSheetHtml(resA, resB));
  set("sheet-B", dmcStatSheetHtml(resB, resA));
  set("priority", dmcPriorityHtml(dmcPriority(name, "A"), resA));
  dmcSave();
}

function dmcBindLab(host, name) {
  const lab = dmcState.lab;
  const rerender = () => {
    dmcSave();
    renderDmgCalcBoard();
  };
  host.querySelectorAll("[data-dmc-open]").forEach((el) =>
    el.addEventListener("click", () => {
      dmcPicker = { kind: el.dataset.dmcOpen, build: el.dataset.build || "A", query: "", rarity: new Set(), filter: "all" };
      dmcRenderPicker(true);
    })
  );
  host.querySelectorAll("[data-dmc-skill-select]").forEach((el) => {
    if (typeof window.enhanceDiscordSelect === "function") window.enhanceDiscordSelect(el);
    el.addEventListener("change", () => {
      lab.skill = el.value;
      rerender();
    });
  });
  host.querySelectorAll("[data-dmc-lab]").forEach((el) =>
    el.addEventListener("input", () => {
      lab[el.dataset.dmcLab] = dmcNum(el.value, 100);
      dmcRefreshLab(host, name);
    })
  );
  host.querySelectorAll("[data-dmc-sheet-preset]").forEach((el) =>
    el.addEventListener("click", () => {
      const sheet = dmcSheetMember(name);
      if (!sheet) return;
      dmcApplySheetPreset(lab.builds.A, sheet.member);
      const b0 = sheet.team.portraits["0"]?.boss || Object.values(sheet.team.portraits)[0]?.boss;
      if (b0) lab.boss = { ...lab.boss, preset: "custom", def: b0.def, dmgRed: Math.round(b0.dmgRed * 100), critDef: Math.round(b0.critDef * 100) };
      lab.buffs = { atkPct: 0, dmgBonus: 0, critRate: 0, critDmg: 0, might: 0, defShred: 0, pen: 0 };
      rerender();
    })
  );
  host.querySelectorAll("[data-dmc-b]").forEach((el) => {
    const [bk, field, sub] = el.dataset.dmcB.split(".");
    const b = lab.builds[bk];
    if (el.tagName === "SELECT") {
      if (typeof window.enhanceDiscordSelect === "function") window.enhanceDiscordSelect(el);
      el.addEventListener("change", () => {
        const prev = [b.insight, b.level];
        b[field] = dmcNum(el.value);
        if (field === "insight") {
          b.level = Math.min(dmcNum(b.level, 1), dmcBaseStats(name, b.insight, 999).maxLv);
          dmcRescaleOverrides(name, b, ...prev);
        }
        rerender();
      });
      return;
    }
    if (el.tagName === "BUTTON") {
      el.addEventListener("click", () => {
        const raw = el.dataset.val;
        const prev = [b.insight, b.level];
        if (field === "pattern") b.pattern = raw;
        else b[field] = dmcNum(raw);
        if (field === "reso") dmcTrimBoard(b, dmcShapeOf(name));
        if (field === "insight") {
          // Going up or down an Insight keeps the level inside the new band.
          b.level = Math.min(dmcNum(b.level, 1), dmcBaseStats(name, b.insight, 999).maxLv);
          dmcRescaleOverrides(name, b, ...prev);
        }
        rerender();
      });
      return;
    }
    el.addEventListener("input", () => {
      if (field === "extra") b.extra[sub] = dmcNum(el.value);
      else if (field === "baseAtk" || field === "technic") {
        b[field] = el.value === "" ? null : dmcNum(el.value);
        b.ovAnchor = null; // a typed value is the new reference for later level changes
      }
      else if (field === "level") {
        const prev = [b.insight, b.level];
        b.level = dmcNum(el.value, 1);
        if (el.value !== "") dmcRescaleOverrides(name, b, ...prev);
      }
      dmcRefreshLab(host, name);
    });
    if (field === "level") el.addEventListener("change", rerender);
  });
  dmcBindBoard(host, name, rerender);
  host.querySelectorAll("[data-dmc-copy]").forEach((el) =>
    el.addEventListener("click", () => {
      const from = el.dataset.dmcCopy;
      const to = from === "A" ? "B" : "A";
      lab.builds[to] = dmcMergeBuild(JSON.parse(JSON.stringify(lab.builds[from])));
      rerender();
    })
  );
  host.querySelectorAll("[data-dmc-boss-preset-select]").forEach((el) => {
    if (typeof window.enhanceDiscordSelect === "function") window.enhanceDiscordSelect(el);
    el.addEventListener("change", () => {
      const p = el.value;
      lab.boss.preset = p;
      if (DMC_BOSS_PRESETS[p]) Object.assign(lab.boss, DMC_BOSS_PRESETS[p]);
      rerender();
    });
  });
  host.querySelectorAll("[data-dmc-boss]").forEach((el) =>
    el.addEventListener("input", () => {
      lab.boss[el.dataset.dmcBoss] = dmcNum(el.value);
      lab.boss.preset = "custom";
      host.querySelectorAll("[data-dmc-boss-preset-select]").forEach((sel) => {
        sel.value = "custom";
        if (typeof sel._discordSync === "function") sel._discordSync();
      });
      dmcRefreshLab(host, name);
    })
  );
  host.querySelectorAll("[data-dmc-aff-select]").forEach((el) => {
    if (typeof window.enhanceDiscordSelect === "function") window.enhanceDiscordSelect(el);
    el.addEventListener("change", () => {
      lab.boss.afflatus = dmcNum(el.value, 1);
      rerender();
    });
  });
  host.querySelectorAll("[data-dmc-buff]").forEach((el) =>
    el.addEventListener("input", () => {
      lab.buffs[el.dataset.dmcBuff] = dmcNum(el.value);
      dmcRefreshLab(host, name);
    })
  );
}

/* ---------------- pickers ---------------- */

function dmcRenderPicker(focus) {
  let layer = document.getElementById("dmc-picker");
  if (!dmcPicker) {
    if (layer) layer.remove();
    return;
  }
  const isChar = dmcPicker.kind === "char";
  if (!layer) {
    layer = document.createElement("div");
    layer.id = "dmc-picker";
    layer.className = "modal-backdrop team-nested-backdrop";
    layer.style.display = "flex";
    document.body.appendChild(layer);
  }
  // Same frame, toolbar and tiles as Teams' Select Character / Select Psychube.
  const rarities = isChar ? [6, 5, 4, 3, 2] : [6, 5];
  layer.innerHTML = `
    <div class="modal-card archetype-modal-card modal-card-large" role="dialog" aria-modal="true">
      <div class="archetype-modal-header">
        <h2 class="archetype-modal-title"><span>${escapeHtml(t(isChar ? "team.selectCharacter" : "team.selectPsychube"))}</span></h2>
        <button class="modal-close" data-dmc-close aria-label="${escapeHtml(t("action.close"))}"><img src="images/random_icon/cross.png" alt="Close" class="modal-close-img" /></button>
      </div>
      <div class="roster-toolbar">
        <div class="roster-toolbar-left">
          <input type="text" id="dmc-picker-search" class="search-input" placeholder="${escapeHtml(t(isChar ? "toolbar.search" : "toolbar.searchChubes"))}" value="${escapeHtml(dmcPicker.query)}" autocomplete="off" />
          <div class="roster-toolbar-right">
            <div class="filter-btn-group">
              ${rarities.map((r) => `<button type="button" class="filter-btn${dmcPicker.rarity.has(r) ? " active" : ""}" data-dmc-rarity="${r}">✦${r}</button>`).join("")}
            </div>
          </div>
        </div>
      </div>
      <div class="roster-grid" id="dmc-picker-grid"></div>
    </div>`;
  dmcFillPicker();
  const search = layer.querySelector("#dmc-picker-search");
  search.addEventListener("input", () => {
    dmcPicker.query = search.value;
    dmcFillPicker();
  });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter") layer.querySelector("[data-dmc-pick]")?.click();
  });
  layer.querySelectorAll("[data-dmc-rarity]").forEach((el) =>
    el.addEventListener("click", () => {
      const r = Number(el.dataset.dmcRarity);
      if (dmcPicker.rarity.has(r)) dmcPicker.rarity.delete(r);
      else dmcPicker.rarity.add(r);
      el.classList.toggle("active", dmcPicker.rarity.has(r));
      dmcFillPicker();
    })
  );
  layer.querySelector("[data-dmc-close]").addEventListener("click", dmcClosePicker);
  layer.addEventListener("click", (e) => {
    if (e.target === layer) dmcClosePicker();
  });
  if (focus) setTimeout(() => search.focus(), 0);
}

function dmcClosePicker() {
  dmcPicker = null;
  dmcRenderPicker();
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && dmcPicker) dmcClosePicker();
});

function dmcFillPicker() {
  const grid = document.getElementById("dmc-picker-grid");
  if (!grid || !dmcPicker) return;
  const q = dmcPicker.query.trim().toLowerCase();
  const lab = dmcState.lab;
  let html = "";
  if (dmcPicker.kind === "char") {
    const names = Object.keys(dmcStats?.characters || {})
      .filter((n) => characterDb[n])
      .filter((n) => !(typeof isCharacterExcluded === "function" && isCharacterExcluded(n)))
      .filter((n) => !dmcPicker.rarity.size || dmcPicker.rarity.has(dmcRarity(n)))
      .filter((n) => !q || characterMatchesQuery(n, q))
      .sort(typeof compareUnownedCharacters === "function" ? compareUnownedCharacters : (a, b) => dmcRarity(b) - dmcRarity(a));
    html = names.map((n) => dmcCharTile(n)).join("");
    if (!names.length) html = `<div class="team-unused-empty">${escapeHtml(t("team.noCharacters"))}</div>`;
  } else {
    const rec = dmcRecommended(lab.character).chubes.filter((k) => psychubeDb[k]);
    const order = (typeof psychubeOrder !== "undefined" && psychubeOrder.length ? psychubeOrder : Object.keys(psychubeDb || {}))
      .filter((k) => psychubeDb[k] && !(typeof isSpecialPsychube === "function" && isSpecialPsychube(k)));
    const keys = [...new Set([...rec, ...order])]
      .filter((k) => !dmcPicker.rarity.size || dmcPicker.rarity.has(psychubeDb[k]?.rarity))
      .filter((k) => !q || psychubeMatchesQuery(k, q));
    html = keys.map((k) => dmcChubeTile(k)).join("");
    if (!keys.length) html = `<div class="team-unused-empty">${escapeHtml(t("team.noPsychubes"))}</div>`;
  }
  grid.innerHTML = html;
  grid.querySelectorAll("[data-dmc-pick]").forEach((el) => el.addEventListener("click", () => dmcPick(el.dataset.dmcPick)));
}

function dmcCharTile(n) {
  const active = n === dmcState.lab.character;
  const char = (typeof userRoster !== "undefined" && userRoster[n]) || {};
  const img = typeof getCardAvatarUrl === "function" ? getCardAvatarUrl(n, char, characterDb[n]) : characterDb[n];
  return `<div class="roster-char-item is-owned${active ? " is-selected" : ""}" data-dmc-pick="${escapeHtml(n)}">
    <div class="roster-avatar-box">
      <img src="${escapeHtml(img)}" alt="${escapeHtml(n)}" class="roster-avatar-img" loading="lazy" decoding="async" />
    </div>
    <span class="roster-char-name${typeof isItalicNameCharacter === "function" && isItalicNameCharacter(n) ? " is-italic-name" : ""}">${escapeHtml(displayCharName(n))}</span>
  </div>`;
}

function dmcChubeTile(k) {
  const c = psychubeDb[k];
  const s = dmcChubeStats(k);
  const active = dmcPicker && dmcState.lab.builds[dmcPicker.build]?.psychube === k;
  return `<div class="roster-char-item is-owned${active ? " is-selected" : ""}" data-dmc-pick="${escapeHtml(k)}" title="${escapeHtml(dmcStatLine(s))}">
    <div class="roster-avatar-box is-chube">
      <img src="${escapeHtml(c.iconUrl)}" alt="${escapeHtml(c.name || k)}" class="roster-avatar-img" loading="lazy" decoding="async" />
    </div>
    <span class="roster-char-name">${escapeHtml(psychubeName(k))}</span>
    <span class="chube-manage-meta">${escapeHtml(dmcT("short.atk"))} ${s.atk}</span>
  </div>`;
}

function dmcPick(value) {
  const lab = dmcState.lab;
  if (dmcPicker.kind === "char") {
    if (value !== lab.character) {
      lab.character = value;
      dmcApplyCharacterDefaults(value);
    }
    lab.recent = [value, ...lab.recent.filter((n) => n !== value)].slice(0, 10);
  } else {
    lab.builds[dmcPicker.build].psychube = value;
    lab.recentChubes = [value, ...lab.recentChubes.filter((k) => k !== value)].slice(0, 10);
  }
  dmcPicker = null;
  dmcSave();
  renderDmgCalcBoard();
}

/* ---------------- render: Team DPR ---------------- */

function dmcTeamTitle(team) {
  return team.title?.[currentLang] || team.title?.en || team.id;
}

function dmcZhToDisplay(text) {
  let out = String(text || "");
  // Long decimals from the sheets' helper cells: keep two places.
  if (/^-?\d+\.\d{3,}$/.test(out)) return String(+Number(out).toFixed(2));
  const map = { 小瑞: "Rhiannon", 鬃毛: "Shamane", 小瑞安侬: "Rhiannon", ...(dmcTeams?.nameZh || {}) };
  const names = Object.keys(map).sort((a, b) => b.length - a.length);
  for (const zh of names) {
    if (zh.length < 2) continue;
    if (out.includes(zh)) out = out.split(zh).join(currentLang === "cn" ? displayCharName(map[zh]) : ` ${displayCharName(map[zh])} `);
  }
  if (currentLang !== "cn") {
    for (const [zh, key] of DMC_TERM_KEYS) if (out.includes(zh)) out = out.split(zh).join(` ${dmcT("term." + key).trim()} `);
    out = out.replace(/(^|\s)大(?=\s|$)/g, `$1${dmcT("term.ult")}`);
    out = out.replace(/ {2,}/g, " ").replace(/ ([,，、:：)）])/g, "$1").trim();
  }
  return out;
}

// Frequent words in the sheets' action labels and rotation grids.
const DMC_TERM_KEYS = [
  ["不占行动技能1", "freeS1"],
  ["一技能", "s1"],
  ["二技能", "s2"],
  ["技能1", "s1"],
  ["技能2", "s2"],
  ["小仪式", "miniUlt"],
  ["大仪式", "fullUlt"],
  ["大招", "ult"],
  ["追击", "followUp"],
  ["反击", "counter"],
  ["2阶", "rank2"],
  ["阶", "rank"],
  ["次数", "times"],
  ["回合开始", "turnStart"],
  ["回合结束", "turnEnd"],
  ["回合", "turn"],
  ["行动", "action"],
  ["能量", "energy"],
  ["层", "stacks"],
  ["次", "x"],
  ["复制伤害", "copy"],
  ["燃烧", "burn"],
  ["光晕", "halo"],
  ["余辉", "afterglow"],
  ["实战记录", "record"],
  ["理论循环", "theory"],
  ["空移", "idleMove"],
  ["实战起手", "opener"],
  ["调律", "tuning"],
  ["复燃", "rekindle"],
  ["同调", "attune"],
  ["额外", "extra"],
  ["实际", "actual"],
  ["打完", "after"],
  ["合牌", "merge"],
];

function dmcRenderTeam(host) {
  const teams = dmcTeams?.teams || [];
  if (!teams.length) {
    host.innerHTML = `<div class="dmc-empty">${escapeHtml(dmcT("noTeams"))}</div>`;
    return;
  }
  const st = dmcState.team;
  const team = teams.find((x) => x.id === st.id) || teams[0];
  st.id = team.id;
  const boss = dmcTeamBoss(team);
  const pList = ["0", "1", "2", "3", "4", "5"];
  const curve = pList.map((p) => {
    const sp = dmcSheetPortrait(team, p);
    const ev = sp ? dmcTeamEval(team, sp, boss) : null;
    const fromCurve = team.curve.find((c) => c.p === p);
    const exists = !!team.portraits[p] || !!fromCurve;
    return { p, ev, exists: exists && !!ev, sheetP: sp };
  });
  if (!curve.find((c) => c.p === st.p && c.exists)) st.p = "0";
  const cur = curve.find((c) => c.p === st.p).ev;
  const p0 = curve[0].ev?.dpr || 1;
  const maxDpr = Math.max(...curve.filter((c) => c.exists).map((c) => c.ev.dpr), 1);
  const focusShare = cur.total > 0 ? (cur.perMember[team.focus] || 0) / cur.total : 0;
  const bossChanged = dmcBossChanged(team, boss);
  const sheetP = curve.find((c) => c.p === st.p).sheetP;

  host.innerHTML = `
    <div class="dmc-team">
      <aside class="dmc-team-rail">
        ${teams
          .map((tm) => {
            const b = dmcTeamBoss(tm);
            const e0 = dmcTeamEval(tm, dmcSheetPortrait(tm, "0"), b);
            return `<button type="button" class="dmc-team-card${tm.id === team.id ? " is-active" : ""}" data-dmc-team="${escapeHtml(tm.id)}">
              <span class="dmc-team-faces">${tm.members.map((m) => (characterDb[m.name] ? `<img src="${escapeHtml(characterDb[m.name])}" alt="" loading="lazy" />` : `<span class="dmc-face-blank"></span>`)).join("")}</span>
              <span class="dmc-team-card-text">
                <span class="dmc-team-card-name">${escapeHtml(dmcTeamTitle(tm))}</span>
                <span class="dmc-team-card-meta">${tm.patch ? `${escapeHtml(dmcT("patch", { v: tm.patch }))} - ` : ""}P0 ${dmcShort(e0?.dpr || 0)} DPR</span>
              </span>
            </button>`;
          })
          .join("")}
        <p class="dmc-rail-note">${escapeHtml(dmcT("teamSourceNote"))}</p>
      </aside>

      <section class="dmc-team-main">
        <header class="dmc-team-head">
          <div class="dmc-team-title">
            ${characterDb[team.focus] ? `<img class="dmc-team-focus" src="${escapeHtml(characterDb[team.focus])}" alt="" />` : ""}
            <div>
              <h2>${escapeHtml(dmcTeamTitle(team))}</h2>
              <span class="dmc-hint">${escapeHtml(dmcT("source"))}: ${escapeHtml(team.source)}${sheetP !== st.p ? ` - ${escapeHtml(dmcT("sameAsP", { p: sheetP }))}` : ""}</span>
            </div>
          </div>
          <div class="dmc-p-group" role="radiogroup" aria-label="${escapeHtml(dmcT("portrait"))}">
            <span class="dmc-label">${escapeHtml(displayCharName(team.focus))}</span>
            ${curve.map((c) => `<button type="button" class="dmc-seg-btn${c.p === st.p ? " is-active" : ""}" data-dmc-p="${c.p}"${c.exists ? "" : " disabled"}>P${c.p}</button>`).join("")}
          </div>
        </header>

        <div class="dmc-kpis">
          <div class="dmc-kpi is-primary"><span>${escapeHtml(dmcT("dprSingle"))}</span><strong>${dmcInt(cur.dpr)}</strong></div>
          <div class="dmc-kpi"><span>${escapeHtml(dmcT("totalTurns", { n: cur.turns }))}</span><strong>${dmcShort(cur.total)}</strong></div>
          <div class="dmc-kpi"><span>${escapeHtml(dmcT("vsP0"))}</span><strong class="${dmcDeltaClass(cur.dpr / p0 - 1)}">${st.p === "0" ? "—" : dmcSigned(cur.dpr / p0 - 1)}</strong></div>
          <div class="dmc-kpi"><span>${escapeHtml(dmcT("focusShare", { name: displayCharName(team.focus) }))}</span><strong>${dmcPct(focusShare)}</strong></div>
        </div>

        <div class="dmc-team-grid">
          <section class="dmc-panel">
            <header class="dmc-panel-head"><h3>${escapeHtml(dmcT("portraitCurve"))}</h3></header>
            <div class="dmc-curve">
              ${curve
                .map((c, i) => {
                  if (!c.exists) return `<div class="dmc-curve-row is-missing"><span class="dmc-curve-p">P${c.p}</span><span class="dmc-hint">${escapeHtml(dmcT("noSheet"))}</span></div>`;
                  const prev = i > 0 && curve[i - 1].exists ? curve[i - 1].ev.dpr : null;
                  return `<button type="button" class="dmc-curve-row${c.p === st.p ? " is-active" : ""}" data-dmc-p="${c.p}">
                    <span class="dmc-curve-p">P${c.p}</span>
                    <span class="dmc-bar"><span style="width:${((c.ev.dpr / maxDpr) * 100).toFixed(1)}%"></span></span>
                    <span class="dmc-curve-val">${dmcShort(c.ev.dpr)}</span>
                    <span class="dmc-curve-d ${dmcDeltaClass(c.ev.dpr / p0 - 1)}">${i === 0 ? "—" : dmcSigned(c.ev.dpr / p0 - 1)}</span>
                    <span class="dmc-curve-d dmc-curve-prev">${prev ? dmcSigned(c.ev.dpr / prev - 1) : "—"}</span>
                  </button>`;
                })
                .join("")}
              <div class="dmc-curve-legend"><span>${escapeHtml(dmcT("vsP0"))}</span><span>${escapeHtml(dmcT("vsPrev"))}</span></div>
            </div>
          </section>

          <section class="dmc-panel">
            <header class="dmc-panel-head"><h3>${escapeHtml(dmcT("share"))}</h3></header>
            <div class="dmc-share-bar">
              ${team.members
                .map((m, i) => {
                  const pct = cur.total > 0 ? (cur.perMember[m.name] || 0) / cur.total : 0;
                  return `<span class="dmc-seg-${i}" style="width:${(pct * 100).toFixed(2)}%" title="${escapeHtml(displayCharName(m.name))} ${dmcPct(pct)}"></span>`;
                })
                .join("")}
            </div>
            <div class="dmc-members">
              ${team.members
                .map((m, i) => {
                  const v = cur.perMember[m.name] || 0;
                  const pct = cur.total > 0 ? v / cur.total : 0;
                  return `<div class="dmc-member">
                    <span class="dmc-dot dmc-seg-${i}"></span>
                    ${characterDb[m.name] ? `<img src="${escapeHtml(characterDb[m.name])}" alt="" loading="lazy" />` : ""}
                    <span class="dmc-member-text"><b>${escapeHtml(displayCharName(m.name))}</b><span>${dmcPct(pct)} - ${dmcShort(v / cur.turns)}/${escapeHtml(dmcT("turnShort"))}</span></span>
                  </div>`;
                })
                .join("")}
            </div>
            <header class="dmc-panel-head dmc-boss-head">
              <h3>${escapeHtml(dmcT("enemy"))}</h3>
              ${bossChanged ? `<button type="button" class="dmc-link-btn" data-dmc-team-reset>${escapeHtml(dmcT("resetSheet"))}</button>` : `<span class="dmc-hint">${escapeHtml(dmcT("sheetBoss"))}</span>`}
            </header>
            <div class="dmc-grid-inputs dmc-grid-3">
              <label class="dmc-field"><span class="dmc-label">${escapeHtml(dmcT("bossDef"))}</span><input type="number" value="${Math.round(boss.def)}" data-dmc-tboss="def" inputmode="numeric" /></label>
              <label class="dmc-field"><span class="dmc-label">${escapeHtml(dmcT("bossRed"))}</span><span class="dmc-input-suffix"><input type="number" value="${+(boss.dmgRed * 100).toFixed(1)}" data-dmc-tboss="dmgRed" inputmode="decimal" /><em>%</em></span></label>
              <label class="dmc-field"><span class="dmc-label">${escapeHtml(dmcT("bossCritDef"))}</span><span class="dmc-input-suffix"><input type="number" value="${+(boss.critDef * 100).toFixed(1)}" data-dmc-tboss="critDef" inputmode="decimal" /><em>%</em></span></label>
            </div>
          </section>
        </div>

        <nav class="dmc-subnav" role="tablist">
          ${["breakdown", "rotation", "buffs", "builds"].map((v) => `<button type="button" class="dmc-subnav-btn${dmcTeamView === v ? " is-active" : ""}" data-dmc-view="${v}">${escapeHtml(dmcT("view." + v))}</button>`).join("")}
        </nav>
        <section class="dmc-panel dmc-team-detail">${dmcTeamDetailHtml(team, cur, sheetP)}</section>
      </section>
    </div>`;

  host.querySelectorAll("[data-dmc-team]").forEach((el) =>
    el.addEventListener("click", () => {
      st.id = el.dataset.dmcTeam;
      st.p = "0";
      dmcSave();
      renderDmgCalcBoard();
    })
  );
  host.querySelectorAll("[data-dmc-p]").forEach((el) =>
    el.addEventListener("click", () => {
      st.p = el.dataset.dmcP;
      dmcSave();
      renderDmgCalcBoard();
    })
  );
  host.querySelectorAll("[data-dmc-view]").forEach((el) =>
    el.addEventListener("click", () => {
      dmcTeamView = el.dataset.dmcView;
      renderDmgCalcBoard();
    })
  );
  host.querySelectorAll("[data-dmc-tboss]").forEach((el) =>
    el.addEventListener("change", () => {
      const f = el.dataset.dmcTboss;
      const b = { ...dmcTeamBoss(team) };
      b[f] = f === "def" ? dmcNum(el.value) : dmcNum(el.value) / 100;
      st.boss = { ...b, team: team.id };
      dmcSave();
      renderDmgCalcBoard();
    })
  );
  const reset = host.querySelector("[data-dmc-team-reset]");
  if (reset)
    reset.addEventListener("click", () => {
      st.boss = null;
      dmcSave();
      renderDmgCalcBoard();
    });
  host.querySelectorAll("[data-dmc-to-lab]").forEach((el) =>
    el.addEventListener("click", () => {
      const m = team.members.find((x) => x.name === el.dataset.dmcToLab);
      if (!m) return;
      const lab = dmcState.lab;
      lab.character = m.name;
      dmcApplyCharacterDefaults(m.name);
      dmcApplySheetPreset(lab.builds.A, m);
      lab.builds.B = dmcMergeBuild(JSON.parse(JSON.stringify(lab.builds.A)));
      const b0 = team.portraits["0"]?.boss || Object.values(team.portraits)[0]?.boss;
      if (b0) lab.boss = { ...lab.boss, preset: "custom", def: b0.def, dmgRed: Math.round(b0.dmgRed * 100), critDef: Math.round(b0.critDef * 100) };
      lab.buffs = { atkPct: 0, dmgBonus: 0, critRate: 0, critDmg: 0, might: 0, defShred: 0, pen: 0 };
      lab.recent = [m.name, ...lab.recent.filter((n) => n !== m.name)].slice(0, 10);
      dmcState.tab = "lab";
      dmcSave();
      renderDmgCalcBoard();
      document.getElementById("dmgcalc-wrapper")?.scrollIntoView({ block: "start" });
    })
  );
}

function dmcBossChanged(team, boss) {
  const s = (team.portraits["0"] || Object.values(team.portraits)[0])?.boss || {};
  return Math.abs(boss.def - s.def) > 1e-6 || Math.abs(boss.dmgRed - s.dmgRed) > 1e-6 || Math.abs(boss.critDef - s.critDef) > 1e-6;
}

function dmcTeamDetailHtml(team, cur, sheetP) {
  if (dmcTeamView === "rotation") {
    if (!team.rotations.length) return `<div class="dmc-empty">${escapeHtml(dmcT("noRotation"))}</div>`;
    const p = Number(dmcState.team.p);
    // Afterglow sheets have one rotation per portrait band: "0-1塑", "2-3塑", "4塑", "5塑".
    const pick =
      team.rotations.find((r) => {
        const m = r.sheet.match(/(\d)(?:-(\d))?塑/);
        if (!m) return false;
        const lo = Number(m[1]);
        const hi = m[2] ? Number(m[2]) : lo;
        return p >= lo && p <= hi;
      }) || team.rotations[0];
    return `
      <div class="dmc-note">${escapeHtml(dmcT("rotationNote"))} <span class="dmc-hint">${escapeHtml(pick.sheet)}</span></div>
      <div class="dmc-table-scroll"><table class="dmc-grid-table">
        ${pick.grid
          .filter((row) => row.some((c) => c))
          .map((row) => `<tr>${row.map((c) => `<td>${escapeHtml(dmcZhToDisplay(c))}</td>`).join("")}</tr>`)
          .join("")}
      </table></div>`;
  }
  if (dmcTeamView === "buffs") {
    if (!team.buffs.length) return `<div class="dmc-empty">${escapeHtml(dmcT("noBuffs"))}</div>`;
    return `
      <div class="dmc-note">${escapeHtml(dmcT("buffsNote"))}</div>
      ${team.buffs
        .map(
          (b) => `<div class="dmc-table-scroll"><table class="dmc-grid-table">
          ${b.grid
            .filter((row) => row.some((c) => c))
            .map((row) => `<tr>${row.map((c) => `<td>${escapeHtml(dmcZhToDisplay(c)).replace(/\n/g, "<br>")}</td>`).join("")}</tr>`)
            .join("")}
        </table></div>`
        )
        .join("")}`;
  }
  if (dmcTeamView === "builds") {
    return `<div class="dmc-member-builds">
      ${team.members
        .map((m) => {
          const s = m.inBattle || {};
          return `<div class="dmc-member-build">
            <header>
              ${characterDb[m.name] ? `<img src="${escapeHtml(characterDb[m.name])}" alt="" loading="lazy" />` : ""}
              <div><b>${escapeHtml(displayCharName(m.name))}</b><span class="dmc-hint">R${m.resonance} - ${escapeHtml(dmcPatternName(dmcShapeOf(m.name), m.pattern))}</span></div>
              <button type="button" class="btn btn-secondary btn-sm" data-dmc-to-lab="${escapeHtml(m.name)}">${escapeHtml(dmcT("openInLab"))}</button>
            </header>
            <table class="dmc-stat-table"><tbody>
              <tr><th>${escapeHtml(dmcT("statAtk"))}</th><td>${dmcInt(s.atk || 0)}</td></tr>
              <tr><th>${escapeHtml(dmcT("statCr"))}</th><td>${dmcPct(s.critRate || 0)}</td></tr>
              <tr><th>${escapeHtml(dmcT("statCd"))}</th><td>${dmcPct(s.critDmg || 0)}</td></tr>
              <tr><th>${escapeHtml(dmcT("statDmg"))}</th><td>${dmcPct(s.dmgBonus || 0)}</td></tr>
              <tr><th>${escapeHtml(dmcT("skill.incant"))}</th><td>${dmcPct(s.incantMight || 0)}</td></tr>
              <tr><th>${escapeHtml(dmcT("skill.ult"))}</th><td>${dmcPct(s.ultMight || 0)}</td></tr>
            </tbody></table>
            <div class="dmc-piece-chips">${Object.entries(m.pieces || {})
              .filter(([, n]) => n)
              .map(([k, n]) => `<span>${escapeHtml(dmcT("piece." + (k === "TI" ? "TI" : k)))} ×${n}</span>`)
              .join("")}</div>
          </div>`;
        })
        .join("")}
    </div>`;
  }
  // breakdown
  const byMember = new Map();
  for (const r of cur.rows) {
    const k = r.member || "_extra";
    if (!byMember.has(k)) byMember.set(k, []);
    byMember.get(k).push(r);
  }
  return `
    <div class="dmc-note">${escapeHtml(dmcT("breakdownNote"))}${sheetP !== dmcState.team.p ? ` ${escapeHtml(dmcT("sameAsP", { p: sheetP }))}` : ""}</div>
    <div class="dmc-table-scroll">
      <table class="dmc-table">
        <thead><tr>
          <th>${escapeHtml(dmcT("col.turn"))}</th>
          <th>${escapeHtml(dmcT("col.action"))}</th>
          <th class="num">${escapeHtml(dmcT("chain.atkDef"))}</th>
          <th class="num">${escapeHtml(dmcT("chain.dmg"))}</th>
          <th class="num">${escapeHtml(dmcT("col.crcd"))}</th>
          <th class="num">${escapeHtml(dmcT("col.dmg"))}</th>
          <th class="num">%</th>
        </tr></thead>
        ${[...byMember.entries()]
          .map(([who, rows]) => {
            const sum = rows.reduce((s, r) => s + r.dmgNow, 0);
            return `<tbody>
              <tr class="dmc-table-group"><th colspan="5">${who === "_extra" ? escapeHtml(dmcT("extraRows")) : escapeHtml(displayCharName(who))}</th><th class="num">${dmcShort(sum)}</th><th class="num">${dmcPct(cur.total ? sum / cur.total : 0)}</th></tr>
              ${rows
                .filter((r) => r.dmgNow > 0 || r.dmg > 0)
                .map((r) =>
                  r.derived
                    ? `<tr><td></td><td>${escapeHtml(dmcZhToDisplay(r.action))}${r.derived === "copy" ? ` (${dmcPct(r.ratio || 0, 0)})` : ""}</td><td colspan="3"></td><td class="num">${dmcShort(r.dmgNow)}</td><td class="num">${dmcPct(cur.total ? r.dmgNow / cur.total : 0)}</td></tr>`
                    : `<tr>
                  <td>${escapeHtml(r.turn || "")}</td>
                  <td>${escapeHtml(dmcZhToDisplay(r.action))}</td>
                  <td class="num">${dmcInt(r.atkDefNow)}</td>
                  <td class="num">${dmcPct(r.dmgNetNow)}</td>
                  <td class="num">${r.critMode === "none" ? "—" : `${dmcPct(Math.min(1, r.critRate), 0)} / ${dmcPct(r.cdNow, 0)}`}</td>
                  <td class="num">${dmcShort(r.dmgNow)}</td>
                  <td class="num">${dmcPct(cur.total ? r.dmgNow / cur.total : 0)}</td>
                </tr>`
                )
                .join("")}
            </tbody>`;
          })
          .join("")}
      </table>
    </div>`;
}

/* ---------------- render: Formula ---------------- */

const DMC_FORMULA_SECTIONS = ["dmg", "atk", "crit", "bonus", "might", "aff", "gen", "algo"];

// Semantic token coloring for Formula equations & term labels (EN / VI / CN).
const DMC_FORMULA_TOKENS = [
  // Multi-word terms first (longest match wins)
  ["dmc-tok-def", [
    "DMG Taken Reduction", "enemy Crit Resist", "enemy Crit DEF", "Crit Resist", "Crit DEF", "DEF down",
    "Giảm ST nhận của địch", "Giảm ST nhận", "Kháng bạo của địch", "Kháng bạo", "Phòng bạo của địch", "Phòng bạo", "Giảm DEF",
    "敌方暴伤防御", "暴伤防御", "敌方抗暴", "抗暴", "敌方减伤", "降防", "本源减伤", "Genesis reduction", "Giảm NT",
  ]],
  ["dmc-tok-heal", [
    "Healing done", "Healing taken", "Heal",
    "Hồi máu", "Tăng hồi", "Hệ số nhận hồi",
    "治疗加成", "受疗系数", "治疗",
  ]],
  ["dmc-tok-shield", [
    "Shield", "Khiên", "护盾",
  ]],
  ["dmc-tok-gen", [
    "Genesis DMG", "Genesis bonus",
    "ST Nguyên thủy", "Tăng NT",
    "本源伤害", "本源增伤",
  ]],
  ["dmc-tok-might", [
    "Incantation Might", "Ultimate Might", "Might",
    "Uy lực thuật pháp", "Uy lực tối thượng", "Uy lực",
    "术法威力", "仪式威力", "威力项", "威力",
  ]],
  ["dmc-tok-crit", [
    "Crit Rate", "Crit DMG", "Technic", "Crit",
    "Tỉ lệ bạo", "ST bạo", "Bạo kích", "Kỹ xảo",
    "暴击伤害", "暴击技巧", "暴击率", "暴击项", "暴伤",
  ]],
  ["dmc-tok-pen", [
    "Penetration", "Pen", "Xuyên", "穿透",
  ]],
  ["dmc-tok-bonus", [
    "DMG Bonus", "DMG bonus", "Bonus",
    "Tăng ST",
    "增伤项", "增伤",
  ]],
  ["dmc-tok-skill", [
    "Skill%", "Hệ số chiêu", "技能倍率",
  ]],
  ["dmc-tok-atk", [
    "Pre-battle ATK", "Pre-battle", "Psychube ATK", "Psychube%", "Pattern%", "Reso%", "flat ATK", "ATK%", "Attack", "ATK", "DMG", "Base",
    "ATK trước trận", "Trước trận", "ATK tâm tướng", "Tâm tướng%", "Cộng hưởng%", "Điều tần%", "ATK cộng thẳng", "Sát thương", "Công", "Gốc",
    "战前攻击", "心相攻击", "心相%", "共鸣%", "调频%", "固定攻击", "攻击项", "攻击%", "攻击", "伤害", "基础",
  ]],
  ["dmc-tok-def", [
    "DEF", "防御",
  ]],
  ["dmc-tok-aff-beast", ["Beast", "Thú", "兽"]],
  ["dmc-tok-aff-plant", ["Plant", "Mộc", "木"]],
  ["dmc-tok-aff-star", ["Star", "Tinh", "星"]],
  ["dmc-tok-aff-mineral", ["Mineral", "Khoáng", "岩"]],
  ["dmc-tok-aff-spirit", ["Spirit", "Linh", "灵"]],
  ["dmc-tok-aff-intellect", ["Intellect", "Trí", "智"]],
  ["dmc-tok-aff", [
    "Afflatus", "Khắc hệ", "克制项", "克制",
  ]],
  ["dmc-tok-final", [
    "Expected", "Final", "DPR",
    "Kỳ vọng", "Hệ số cuối",
    "最终项", "期望",
  ]],
];

const DMC_FORMULA_TOKEN_REGEX = (() => {
  const flat = [];
  for (const [cls, words] of DMC_FORMULA_TOKENS) {
    for (const w of words) flat.push({ cls, w });
  }
  flat.sort((a, b) => b.w.length - a.w.length);
  const map = new Map();
  const alts = [];
  for (const { cls, w } of flat) {
    const key = w.toLowerCase();
    if (map.has(key)) continue;
    map.set(key, cls);
    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const isAsciiStart = /^[A-Za-z0-9]/.test(w);
    const isAsciiEnd = /[A-Za-z0-9]$/.test(w);
    alts.push(`${isAsciiStart ? "(?<![A-Za-z0-9])" : ""}${esc}${isAsciiEnd ? "(?![A-Za-z0-9])" : ""}`);
  }
  return {
    map,
    re: new RegExp(`(${alts.join("|")})|([=×÷+−→↔]|\\bmax\\b|[⌊⌋])|(\\b\\d+(?:\\.\\d+)?%?)`, "g"),
  };
})();

function dmcHighlightFormula(raw) {
  const text = String(raw || "");
  let out = "";
  let last = 0;
  const { map, re } = DMC_FORMULA_TOKEN_REGEX;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out += escapeHtml(text.slice(last, m.index));
    if (m[1]) {
      const cls = map.get(m[1].toLowerCase()) || "dmc-tok-final";
      out += `<span class="${cls}">${escapeHtml(m[1])}</span>`;
    } else if (m[2]) {
      out += `<span class="dmc-tok-op">${escapeHtml(m[2])}</span>`;
    } else if (m[3]) {
      out += `<span class="dmc-tok-num">${escapeHtml(m[3])}</span>`;
    }
    last = re.lastIndex;
  }
  if (last < text.length) out += escapeHtml(text.slice(last));
  return out;
}

function dmcLinkFormulaRefs(raw) {
  const esc = escapeHtml(raw || "");
  return esc.replace(/(section\s+(\d+)|mục\s+(\d+)|第\s*(\d+)\s*节)/gi, (full, _m, n1, n2, n3) => {
    const idx = Number(n1 || n2 || n3) - 1;
    const secId = DMC_FORMULA_SECTIONS[idx];
    if (!secId) return full;
    const label = escapeHtml(dmcT(`f.${secId}.t`) || full);
    return `<a class="dmc-f-ref" href="#dmc-f-${secId}" data-dmc-f="${secId}">${label}</a>`;
  });
}

function dmcRenderFormula(host) {
  const lines = (k) => dmcT(k).split("\n").filter(Boolean);
  const sec = (id, n) => {
    const terms = lines(`f.${id}.terms`).map((l) => l.split("|"));
    const rules = lines(`f.${id}.rules`);
    return `
      <section class="dmc-panel dmc-f-sec" id="dmc-f-${id}">
        <header class="dmc-f-head"><span class="dmc-f-num">${String(n).padStart(2, "0")}</span><h3>${escapeHtml(dmcT(`f.${id}.t`))}</h3></header>
        <pre class="dmc-code dmc-f-eq">${dmcHighlightFormula(dmcT(`f.${id}.eq`))}</pre>
        ${terms.length ? `<dl class="dmc-f-terms">${terms.map(([a, b]) => `<dt>${dmcHighlightFormula(a)}</dt><dd>${dmcLinkFormulaRefs(b || "")}</dd>`).join("")}</dl>` : ""}
        ${rules.length ? `<ul class="dmc-list dmc-f-rules">${rules.map((r) => `<li>${dmcLinkFormulaRefs(r)}</li>`).join("")}</ul>` : ""}
      </section>`;
  };
  host.innerHTML = `
    <div class="dmc-formula">
      <nav class="dmc-f-toc" aria-label="${escapeHtml(dmcT("f.toc"))}">
        <div class="dmc-label">${escapeHtml(dmcT("f.toc"))}</div>
        ${DMC_FORMULA_SECTIONS.map((id, i) => `<a href="#dmc-f-${id}" data-dmc-f="${id}"><span>${String(i + 1).padStart(2, "0")}</span>${escapeHtml(dmcT(`f.${id}.t`))}</a>`).join("")}
      </nav>
      <div class="dmc-f-body">${DMC_FORMULA_SECTIONS.map((id, i) => sec(id, i + 1)).join("")}</div>
    </div>`;
  host.querySelectorAll("[data-dmc-f]").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const target = document.getElementById(`dmc-f-${a.dataset.dmcF}`);
      if (!target) return;
      // In the InfoBook the formula scrolls inside its pane, not the page.
      const pane = target.closest(".builds-detail");
      if (pane && pane.scrollHeight > pane.clientHeight) {
        const top = target.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop - 12;
        pane.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
      } else {
        const nav = document.querySelector(".global-navbar");
        const navH = nav ? nav.getBoundingClientRect().height : 0;
        const top = Math.max(0, target.getBoundingClientRect().top + window.scrollY - navH - 16);
        window.scrollTo({ top, behavior: "smooth" });
      }
      target.classList.remove("is-flash");
      void target.offsetWidth;
      target.classList.add("is-flash");
    })
  );
}
