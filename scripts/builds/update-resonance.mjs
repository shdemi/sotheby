#!/usr/bin/env node
/**
 * Updates the InfoBook resonance presets (the orange copy buttons) from a small JSON file,
 * so a new batch of codes from a guide is one command instead of hand edits.
 *
 *   node scripts/builds/update-resonance.mjs scripts/builds/resonance/<batch>.json [--dry-run]
 *
 * Batch file:
 *   {
 *     "source": "where the codes come from",
 *     "characters": {
 *       "Huntsworn Lilya": {
 *         "pattern": "Aspirational",          // optional; changes builds.json `pattern`
 *         "mode": "replace",                 // "replace" (default) or "merge"
 *         "resonance": { "R10 + P0 37": "BPQk..." }
 *       }
 *     }
 *   }
 *
 * What it writes:
 *   content/builds.json  `pattern` and `resonance` of each listed hero, edited in place so the
 *                        rest of the hand-formatted file keeps its layout.
 *   content/i18n.json    a `reso.<label>` key in cn/en/vi for any new label (value = label),
 *                        the same way the existing labels are stored.
 *   data/og_index.json   the hero's `pattern`, `patternIcon`, `patternColor` and `resonance`
 *                        labels, i.e. what `npm run sync` would derive from builds.json, without
 *                        needing the game data checkout.
 *
 * Checks before writing: the hero exists in builds.json and og_index.json, the pattern fits the
 * hero's board shape (data/shape_patterns.json), and every code decodes as a share code
 * (base64; byte 0 = pattern, then 2 bytes per piece: (pieceId-1)<<2|rot, col<<4|row — the same
 * decoder as dmcDecodeResoCode in dmgcalc.js). A code that does not decode stops the run.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const BUILDS = path.join(ROOT, "content", "builds.json");
const I18N = path.join(ROOT, "content", "i18n.json");
const OG = path.join(ROOT, "data", "og_index.json");
const SHAPE_PATTERNS = path.join(ROOT, "data", "shape_patterns.json");
const STATS = path.join(ROOT, "data", "character_stats.json");
const PATTERN_COLORS = path.join(ROOT, "scripts", "sync", "maps", "pattern-colors.json");

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const batchFile = args.find((a) => !a.startsWith("--"));
if (!batchFile) {
  console.error("usage: node scripts/builds/update-resonance.mjs <batch.json> [--dry-run]");
  process.exit(1);
}

const readText = (file) => fs.readFileSync(file, "utf8");
const readJson = (file) => JSON.parse(readText(file).replace(/^﻿/, ""));
const batch = readJson(path.resolve(batchFile));
const entries = Object.entries(batch.characters || {});
if (!entries.length) {
  console.error("batch has no characters");
  process.exit(1);
}

// ---- validation -------------------------------------------------------------

const errors = [];
const builds = readJson(BUILDS);
const og = readJson(OG);
const shapePatterns = readJson(SHAPE_PATTERNS);
const pieceIds = new Set(Object.values(readJson(STATS)?.resonance?.pieces || {}).map((p) => p.id));
const isMain = (id) => (id >= 41 && id <= 44) || (id >= 61 && id <= 64);

/** Returns the piece list of a share code, or a string saying why it does not decode. */
function decodeCode(code) {
  const text = String(code || "").trim();
  if (!/^[A-Za-z0-9+/]+=*$/.test(text)) return "not base64";
  const bytes = [...Buffer.from(text, "base64")];
  if (bytes.length < 3 || bytes.length % 2 !== 1) return `odd byte count expected, got ${bytes.length}`;
  const pieces = [];
  let mains = 0;
  for (let i = 1; i < bytes.length; i += 2) {
    const id = (bytes[i] >> 2) + 1;
    const col = bytes[i + 1] >> 4;
    const row = bytes[i + 1] & 15;
    if (isMain(id)) mains++;
    else if (!pieceIds.has(id)) return `unknown piece id ${id}`;
    if (col > 6 || row > 6) return `piece outside the 7x7 board (${col},${row})`;
    pieces.push({ id, rot: bytes[i] & 3, col, row });
  }
  if (mains !== 1) return `expected 1 main piece, got ${mains}`;
  return pieces;
}

for (const [name, spec] of entries) {
  if (!builds[name]) errors.push(`${name}: not in content/builds.json`);
  const ogChar = og.characters?.[name];
  if (!ogChar) errors.push(`${name}: not in data/og_index.json`);
  if (spec.mode && !["replace", "merge"].includes(spec.mode)) errors.push(`${name}: mode must be replace or merge`);
  if (spec.pattern && ogChar) {
    const allowed = shapePatterns[ogChar.shape] || [];
    if (!allowed.includes(spec.pattern)) {
      errors.push(`${name}: pattern ${spec.pattern} does not fit ${ogChar.shape} (${allowed.join(", ")})`);
    }
  }
  const reso = spec.resonance || {};
  if (!Object.keys(reso).length) errors.push(`${name}: no resonance codes`);
  for (const [label, code] of Object.entries(reso)) {
    if (!label.trim() || label !== label.trim() || /\s{2}/.test(label)) {
      errors.push(`${name}: label "${label}" has stray spaces`);
    }
    const decoded = decodeCode(code);
    if (typeof decoded === "string") errors.push(`${name} / ${label}: ${decoded}`);
  }
}
if (errors.length) {
  console.error("Nothing written:\n  " + errors.join("\n  "));
  process.exit(1);
}

// ---- text helpers (keep the hand-made layout of the content files) ------------

/** Index just past the `}` / `]` that closes the bracket at `open`, skipping strings. */
function matchBracket(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
      continue;
    }
    if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  throw new Error("unbalanced brackets");
}

/** [start, end) of the object value of a top-level key (2-space indent). */
function topLevelObject(text, key) {
  const re = new RegExp(`^  ${JSON.stringify(key).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: \\{`, "m");
  const m = re.exec(text);
  if (!m) throw new Error(`key ${key} not found as a top-level entry`);
  const open = m.index + m[0].length - 1;
  return [open, matchBracket(text, open)];
}

const builtText = readText(BUILDS);
const NL = builtText.includes("\r\n") ? "\r\n" : "\n";
let buildsText = builtText;
const changes = [];

for (const [name, spec] of entries) {
  const [start, end] = topLevelObject(buildsText, name);
  let obj = buildsText.slice(start, end);
  const old = builds[name];
  const next = spec.mode === "merge" ? { ...(old.resonance || {}), ...spec.resonance } : { ...spec.resonance };

  const resoText =
    `"resonance": {${NL}` +
    Object.entries(next)
      .map(([label, code]) => `      ${JSON.stringify(label)}: ${JSON.stringify(code)}`)
      .join(`,${NL}`) +
    `${NL}    }`;
  const resoAt = obj.indexOf('"resonance": {');
  if (resoAt >= 0) {
    const close = matchBracket(obj, resoAt + '"resonance": '.length);
    obj = obj.slice(0, resoAt) + resoText + obj.slice(close);
  } else {
    obj = `{${NL}    ${resoText},` + obj.slice(1);
  }

  if (spec.pattern && spec.pattern !== old.pattern) {
    if (/"pattern": "[^"]*"/.test(obj)) obj = obj.replace(/"pattern": "[^"]*"/, `"pattern": ${JSON.stringify(spec.pattern)}`);
    else obj = `{${NL}    "pattern": ${JSON.stringify(spec.pattern)},` + obj.slice(1);
  }
  buildsText = buildsText.slice(0, start) + obj + buildsText.slice(end);

  changes.push({ name, oldPattern: old.pattern, pattern: spec.pattern || old.pattern, old: old.resonance || {}, next });
}

// Parse back: the edit must give the same JSON as editing the object would.
const parsedBuilds = JSON.parse(buildsText.replace(/^\uFEFF/, ""));
for (const c of changes) {
  if (JSON.stringify(parsedBuilds[c.name].resonance) !== JSON.stringify(c.next)) throw new Error(`builds.json edit check failed for ${c.name}`);
  if (parsedBuilds[c.name].pattern !== c.pattern) throw new Error(`builds.json pattern check failed for ${c.name}`);
}

// ---- i18n: reso.<label> in every language block ------------------------------

let i18nText = readText(I18N);
const i18n = JSON.parse(i18nText.replace(/^\uFEFF/, ""));
const NL_I18N = i18nText.includes("\r\n") ? "\r\n" : "\n";
const newLabels = [...new Set(changes.flatMap((c) => Object.keys(c.next)))];
const addedKeys = [];
for (const lang of Object.keys(i18n)) {
  const missing = newLabels.filter((label) => !(`reso.${label}` in i18n[lang]));
  if (!missing.length) continue;
  const [start, end] = topLevelObject(i18nText, lang);
  const block = i18nText.slice(start, end);
  // Insert after the last reso.* line of the block, so the labels stay together.
  const lines = [...block.matchAll(/^    "reso\.[^\n]*$/gm)];
  const anchor = lines.length ? lines[lines.length - 1] : null;
  if (!anchor) throw new Error(`no reso.* keys in i18n block ${lang}`);
  // Insert at the end of that line (before a CR, if any).
  const anchorLine = anchor[0].replace(/\r$/, "");
  const at = start + anchor.index + anchorLine.length;
  const keys = missing.map((label) => `    ${JSON.stringify(`reso.${label}`)}: ${JSON.stringify(label)}`).join(`,${NL_I18N}`);
  // Mid-block anchor ends with a comma; the block's last key needs one added.
  const insert = anchorLine.endsWith(",") ? `${NL_I18N}${keys},` : `,${NL_I18N}${keys}`;
  i18nText = i18nText.slice(0, at) + insert + i18nText.slice(at);
  addedKeys.push(...missing.map((l) => `${lang}:reso.${l}`));
}
JSON.parse(i18nText.replace(/^\uFEFF/, "")); // must still be valid

// ---- og_index.json -----------------------------------------------------------

let patternColors = { families: {}, patterns: {} };
try {
  patternColors = readJson(PATTERN_COLORS);
} catch {}
const patternColor = (pattern) => patternColors.families?.[patternColors.patterns?.[pattern] || "placidity"] || "";

let ogText = readText(OG);
const NL_OG = ogText.includes("\r\n") ? "\r\n" : "\n";
/** Same rule as renderValue in scripts/sync/util.mjs: short primitive arrays stay on one line. */
const renderOgArray = (arr) => {
  const inline = `[${arr.map((v) => JSON.stringify(v)).join(", ")}]`;
  if (!arr.length) return "[]";
  if (inline.length <= 48) return inline;
  return `[${NL_OG}` + arr.map((v) => `        ${JSON.stringify(v)}`).join(`,${NL_OG}`) + `${NL_OG}      ]`;
};
for (const c of changes) {
  const ch = og.characters[c.name];
  const fields = {
    pattern: c.pattern || "",
    patternIcon: ch.shape && c.pattern ? `images/shape_pattern/${ch.shape}/${c.pattern}.png` : "",
    patternColor: patternColor(c.pattern),
    resonance: Object.keys(c.next),
  };
  // og_index.json is written by scripts/sync (renderValue): one key per line, short arrays inline.
  const [s, e] = (() => {
    const head = `${NL_OG}    ${JSON.stringify(c.name)}: {`;
    const at = ogText.indexOf(head);
    if (at < 0) throw new Error(`og_index: ${c.name} not found`);
    const open = at + head.length - 1;
    return [open, matchBracket(ogText, open)];
  })();
  let obj = ogText.slice(s, e);
  for (const [key, value] of Object.entries(fields)) {
    const re = new RegExp(`("${key}": )(\\[[^\\]]*\\]|"(?:[^"\\\\]|\\\\.)*")`);
    if (!re.test(obj)) throw new Error(`og_index: ${c.name}.${key} not found`);
    const rendered = Array.isArray(value) ? renderOgArray(value) : JSON.stringify(value);
    obj = obj.replace(re, (_, k) => k + rendered);
  }
  ogText = ogText.slice(0, s) + obj + ogText.slice(e);
}
const ogCheck = JSON.parse(ogText.replace(/^\uFEFF/, ""));
for (const c of changes) {
  if (JSON.stringify(ogCheck.characters[c.name].resonance) !== JSON.stringify(Object.keys(c.next))) throw new Error(`og_index check failed for ${c.name}`);
}

// ---- report + write ----------------------------------------------------------

console.log(`Source: ${batch.source || "(not given)"}`);
for (const c of changes) {
  console.log(`\n${c.name}${c.oldPattern !== c.pattern ? `  pattern ${c.oldPattern} -> ${c.pattern}` : `  (${c.pattern})`}`);
  for (const [label, code] of Object.entries(c.next)) {
    const before = c.old[label];
    const tag = before === undefined ? "new " : before === code ? "same" : "upd ";
    console.log(`  ${tag}  ${label}: ${code}`);
  }
  for (const label of Object.keys(c.old)) if (!(label in c.next)) console.log(`  gone  ${label}: ${c.old[label]}`);
}
if (addedKeys.length) console.log(`\ni18n keys added: ${addedKeys.length} (${newLabels.filter((l) => addedKeys.some((k) => k.endsWith(`reso.${l}`))).join(" | ")})`);

if (dryRun) {
  console.log("\n--dry-run: nothing written");
} else {
  fs.writeFileSync(BUILDS, buildsText, "utf8");
  fs.writeFileSync(I18N, i18nText, "utf8");
  fs.writeFileSync(OG, ogText, "utf8");
  console.log("\nwrote content/builds.json, content/i18n.json, data/og_index.json");
}
