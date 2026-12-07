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
    entries.push({ id: heroId, key: name, value: { id: heroId, stats } });
  }
  entries.sort((a, b) => b.id - a.id);
  for (const { key, value } of entries) characters[key] = value;

  // Resonance pattern main-piece bonuses at Lv 6 (Reso 15) and Lv 4 (Reso 10)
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
      r10: extractCube(mainCubeId, 6),
      r15: extractCube(mainCubeId, 10),
    };
  }

  return { characters, patterns };
}
