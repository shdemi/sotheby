/**
 * Pictures for event rewards the site's own item list does not have: portraits, buildings,
 * wilderness blocks and the summon tickets of one banner. The art comes from the local Myssal
 * checkout (every file of those folders is there), and only what an event shows is copied.
 */
import fs from "node:fs";
import path from "node:path";
import { MAPS, RARITY_OFFSET, ROOT, SRC } from "../sync/config.mjs";
import { lookup, table } from "../sync/sources.mjs";
import { toWebp } from "../images/webp.mjs";

const ART = path.join(SRC.assets, "singlebg");
const TICKETS = { unitone: "独一调", unilog: "独一调", decatone: "十全调", polilog: "兔之环" };

/** [table, art folders, where it is copied to] */
const SOURCES = [
  ["item", ["playerheadicon", "propitem/prop", "propitem/special"], "images/items/icon"],
  ["currency", ["currencyitem"], "images/items/icon"],
  ["power_item", ["propitem/prop"], "images/items/icon"],
  ["room_building", ["propitem/building"], "images/items/building"],
  ["block_package", ["propitem/blockpackage"], "images/items/block"],
  ["antique", ["propitem/prop"], "images/items/collectible"],
];

const key = (s) => String(s || "").toLowerCase().replace(/[‘’]/g, "'").replace(/[^\p{L}\p{N}']+/gu, " ").trim();
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));

function rewardIcons() {
  const byName = new Map();
  const byId = new Map();
  for (const server of ["global", "cn"]) {
    for (const [name, folders, dest] of SOURCES) {
      let rows = [];
      try {
        rows = table(server, name);
      } catch {
        continue;
      }
      for (const row of rows) {
        const hit = { row, folders, dest };
        if (!byId.has(`${name}:${row.id}`)) byId.set(`${name}:${row.id}`, hit);
        for (const lang of server === "global" ? ["en", "zh"] : ["zh"]) {
          const k = key(lookup(lang, row.name).value);
          if (k && !byName.has(k)) byName.set(k, hit);
        }
        for (const raw of [row.nameen, row.titleen]) {
          const k = key(raw);
          if (k && !byName.has(k)) byName.set(k, hit);
        }
      }
    }
  }

  const aliases = Object.entries(JSON.parse(fs.readFileSync(path.join(MAPS, "event-rewards.json"), "utf8"))).filter(([k]) => !k.startsWith("_"));

  // What the app already draws by itself: items, psychubes and garments.
  const known = new Set();
  for (const it of readJson("data/items.json")) known.add(key(it.name));
  for (const p of Object.values(readJson("data/psychubes_data.json"))) known.add(key(p.name));
  for (const p of Object.values(readJson("data/code_reward_index.json"))) known.add(key(p.name));
  for (const a of readJson("data/ArcanistMap.json")) for (const s of a.live2d || []) if (s.nameEng || s.characterSkinNameEng) known.add(key(s.characterSkinNameEng || s.nameEng));
  const zhBanner = new Map(readJson("data/banners.json").banners.map((b) => [key(b.name), b.nameZh]));
  const itemNames = new Set(readJson("data/items.json").map((it) => it.name.toLowerCase()));

  return function find(text) {
    const alias = aliases.find(([name]) => ` ${key(text)} `.includes(` ${key(name)} `));
    if (alias && byId.has(alias[1])) return byId.get(alias[1]);
    const ticket = text.match(/^(Unitone|Unilog|Decatone|Polilog)\s*[·-]\s*\[?([^\]]+?)\]?$/i);
    if (ticket) {
      if (itemNames.has(text.toLowerCase())) return { known: true };
      const [, kind, banner] = ticket;
      const zh = zhBanner.get(key(banner));
      return byName.get(key(`${kind} ${banner}`)) || byName.get(key(`Unitone ${banner}`)) || (zh && byName.get(key(`${TICKETS[kind.toLowerCase()]} ${zh}`))) || null;
    }
    const names = [text, ...[...text.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]), text.replace(/^.*?(?::| - )\s*/, "").replace(/^\[|\]$/g, "")];
    const named = names.map(key);
    // Official plurals: Clear Drops, Sharpodonties.
    if (named.some((k) => known.has(k) || known.has(k.replace(/s$/, "")) || known.has(k.replace(/ies$/, "y")))) return { known: true };
    for (const k of named) if (byName.has(k)) return byName.get(k);
    return null;
  };
}

/** Gives reward rows `{ item, count }` an `icon` and `rarity`; returns the names without a picture. */
export function iconFiller(dryRun) {
  if (!fs.existsSync(ART)) return { fill: () => {}, missing: new Set(["(no Myssal checkout: reward pictures were not looked up)"]) };
  const find = rewardIcons();
  const missing = new Set();
  const fill = (rows) => {
    for (const r of rows || []) {
      if (!r?.item || r.icon) continue;
      const hit = find(r.item);
      if (hit?.known) continue;
      const file = hit && hit.folders.flatMap((f) => [hit.row.icon, hit.row.rewardIcon, hit.row.id].filter(Boolean).map((n) => path.join(ART, f, `${n}.png`))).find((p) => fs.existsSync(p));
      if (!file) {
        missing.add(r.item);
        continue;
      }
      const useWebp = hit.dest === "images/items/building" || hit.dest === "images/items/block" || hit.dest === "images/items/collectible";
      const rel = `${hit.dest}/${hit.row.id}.${useWebp ? "webp" : "png"}`;
      r.icon = rel;
      if (Number(hit.row.rare) >= 1) r.rarity = Number(hit.row.rare) + RARITY_OFFSET;
      if (!dryRun && !fs.existsSync(path.join(ROOT, rel))) {
        fs.mkdirSync(path.join(ROOT, hit.dest), { recursive: true });
        if (useWebp) toWebp([[file, path.join(ROOT, rel)]]);
        else fs.copyFileSync(file, path.join(ROOT, rel));
      }
    }
  };
  return { fill, missing };
}
