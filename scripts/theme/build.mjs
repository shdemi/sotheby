/*
 * Site themes: Dark (default), Gray, Blue.
 *
 *   npm run theme
 *
 * 1. styles.css: every plain colour in a declaration becomes a theme variable, e.g.
 *    `background: #111111` -> `background: rgb(var(--s-111111))`. Each theme, Dark
 *    included, maps it onto its own ramp, so writing plain colours and running this is all a new
 *    rule needs. Safe to run again.
 * 2. themes.css: the value of each variable in each theme. Generated, never edit it.
 *
 * Roles: s- surface (dark background or border), t- text. Only colours some theme changes become one.
 * Written by hand in styles.css: `rgb(var(--frame))` modal border, `rgb(var(--frame-line))` the line
 * under a modal's header, `rgba(var(--glow), a)` the glow around it. `--ink-a` scales see-through
 * black, `--shadow-a` shadows, `--wall` / `--wall-modal` cover the wallpaper.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const at = (name) => fileURLToPath(new URL(`../../${name}`, import.meta.url));
const COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\(\s*\d[\d.,\s]*\)/g;
/** The site's oranges keep their colour in every theme. */
const BRAND = new Set(["ed7d31", "d05126", "b55829", "e09532"]);

/* ---------- colour maths ---------- */
const parse = (c) => {
  if (c[0] === "#") {
    let h = c.slice(1);
    if (h.length < 5) h = [...h].map((x) => x + x).join("");
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    return { rgb: [r, g, b], a: h.length === 8 ? +(parseInt(h.slice(6), 16) / 255).toFixed(3) : 1 };
  }
  const n = c.match(/[\d.]+/g).map(Number);
  return { rgb: n.slice(0, 3).map(Math.round), a: n[3] ?? 1 };
};
const hex = (rgb) => rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
const spread = (rgb) => Math.max(...rgb) - Math.min(...rgb);
const isDark = (rgb) => Math.max(...rgb) < 88 && spread(rgb) < 24;
const lum = (rgb) => {
  const f = rgb.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
};
const contrast = (x, y) => (Math.max(lum(x), lum(y)) + 0.05) / (Math.min(lum(x), lum(y)) + 0.05);
const mix = (x, y, k) => x.map((v, i) => Math.round(v + (y[i] - v) * k));
/** Moves a colour toward `pole` until it reads on `on`. */
const reach = (rgb, pole, on, goal) => {
  let out = rgb;
  for (let k = 0; k <= 1 && contrast(out, on) < goal; k += 0.02) out = mix(rgb, pole, k);
  return out;
};
const ramp = (stops, g) => {
  let i = 0;
  while (i < stops.length - 2 && g > stops[i + 1][0]) i++;
  const k = Math.min(1, (g - stops[i][0]) / (stops[i + 1][0] - stops[i][0]));
  return mix(stops[i][1], stops[i + 1][1], k);
};

/* ---------- the themes ---------- */
const THEMES = {
  // Slate layers: wallpaper < panel < card < control < border, each a visible step lighter.
  dark: {
    stops: [[0, [11, 13, 18]], [12, [19, 23, 31]], [17, [23, 28, 37]], [22, [30, 36, 47]], [33, [39, 46, 59]], [50, [54, 63, 79]], [88, [88, 98, 118]]],
    raised: [30, 36, 47],
    floor: 4.6, // no muted text under this contrast on a card
    vars: { "--wall": "rgba(10, 12, 17, 0.84)", "--wall-modal": "rgba(19, 23, 31, 0.93)", "--frame": "181, 88, 41", "--frame-line": "208, 81, 38", "--glow": "0, 0, 0", "--ink-a": 0.6, "--shadow-a": 0.9 },
  },
  gray: {
    stops: [[0, [34, 34, 34]], [12, [42, 42, 42]], [17, [50, 50, 50]], [22, [54, 54, 54]], [33, [66, 66, 66]], [50, [84, 84, 84]], [88, [112, 112, 112]]],
    raised: [54, 54, 54],
    vars: { "--wall": "rgba(38, 38, 38, 0.92)", "--wall-modal": "rgba(50, 50, 50, 0.95)", "--frame": "104, 104, 104", "--frame-line": "104, 104, 104", "--glow": "0, 0, 0", "--ink-a": 0.6, "--shadow-a": 0.8 },
  },
  blue: {
    stops: [[0, [14, 21, 37]], [12, [22, 32, 54]], [17, [27, 39, 65]], [22, [33, 47, 78]], [33, [40, 57, 94]], [50, [55, 75, 116]], [88, [88, 110, 154]]],
    raised: [33, 47, 78],
    vars: { "--wall": "rgba(18, 26, 45, 0.92)", "--wall-modal": "rgba(27, 39, 65, 0.95)", "--frame": "72, 98, 150", "--frame-line": "72, 98, 150", "--glow": "8, 14, 28", "--ink-a": 0.6, "--shadow-a": 0.8 },
  },
};
const themed = (theme, role, rgb) => {
  if (role === "s") return ramp(theme.stops, (rgb[0] + rgb[1] + rgb[2]) / 3);
  if (BRAND.has(hex(rgb))) return rgb;
  const was = contrast(rgb, [22, 22, 22]);
  return was < 3.5 ? rgb : reach(rgb, [255, 255, 255], theme.raised, Math.max(theme.floor ?? 0, Math.min(4.6, was)));
};

/* ---------- styles.css ---------- */
const used = new Map(); // "--s-111111" -> { role, rgb }
const varFor = (role, { rgb, a }) => {
  const name = `--${role}-${hex(rgb)}`;
  return a === 1 ? `rgb(var(${name}))` : `rgba(var(${name}), ${a})`;
};
const kindOf = (prop) => {
  if (prop.startsWith("--")) {
    if (/shadow|font|parchment|rarity|accent|portrait|wall|calc-kind$|^--[st]-/.test(prop)) return null;
    if (/ink|text/.test(prop)) return "color";
    if (/border|line/.test(prop)) return "border";
    return /bg|panel/.test(prop) ? "background" : null;
  }
  if (/^(color|fill|caret-color)$/.test(prop)) return "color";
  if (/^(border|outline|stroke|text-decoration|column-rule)/.test(prop) && !/radius|width|style|image|spacing/.test(prop)) return "border";
  if (/^background(-color|-image)?$/.test(prop)) return "background";
  if (/^(box|text)-shadow$/.test(prop)) return "shadow";
  return null;
};
const swap = (kind, text, filled) => {
  const c = parse(text);
  const black = Math.max(...c.rgb) === 0;
  if (kind === "shadow") return Math.max(...c.rgb) < 24 && c.a < 1 ? `rgba(0, 0, 0, calc(${c.a} * var(--shadow-a)))` : text;
  if (c.a === 0) return text;
  if (kind === "color") {
    if (filled || lum(c.rgb) < 0.1) return text; // on a fill, or dark text on a light card
    const changes = Object.values(THEMES).some((theme) => hex(themed(theme, "t", c.rgb)) !== hex(c.rgb));
    return changes ? varFor("t", c) : text;
  }
  if (isDark(c.rgb)) {
    if (black && c.a < 0.85) return `rgba(0, 0, 0, calc(${c.a} * var(--ink-a)))`;
    return c.a < 0.15 ? text : varFor("s", c);
  }
  return text;
};
const FILL = /background(?:-color)?\s*:[^;]*?(#[0-9a-fA-F]{3,8}\b|rgba?\(\s*\d[\d.,\s]*\)|var\(--(?:accent|parchment|team-card|calc-kind|tier-color|rarity)[\w-]*\))/;
const isFilled = (body) => {
  const m = body.match(FILL);
  if (!m) return false;
  if (m[1].startsWith("var")) return true;
  const c = parse(m[1]);
  return c.a > 0.6 && !isDark(c.rgb);
};
const convert = (css) =>
  css.replace(/([^{};]*)\{([^{}]*)\}/g, (all, selector, body) => {
    if (/data-theme|data-swatch|@font-face/.test(selector)) return all;
    const filled = isFilled(body);
    const out = body.replace(/(\/\*[\s\S]*?\*\/)|((?:^|[;\s])((?:--)?[a-z][\w-]*)\s*:\s*)([^;{}]+)/g, (decl, comment, head, prop, value) => {
      if (comment) return decl;
      const kind = kindOf(prop);
      if (!kind) return decl;
      return head + value.split(/(url\([^)]*\)|\/\*[\s\S]*?\*\/)/).map((part, i) => (i % 2 ? part : part.replace(COLOR, (c) => swap(kind, c, filled)))).join("");
    });
    return `${selector}{${out}}`;
  });

const source = readFileSync(at("styles.css"), "utf8");
const css = convert(source);
if (css !== source) writeFileSync(at("styles.css"), css);

/* ---------- themes.css ---------- */
const html = readFileSync(at("index.html"), "utf8") + readFileSync(at("app.js"), "utf8") + readFileSync(at("tracker.js"), "utf8");
for (const [, role, code] of (css + html).matchAll(/var\(--([st])-([0-9a-f]{6})\)/g)) used.set(`--${role}-${code}`, { role, rgb: parse(`#${code}`).rgb });
const names = [...used.keys()].sort();
const block = (selector, value, extra) =>
  `${selector} {\n${Object.entries(extra).map(([k, v]) => `  ${k}: ${v};\n`).join("")}${names.map((n) => `  ${n}: ${value(used.get(n)).join(", ")};\n`).join("")}}\n`;
let out = "/* Generated by `npm run theme` (scripts/theme/build.mjs). Do not edit. */\n";
for (const [name, theme] of Object.entries(THEMES)) {
  out += "\n" + block(name === "dark" ? ":root" : `:root[data-theme="${name}"]`, (u) => themed(theme, u.role, u.rgb), theme.vars);
}
writeFileSync(at("themes.css"), out);
console.log(`themes.css: ${names.length} colours, ${Object.keys(THEMES).length} themes`);
