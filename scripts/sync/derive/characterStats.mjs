/**
 * `character_stats.json` — compact base stat milestones + resonance pattern
 * bonuses for the DMG Calc board.
 *
 * Derived from St-Pavlov (global + CN tables):
 *   - character_level.json  -> HP, ATK, DEF, MDEF, Technic, Crit, Crit DMG at level anchors
 *   - talent_style.json + talent_cube_attr.json -> main-piece stats per resonance pattern
 */
import { lookup, table } from "../sources.mjs";
import { canonicalName, charactersById } from "./names.mjs";

const MOULD_TO_SHAPE = {
  1: "Z shape",
  2: "Plus shape",
  3: "T shape",
  4: "U shape",
};

function mergedTable(name, keyFn) {
  const byKey = new Map();
  for (const row of table("cn", name)) byKey.set(keyFn(row), row);
  for (const row of table("global", name)) byKey.set(keyFn(row), row);
  return [...byKey.values()];
}

export function characterStats() {
  const chars = charactersById();
  const levelRows = mergedTable("character_level", (r) => `${r.heroId}:${r.level}`);
  const levelsByHero = new Map();
  for (const row of levelRows) {
    const hid = Number(row.heroId);
    if (!levelsByHero.has(hid)) levelsByHero.set(hid, []);
    levelsByHero.get(hid).push(row);
  }
  for (const list of levelsByHero.values()) {
    list.sort((a, b) => Number(a.level) - Number(b.level));
  }

  const talentByHero = new Map();
  for (const row of mergedTable("character_talent", (r) => `${r.heroId}:${r.talentId}`)) {
    const hid = Number(row.heroId);
    const lv = Number(String(row.exclusive || "").split("#")[1]) || 0;
    if (!talentByHero.has(hid)) talentByHero.set(hid, []);
    talentByHero.get(hid)[Number(row.talentId) - 1] = lv;
  }

  const characters = {};
  const entries = [];
  for (const [id] of chars) {
    const heroId = Number(id);
    const name = canonicalName(heroId);
    if (!name) continue;
    const stats = (levelsByHero.get(heroId) || []).map((lv) => ({
      level: Number(lv.level),
      hp: Number(lv.hp) || 0,
      atk: Number(lv.atk) || 0,
      def: Number(lv.def) || 0,
      mdef: Number(lv.mdef) || 0,
      technic: Number(lv.technic) || 0,
      cri: Number(lv.cri) || 0,
      criDmg: Number(lv.cri_dmg) || 1300,
    }));
    if (!stats.length) continue;
    // Main piece level at R1..R15 ("<cube>#<level>"); not every character reaches Lv 10.
    const mainLv = talentByHero.get(heroId) || [];
    entries.push({ id: heroId, key: name, value: { id: heroId, stats, ...(mainLv.length ? { mainLv } : {}) } });
  }
  entries.sort((a, b) => b.id - a.id);
  for (const { key, value } of entries) characters[key] = value;

  // Resonance pattern main-piece bonuses: main piece Lv 6 at Reso 10, Lv 10 at Reso 15 (byReso has 10-15)
  const styles = mergedTable("talent_style", (r) => `${r.talentMould}:${r.styleId}`);
  const cubeAttrs = new Map();
  for (const row of mergedTable("talent_cube_attr", (r) => `${r.id}:${r.level}`)) {
    if (!cubeAttrs.has(Number(row.id))) cubeAttrs.set(Number(row.id), new Map());
    cubeAttrs.get(Number(row.id)).set(Number(row.level), row);
  }

  const toPct = (v) => +(Number(v || 0) / 1000).toFixed(4);
  const extractCube = (cubeId, pieceLv) => {
    const byLv = cubeAttrs.get(Number(cubeId));
    if (!byLv) return null;
    const row = byLv.get(pieceLv) || byLv.get(Math.max(...byLv.keys()));
    if (!row) return null;
    return {
      atkPct: toPct(row.atk),
      dmgBonus: toPct(row.add_dmg),
      critRate: toPct(row.cri),
      critDmg: toPct(row.cri_dmg),
      incantMight: toPct(row.normalSkillRate),
      ultMight: toPct(row.clutch),
      pen: toPct(row.defenseIgnore),
    };
  };

  // Base cube ids per mould (level 0 / Placidity)
  const baseCubeByMould = { 1: 61, 2: 62, 3: 63, 4: 64 };
  const patterns = {};
  for (const st of styles) {
    const shape = MOULD_TO_SHAPE[Number(st.talentMould)];
    if (!shape) continue;
    const nameEn = String(lookup("en", st.name).value || "").trim();
    const nameZh = String(lookup("zh", st.name).value || "").trim();
    if (!nameEn) continue;
    let mainCubeId = baseCubeByMould[Number(st.talentMould)];
    if (st.replaceCube) {
      const firstPair = String(st.replaceCube).split("|")[0] || "";
      const [, replId] = firstPair.split("#").map(Number);
      if (replId) mainCubeId = replId;
    }
    if (!patterns[shape]) patterns[shape] = {};
    patterns[shape][nameEn] = {
      nameZh,
      cube: mainCubeId,
      unlock: Number(st.level) || 0,
      r10: extractCube(mainCubeId, 6),
      r15: extractCube(mainCubeId, 10),
    };
  }

  // Main piece level per resonance level (character_talent `exclusive` = "<cube>#<level>").
  const mainLevelByReso = new Map();
  for (const row of mergedTable("character_talent", (r) => `${r.heroId}:${r.talentId}`)) {
    const lv = Number(String(row.exclusive || "").split("#")[1]);
    const reso = Number(row.talentId);
    if (lv && reso) mainLevelByReso.set(reso, Math.max(mainLevelByReso.get(reso) || 0, lv));
  }
  for (const st of styles) {
    const shape = MOULD_TO_SHAPE[Number(st.talentMould)];
    const nameEn = String(lookup("en", st.name).value || "").trim();
    const entry = patterns[shape]?.[nameEn];
    if (!entry) continue;
    let mainCubeId = baseCubeByMould[Number(st.talentMould)];
    if (st.replaceCube) {
      const [, replId] = (String(st.replaceCube).split("|")[0] || "").split("#").map(Number);
      if (replId) mainCubeId = replId;
    }
    entry.byReso = {};
    for (let reso = 10; reso <= 15; reso++) {
      const lv = mainLevelByReso.get(reso);
      if (lv) entry.byReso[reso] = extractCube(mainCubeId, lv);
    }
  }

  return { characters, patterns, resonance: resonanceBoard(cubeAttrs) };
}

// Small pieces: cube id -> key used by the DMG Calc (shape letters as the community names them).
const PIECES = [
  [10, "L"], [11, "J"], [12, "S"], [13, "Z"], [14, "O"], [15, "T"], [16, "I"],
  [17, "tri"], [18, "duo"], [19, "dmg1"], [20, "red1"],
];

/**
 * Resonance board per shape and resonance level: board size (talent_mould `allShape`),
 * how many of each small piece the level hands out and at which piece level
 * (`type<cubeId>` = "<count>#<level>"), plus every piece's stats per level and its cells.
 */
function resonanceBoard(cubeAttrs) {
  const toPct = (v) => +(Number(v || 0) / 1000).toFixed(4);
  const shapes = new Map(mergedTable("talent_cube_shape", (r) => r.id).map((r) => [Number(r.id), r.shape]));
  const pieces = {};
  for (const [id, key] of PIECES) {
    const byLv = cubeAttrs.get(id);
    if (!byLv) continue;
    const levels = {};
    for (const [lv, row] of [...byLv.entries()].sort((a, b) => a[0] - b[0])) {
      levels[lv] = {
        atkPct: toPct(row.atk),
        dmgBonus: toPct(row.add_dmg),
        critRate: toPct(row.cri),
        critDmg: toPct(row.cri_dmg),
      };
    }
    const cells = String(shapes.get(id) || "1")
      .split("#")
      .map((line) => line.split(",").map(Number));
    pieces[key] = { id, cells, size: cells.flat().filter(Boolean).length, levels };
  }
  const { mains, layouts } = resonanceLayouts(shapes);
  const boards = {};
  for (const row of mergedTable("talent_mould", (r) => `${r.talentMould}:${r.talentId}`)) {
    const shape = MOULD_TO_SHAPE[Number(row.talentMould)];
    if (!shape) continue;
    const [w, h] = String(row.allShape || "0,0").split(",").map(Number);
    const give = {};
    for (const [id, key] of PIECES) {
      const [count, level] = String(row[`type${id}`] || "").split("#").map(Number);
      if (count) give[key] = { count, level };
    }
    if (!boards[shape]) boards[shape] = {};
    boards[shape][Number(row.talentId)] = { cells: w * h, w, h, pieces: give, layout: layouts.get(`${row.talentMould}:${row.talentId}`) || [] };
  }
  // Every stat of every cube per level, raw from talent_cube_attr (only non-zero fields).
  // calc 1 = thousandths of the character's base stat (main pieces), calc 2 = thousandths as a percentage.
  const attrs = {};
  // Game art name of each cube (talent_cube_shape `icon`; pattern main pieces are drawn as "mk_<icon>").
  const icons = new Map(mergedTable("talent_cube_shape", (r) => r.id).map((r) => [Number(r.id), String(r.icon || "")]));
  const FIELDS = ["hp", "atk", "def", "mdef", "cri", "recri", "cri_dmg", "cri_def", "add_dmg", "drop_dmg", "revive", "absorb", "clutch", "heal", "defenseIgnore", "normalSkillRate"];
  for (const [id, byLv] of [...cubeAttrs.entries()].sort((a, b) => a[0] - b[0])) {
    const levels = {};
    let calc = 2;
    for (const [lv, row] of [...byLv.entries()].sort((a, b) => a[0] - b[0])) {
      calc = Number(row.calculateType) || calc;
      const v = {};
      for (const f of FIELDS) if (Number(row[f])) v[f] = Number(row[f]);
      levels[lv] = v;
    }
    attrs[id] = { calc, icon: icons.get(id) || "", levels };
  }
  return { pieces, boards, mains, attrs };
}

/**
 * The game's own suggested layout per board (talent_scheme `talenScheme`): "cubeId,rot,x,y" joined by "#".
 * Checked against all 120 rows: rot = quarter turns clockwise of the talent_cube_shape matrix, x = column,
 * y = row, (x, y) = top-left of the turned piece; every row then fits its board with no overlap.
 * The main piece is stored as "main" (its id changes with the pattern, its cells do not).
 */
function resonanceLayouts(shapes) {
  const mains = {};
  const layouts = new Map();
  const pieceKey = new Map(PIECES);
  for (const row of mergedTable("talent_scheme", (r) => `${r.talentMould}:${r.talentId}:${r.starMould}`)) {
    const shape = MOULD_TO_SHAPE[Number(row.talentMould)];
    if (!shape || Number(row.starMould) < 60) continue; // 4x rows repeat the 6x rows with another main id
    const star = Number(row.starMould);
    mains[shape] = String(shapes.get(star) || "1").split("#").map((line) => line.split(",").map(Number));
    const placed = String(row.talenScheme || "")
      .split("#")
      .filter(Boolean)
      .map((part) => {
        const [id, rot, x, y] = part.split(",").map(Number);
        return [id === star ? "main" : pieceKey.get(id), rot, x, y];
      })
      .filter((p) => p[0]);
    layouts.set(`${row.talentMould}:${row.talentId}`, placed);
  }
  return { mains, layouts };
}
