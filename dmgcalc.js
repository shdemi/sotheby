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
    get("data/character_stats.json?v=20261207e", { characters: {}, patterns: {}, resonance: { pieces: {}, boards: {} } }),
    get("data/dmg_calc_teams.json?v=20261207e", { teams: [], nameZh: {} }),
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
  return {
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
  const piece = dmcStats?.resonance?.pieces?.[key];
  if (!piece) return { atkPct: 0, dmgBonus: 0, critRate: 0, critDmg: 0 };
  const board = dmcBoard(shape, reso);
  const lv = board?.pieces?.[key]?.level || Math.max(...Object.keys(piece.levels).map(Number));
  return piece.levels[lv] || piece.levels[String(lv)] || { atkPct: 0, dmgBonus: 0, critRate: 0, critDmg: 0 };
}

function dmcBoardUsage(shape, build) {
  const board = dmcBoard(shape, build.reso);
  const pieces = dmcStats?.resonance?.pieces || {};
  let used = 5; // the main piece
  for (const key of DMC_PIECE_ORDER) used += dmcNum(build.pieces[key]) * (pieces[key]?.size || 0);
  return { used, cap: board?.cells || 49, board };
}

/** Everything the formula needs for one build, before and after battle buffs. */
function dmcEvalBuild(name, build, lab, overrides) {
  const shape = dmcShapeOf(name);
  const base = dmcBaseStats(name, build.insight, build.level);
  const baseAtk = build.baseAtk != null && build.baseAtk !== "" ? dmcNum(build.baseAtk) : base.atk;
  const technic = build.technic != null && build.technic !== "" ? dmcNum(build.technic) : base.technic;
  const chube = dmcBuildChube(build);
  const pat = dmcPatternStats(shape, build.pattern, build.reso);
  const pieceSum = { atkPct: 0, dmgBonus: 0, critRate: 0, critDmg: 0 };
  for (const key of DMC_PIECE_ORDER) {
    const n = dmcNum(build.pieces[key]);
    if (!n) continue;
    const s = dmcPieceStats(key, shape, build.reso);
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
    skill === "ult" ? chube.ultMight + dmcNum(pat.ultMight) : skill === "incant" ? chube.incantMight + dmcNum(pat.incantMight) : 0;
  const cr = preCr + dmcNum(ex.critRate) / 100 + dmcNum(buffs.critRate) / 100;
  const cd = preCd + dmcNum(ex.critDmg) / 100 + dmcNum(buffs.critDmg) / 100;
  const dmg = preDmg + dmcNum(ex.dmgBonus) / 100 + dmcNum(buffs.dmgBonus) / 100;
  const might = preMight + dmcNum(ex.might) / 100 + dmcNum(buffs.might) / 100;
  const pen = dmcNum(pat.pen) + dmcNum(ex.pen) / 100 + dmcNum(buffs.pen) / 100;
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
    afflatus: dmcNum(lab.boss.afflatus, 1),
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
  const atkDef = Math.max(0, p.atk - p.def * (1 - p.defShred) * (1 - p.pen));
  const dmgMult = Math.max(0, 1 + p.dmg - p.dmgRed);
  const cdNet = Math.max(1, p.cd - p.critDef);
  const crit = dmcCritTerm(p.cr, cdNet);
  const mightMult = 1 + p.might;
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
  if (dmcState.tab === "team") dmcRenderTeam(host);
  else if (dmcState.tab === "formula") dmcRenderFormula(host);
  else dmcRenderLab(host);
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

/** Fills a build from a CN sheet member (their exact numbers). */
function dmcApplySheetPreset(b, m) {
  b.insight = 3;
  b.level = 60;
  b.baseAtk = m.baseAtk;
  b.technic = m.technic;
  b.reso = m.resonance || 15;
  b.pattern = m.pattern;
  const p = m.pieces || {};
  const ti = dmcNum(p.TI);
  b.pieces = {
    L: dmcNum(p.L), J: dmcNum(p.J), S: dmcNum(p.S), O: dmcNum(p.O),
    T: Math.min(2, ti), I: Math.max(0, ti - Math.min(2, ti)),
    tri: dmcNum(p.tri), duo: dmcNum(p.duo), dmg1: dmcNum(p.dmg1), Z: dmcNum(p.Z), red1: dmcNum(p.red1),
  };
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
  const resA = dmcEvalBuild(name, lab.builds.A, lab);
  const resB = dmcEvalBuild(name, lab.builds.B, lab);
  const diff = resA.hit.expected > 0 ? resB.hit.expected / resA.hit.expected - 1 : 0;
  const profile = dmcProfile(name);
  const sheet = dmcSheetMember(name);
  const aff = dmcAfflatusIcon(name);
  const dmgType = profile?.dmgType || "";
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
              ${dmgType ? `<span class="dmc-tag">${escapeHtml(dmcT(dmgType === "Mental" ? "mental" : "reality"))}</span>` : ""}
              <span class="dmc-tag">${escapeHtml(dmcShapeLabel(shape))}</span>
            </span>
          </span>
          <span class="dmc-char-change">${escapeHtml(dmcT("change"))}</span>
        </button>
        <div class="dmc-hero-fields">
          <div class="dmc-field">
            <span class="dmc-label">${escapeHtml(dmcT("skillType"))}</span>
            <div class="dmc-seg" role="radiogroup">
              ${["incant", "ult", "none"].map((s) => `<button type="button" class="dmc-seg-btn${lab.skill === s ? " is-active" : ""}" data-dmc-skill="${s}">${escapeHtml(dmcT("skill." + s))}</button>`).join("")}
            </div>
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
          <div class="dmc-seg dmc-seg-sm">
            ${[0, 1, 2, 3].filter((i) => i <= base.maxIns).map((i) => `<button type="button" class="dmc-seg-btn${base.insight === i ? " is-active" : ""}" data-dmc-b="${key}.insight" data-val="${i}">I${i}</button>`).join("")}
          </div>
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
      <div class="dmc-block-title">
        ${escapeHtml(dmcT("resonance"))}
        <span class="dmc-cells ${usage.used > usage.cap ? "is-over" : ""}" data-dmc-live="cells-${key}">${dmcCellsHtml(usage)}</span>
      </div>
      <div class="dmc-seg dmc-seg-sm dmc-reso-seg">
        ${resoLevels.map((r) => `<button type="button" class="dmc-seg-btn${dmcNum(b.reso) === r ? " is-active" : ""}" data-dmc-b="${key}.reso" data-val="${r}">R${r}</button>`).join("")}
      </div>
      <div class="dmc-patterns">
        ${pats
          .map((p) => {
            const ps = dmcPatternStats(shape, p, b.reso);
            const icon = typeof getPatternIconPathForShape === "function" ? getPatternIconPathForShape(shape, p) : "";
            const color = typeof getPatternColor === "function" ? getPatternColor(p) : "";
            return `<button type="button" class="dmc-pattern${b.pattern === p ? " is-active" : ""}" data-dmc-b="${key}.pattern" data-val="${escapeHtml(p)}" style="--pat:${escapeHtml(color)}" title="${escapeHtml(dmcStatLine(ps))}">
              ${icon ? `<img src="${escapeHtml(icon)}" alt="" loading="lazy" />` : ""}
              <span>${escapeHtml(dmcPatternName(shape, p))}</span>
            </button>`;
          })
          .join("")}
      </div>
      <div class="dmc-pattern-stats" data-dmc-live="patstats-${key}">${escapeHtml(dmcStatLine(res.pat))}</div>
      <div class="dmc-pieces">
        ${DMC_PIECE_ORDER.filter((k) => pieces[k])
          .map((k) => {
            const n = dmcNum(b.pieces[k]);
            const have = board?.pieces?.[k]?.count ?? 0;
            const s = dmcPieceStats(k, shape, b.reso);
            return `<div class="dmc-piece${n > have ? " is-over" : ""}${n ? " is-used" : ""}" title="${escapeHtml(dmcStatLine(s) || dmcT("noOffense"))}">
              ${dmcPieceSvg(pieces[k].cells)}
              <div class="dmc-piece-info">
                <span class="dmc-piece-name">${escapeHtml(dmcT("piece." + k))}</span>
                <span class="dmc-piece-stat">${escapeHtml(dmcStatLine(s) || "—")}</span>
              </div>
              <div class="dmc-stepper">
                <button type="button" data-dmc-step="${key}.${k}" data-delta="-1" aria-label="-1">−</button>
                <span class="dmc-step-val">${n}<em>/${have}</em></span>
                <button type="button" data-dmc-step="${key}.${k}" data-delta="1" aria-label="+1">+</button>
              </div>
            </div>`;
          })
          .join("")}
      </div>
      <div class="dmc-board-tools">
        <button type="button" class="dmc-link-btn" data-dmc-autofill="${key}">${escapeHtml(dmcT("autofill"))}</button>
        <button type="button" class="dmc-link-btn" data-dmc-clear="${key}">${escapeHtml(dmcT("clearBoard"))}</button>
      </div>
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
    <span class="dmc-build-dmg-sub">${escapeHtml(dmcT("expected"))}${key === "B" ? ` · <b class="${dmcDeltaClass(d)}">${dmcSigned(d, 2)}</b>` : ""}</span>`;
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
  return parts.join(" · ");
}

function dmcChubeChips(build) {
  if (!psychubeDb?.[build.psychube] && build.psychube !== "__sheet") return "";
  const s = dmcBuildChube(build);
  const chips = [`${dmcT("short.atk")} ${s.atk}`];
  const line = dmcStatLine(s);
  if (line) chips.push(...line.split(" · "));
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
    <div class="dmc-seg dmc-seg-sm">
      ${["sheet", "afterglow", "none", "custom"].map((p) => `<button type="button" class="dmc-seg-btn${boss.preset === p ? " is-active" : ""}" data-dmc-boss-preset="${p}">${escapeHtml(dmcT("boss." + p))}</button>`).join("")}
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
        <div class="dmc-seg dmc-seg-sm">
          ${[
            [0.8, "affWeak"],
            [1, "affNeutral"],
            [1.3, "affStrong"],
          ]
            .map(([v, l]) => `<button type="button" class="dmc-seg-btn${dmcNum(boss.afflatus) === v ? " is-active" : ""}" data-dmc-aff="${v}" title="${escapeHtml(dmcT(l))}">${v}×</button>`)
            .join("")}
        </div>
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
  host.querySelectorAll("[data-dmc-skill]").forEach((el) =>
    el.addEventListener("click", () => {
      lab.skill = el.dataset.dmcSkill;
      rerender();
    })
  );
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
    if (el.tagName === "BUTTON") {
      el.addEventListener("click", () => {
        const raw = el.dataset.val;
        if (field === "pattern") b.pattern = raw;
        else b[field] = dmcNum(raw);
        if (field === "reso") {
          const shape = dmcShapeOf(name);
          const usage = dmcBoardUsage(shape, b);
          if (usage.used > usage.cap) b.pieces = dmcDefaultPieces(shape, b.reso);
        }
        rerender();
      });
      return;
    }
    el.addEventListener("input", () => {
      if (field === "extra") b.extra[sub] = dmcNum(el.value);
      else if (field === "baseAtk" || field === "technic") b[field] = el.value === "" ? null : dmcNum(el.value);
      else if (field === "level") b.level = dmcNum(el.value, 1);
      dmcRefreshLab(host, name);
    });
    if (field === "level") el.addEventListener("change", rerender);
  });
  host.querySelectorAll("[data-dmc-step]").forEach((el) =>
    el.addEventListener("click", () => {
      const [bk, piece] = el.dataset.dmcStep.split(".");
      const b = lab.builds[bk];
      b.pieces[piece] = Math.max(0, dmcNum(b.pieces[piece]) + dmcNum(el.dataset.delta));
      rerender();
    })
  );
  host.querySelectorAll("[data-dmc-autofill]").forEach((el) =>
    el.addEventListener("click", () => {
      const b = lab.builds[el.dataset.dmcAutofill];
      b.pieces = dmcDefaultPieces(dmcShapeOf(name), b.reso);
      rerender();
    })
  );
  host.querySelectorAll("[data-dmc-clear]").forEach((el) =>
    el.addEventListener("click", () => {
      const b = lab.builds[el.dataset.dmcClear];
      Object.keys(b.pieces).forEach((k) => (b.pieces[k] = 0));
      rerender();
    })
  );
  host.querySelectorAll("[data-dmc-copy]").forEach((el) =>
    el.addEventListener("click", () => {
      const from = el.dataset.dmcCopy;
      const to = from === "A" ? "B" : "A";
      lab.builds[to] = dmcMergeBuild(JSON.parse(JSON.stringify(lab.builds[from])));
      rerender();
    })
  );
  host.querySelectorAll("[data-dmc-boss-preset]").forEach((el) =>
    el.addEventListener("click", () => {
      const p = el.dataset.dmcBossPreset;
      lab.boss.preset = p;
      if (DMC_BOSS_PRESETS[p]) Object.assign(lab.boss, DMC_BOSS_PRESETS[p]);
      rerender();
    })
  );
  host.querySelectorAll("[data-dmc-boss]").forEach((el) =>
    el.addEventListener("input", () => {
      lab.boss[el.dataset.dmcBoss] = dmcNum(el.value);
      lab.boss.preset = "custom";
      host.querySelectorAll("[data-dmc-boss-preset]").forEach((b) => b.classList.toggle("is-active", b.dataset.dmcBossPreset === "custom"));
      dmcRefreshLab(host, name);
    })
  );
  host.querySelectorAll("[data-dmc-aff]").forEach((el) =>
    el.addEventListener("click", () => {
      lab.boss.afflatus = dmcNum(el.dataset.dmcAff, 1);
      rerender();
    })
  );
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
    document.body.classList.remove("dmc-picker-open");
    return;
  }
  if (!layer) {
    layer = document.createElement("div");
    layer.id = "dmc-picker";
    layer.className = "dmc-picker-backdrop";
    document.body.appendChild(layer);
  }
  document.body.classList.add("dmc-picker-open");
  const isChar = dmcPicker.kind === "char";
  const rarities = isChar ? [6, 5, 4, 3, 2] : [6, 5, 4, 3];
  layer.innerHTML = `
    <div class="dmc-picker" role="dialog" aria-modal="true" aria-label="${escapeHtml(dmcT(isChar ? "pickCharacter" : "pickPsychube"))}">
      <header class="dmc-picker-head">
        <h3>${escapeHtml(dmcT(isChar ? "pickCharacter" : "pickPsychube"))}${isChar ? "" : ` <span class="dmc-hint">${escapeHtml(dmcT(dmcPicker.build === "A" ? "buildA" : "buildB"))}</span>`}</h3>
        <button type="button" class="modal-close" data-dmc-close aria-label="${escapeHtml(t("action.close"))}"><img src="images/random_icon/cross.png" alt="" class="modal-close-img" /></button>
      </header>
      <div class="dmc-picker-tools">
        <input type="text" class="search-input" id="dmc-picker-search" placeholder="${escapeHtml(dmcT(isChar ? "searchCharacter" : "searchPsychube"))}" value="${escapeHtml(dmcPicker.query)}" autocomplete="off" />
        <div class="filter-btn-group">
          ${rarities.map((r) => `<button type="button" class="filter-btn${dmcPicker.rarity.has(r) ? " active" : ""}" data-dmc-rarity="${r}">✦${r}</button>`).join("")}
        </div>
        ${isChar ? `<div class="filter-btn-group">${["all", "sheet", "dps"].map((f) => `<button type="button" class="filter-btn${dmcPicker.filter === f ? " active" : ""}" data-dmc-filter="${f}">${escapeHtml(dmcT("filter." + f))}</button>`).join("")}</div>` : ""}
      </div>
      <div class="dmc-picker-body" id="dmc-picker-body"></div>
    </div>`;
  dmcFillPicker();
  const search = layer.querySelector("#dmc-picker-search");
  search.addEventListener("input", () => {
    dmcPicker.query = search.value;
    dmcFillPicker();
  });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const first = layer.querySelector("[data-dmc-pick]");
      if (first) first.click();
    }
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
  layer.querySelectorAll("[data-dmc-filter]").forEach((el) =>
    el.addEventListener("click", () => {
      dmcPicker.filter = el.dataset.dmcFilter;
      layer.querySelectorAll("[data-dmc-filter]").forEach((b) => b.classList.toggle("active", b === el));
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
  const body = document.getElementById("dmc-picker-body");
  if (!body || !dmcPicker) return;
  const q = dmcPicker.query.trim();
  if (dmcPicker.kind === "char") {
    const lab = dmcState.lab;
    const sheetNames = new Set((dmcTeams?.teams || []).flatMap((tm) => tm.members.map((m) => m.name)));
    let names = Object.keys(dmcStats?.characters || {}).filter((n) => characterDb[n]);
    names = names.filter((n) => {
      if (typeof isCharacterExcluded === "function" && isCharacterExcluded(n)) return false;
      if (dmcPicker.rarity.size && !dmcPicker.rarity.has(dmcRarity(n))) return false;
      if (dmcPicker.filter === "sheet" && !sheetNames.has(n)) return false;
      if (dmcPicker.filter === "dps" && !dmcIsDps(n)) return false;
      return !q || characterMatchesQuery(n, q);
    });
    names.sort((a, b) => dmcRarity(b) - dmcRarity(a) || (typeof getCharacterReleaseId === "function" ? getCharacterReleaseId(b) - getCharacterReleaseId(a) : 0));
    const recent = !q && !dmcPicker.rarity.size && dmcPicker.filter === "all" ? lab.recent.filter((n) => characterDb[n] && dmcStats.characters[n]) : [];
    body.innerHTML = `
      ${recent.length ? `<div class="dmc-sub">${escapeHtml(dmcT("recent"))}</div><div class="roster-grid dmc-pick-grid">${recent.map((n) => dmcCharTile(n, sheetNames)).join("")}</div><div class="dmc-sub">${escapeHtml(dmcT("allCharacters"))}</div>` : ""}
      <div class="roster-grid dmc-pick-grid">${names.map((n) => dmcCharTile(n, sheetNames)).join("") || `<div class="guide-empty"><span>${escapeHtml(dmcT("noMatch"))}</span></div>`}</div>`;
  } else {
    const lab = dmcState.lab;
    const name = lab.character;
    const rec = dmcRecommended(name).chubes;
    let keys = Object.keys(psychubeDb || {}).filter((k) => {
      if (dmcPicker.rarity.size && !dmcPicker.rarity.has(psychubeDb[k]?.rarity)) return false;
      return !q || psychubeMatchesQuery(k, q.toLowerCase());
    });
    keys.sort((a, b) => (psychubeDb[b]?.rarity || 0) - (psychubeDb[a]?.rarity || 0) || Number(psychubeDb[b]?.id || 0) - Number(psychubeDb[a]?.id || 0));
    const top = !q && !dmcPicker.rarity.size ? [...new Set([...rec, ...lab.recentChubes])].filter((k) => psychubeDb[k]) : [];
    body.innerHTML = `
      ${top.length ? `<div class="dmc-sub">${escapeHtml(dmcT("suggested"))}</div><div class="dmc-chube-grid">${top.map((k) => dmcChubeTile(k, rec)).join("")}</div><div class="dmc-sub">${escapeHtml(dmcT("allPsychubes"))}</div>` : ""}
      <div class="dmc-chube-grid">${keys.map((k) => dmcChubeTile(k, rec)).join("") || `<div class="guide-empty"><span>${escapeHtml(dmcT("noMatch"))}</span></div>`}</div>`;
  }
  body.querySelectorAll("[data-dmc-pick]").forEach((el) =>
    el.addEventListener("click", () => dmcPick(el.dataset.dmcPick))
  );
}

function dmcIsDps(name) {
  const p = dmcProfile(name);
  const tags = p?.roleTags || [];
  if (!tags.length) return true;
  return tags.some((tag) => /dps|sub-?dps/i.test(String(tag)));
}

function dmcCharTile(n, sheetNames) {
  const label = escapeHtml(displayCharName(n));
  const active = n === dmcState.lab.character;
  return `<div class="roster-char-item dmc-pick${active ? " is-active" : ""}" data-dmc-pick="${escapeHtml(n)}" role="button" tabindex="0" title="${label}">
    <div class="roster-avatar-box">
      <img src="${escapeHtml(characterDb[n])}" alt="" class="roster-avatar-img" loading="lazy" decoding="async" />
      ${sheetNames.has(n) ? `<span class="dmc-pick-badge" title="${escapeHtml(dmcT("hasSheet"))}">CN</span>` : ""}
    </div>
    <span class="roster-char-name${typeof isItalicNameCharacter === "function" && isItalicNameCharacter(n) ? " is-italic-name" : ""}">${label}</span>
  </div>`;
}

function dmcChubeTile(k, rec) {
  const c = psychubeDb[k];
  const s = dmcChubeStats(k);
  const line = dmcStatLine(s);
  const active = dmcPicker && dmcState.lab.builds[dmcPicker.build]?.psychube === k;
  return `<button type="button" class="dmc-chube-tile${active ? " is-active" : ""}" data-dmc-pick="${escapeHtml(k)}">
    <span class="dmc-chube-icon"><img src="${escapeHtml(c.iconUrl)}" alt="" loading="lazy" decoding="async" /></span>
    <span class="dmc-chube-text">
      <span class="dmc-chube-name">${escapeHtml(psychubeName(k))}${rec.includes(k) ? ` <em class="dmc-rec">${escapeHtml(dmcT("recommended"))}</em>` : ""}</span>
      <span class="dmc-chube-line">${dmcStars(c.rarity || 6)} ${escapeHtml(dmcT("short.atk"))} ${s.atk}${line ? ` · ${escapeHtml(line)}` : ""}</span>
    </span>
  </button>`;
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
                <span class="dmc-team-card-meta">${tm.patch ? `${escapeHtml(dmcT("patch", { v: tm.patch }))} · ` : ""}P0 ${dmcShort(e0?.dpr || 0)} DPR</span>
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
              <span class="dmc-hint">${escapeHtml(dmcT("source"))}: ${escapeHtml(team.source)}${sheetP !== st.p ? ` · ${escapeHtml(dmcT("sameAsP", { p: sheetP }))}` : ""}</span>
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
                    <span class="dmc-member-text"><b>${escapeHtml(displayCharName(m.name))}</b><span>${dmcPct(pct)} · ${dmcShort(v / cur.turns)}/${escapeHtml(dmcT("turnShort"))}</span></span>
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
              <div><b>${escapeHtml(displayCharName(m.name))}</b><span class="dmc-hint">R${m.resonance} · ${escapeHtml(dmcPatternName(dmcShapeOf(m.name), m.pattern))}</span></div>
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

function dmcRenderFormula(host) {
  const li = (k) => `<li>${escapeHtml(dmcT(k))}</li>`;
  host.innerHTML = `
    <div class="dmc-formula">
      <section class="dmc-panel">
        <header class="dmc-panel-head"><h3>${escapeHtml(dmcT("f.title"))}</h3></header>
        <pre class="dmc-code">${escapeHtml(dmcT("f.code"))}</pre>
        <ul class="dmc-list">${li("f.l1")}${li("f.l2")}${li("f.l3")}${li("f.l4")}${li("f.l5")}</ul>
      </section>
      <section class="dmc-panel">
        <header class="dmc-panel-head"><h3>${escapeHtml(dmcT("f.statsTitle"))}</h3></header>
        <pre class="dmc-code">${escapeHtml(dmcT("f.statsCode"))}</pre>
        <ul class="dmc-list">${li("f.s1")}${li("f.s2")}${li("f.s3")}</ul>
      </section>
      <section class="dmc-panel">
        <header class="dmc-panel-head"><h3>${escapeHtml(dmcT("f.sourceTitle"))}</h3></header>
        <ul class="dmc-list">${li("f.src1")}${li("f.src2")}${li("f.src3")}${li("f.src4")}</ul>
      </section>
    </div>`;
}
