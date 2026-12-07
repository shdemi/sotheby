#!/usr/bin/env node
/**
 * Extract structured Reverse: 1999 patch overview info & dates from
 * `images/media_fetch/<patch>/` using Gemini Vision API, writing directly to
 * `content/patch_overviews/<patch>.json` in the standard schema consumed by
 * `scripts/sync/derive/events.mjs` (`npm run sync`).
 *
 * Note:
 *   - Does NOT crop banners from overview infographics (banner art comes from
 *     dedicated single-event HD posts via `scripts/events/fetch-event-post.mjs`).
 *   - Preserves any existing `banner` paths already recorded in
 *     `content/patch_overviews/<patch>.json`.
 *   - When `--server cn` is used (future patch not yet on Global), `events.mjs`
 *     automatically projects Global events with `predicted: true` (+84 days).
 *
 * Usage:
 *   node scripts/events/extract-events.mjs --patch 4.1 --server cn --year 2026
 *   node scripts/events/extract-events.mjs --patch 1.2 --server global --year 2023
 *   node scripts/events/extract-events.mjs --patch 4.1 --model gemini-3.5-flash-lite
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const MEDIA_FETCH_ROOT = path.join(ROOT, "images", "media_fetch");
const OVERVIEWS_DIR = path.join(ROOT, "content", "patch_overviews");

const DEFAULT_MODEL = "gemini-3.5-flash";

/* ------------------------------------------------------------------ *
 * .env loader & CLI parsing
 * ------------------------------------------------------------------ */

function loadDotEnv() {
  const envPath = path.join(ROOT, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

function parseArgs(argv) {
  const opts = {
    patch: null,
    server: "auto",
    year: null,
    title: null,
    model: DEFAULT_MODEL,
    concurrency: 3,
    out: null,
    only: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--patch" || a === "-p") opts.patch = argv[++i];
    else if (a === "--server" || a === "-s") opts.server = (argv[++i] || "auto").toLowerCase();
    else if (a === "--year" || a === "-y") opts.year = Number(argv[++i]) || null;
    else if (a === "--title" || a === "-t") opts.title = argv[++i];
    else if (a === "--model" || a === "-m") opts.model = argv[++i];
    else if (a === "--concurrency" || a === "-c") opts.concurrency = Math.max(1, Number(argv[++i]) || 3);
    else if (a === "--out" || a === "-o") opts.out = argv[++i];
    else if (a === "--only") opts.only = argv[++i];
    else if (a === "--help" || a === "-h") {
      printHelp();
      process.exit(0);
    } else {
      console.error(`Unknown option: ${a}`);
      process.exit(1);
    }
  }

  if (!opts.patch) {
    printHelp();
    process.exit(1);
  }
  return opts;
}

function printHelp() {
  console.log(`Usage:
  node scripts/events/extract-events.mjs --patch <version> [options]

Options:
  --patch, -p <ver>        Patch folder under images/media_fetch/<ver>/ (required)
  --server, -s <cn|global> Server tag (default: auto-detected; 'cn' auto-generates predicted Global +84d on sync)
  --year, -y <YYYY>        Base year for MM/DD dates (default: current year)
  --title, -t <text>       Patch title override
  --model, -m <name>       Gemini model (default: ${DEFAULT_MODEL}; e.g. gemini-3.5-flash-lite)
  --concurrency, -c <n>    Parallel Gemini API requests (default: 3)
  --out, -o <path>         Custom output JSON path (default: content/patch_overviews/<patch>.json)
  --only <substr>          Only process batches whose name contains <substr>
  --help, -h               Show this help`);
}

/* ------------------------------------------------------------------ *
 * Discover image batches in images/media_fetch/<patch>/
 * ------------------------------------------------------------------ */

function discoverBatches(patchDir) {
  const batches = [];
  const entries = fs.readdirSync(patchDir, { withFileTypes: true });

  // 1. Sliced subfolders (each tall infographic is one cohesive batch)
  const subdirs = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith("_"))
    .map((e) => e.name)
    .sort();

  for (const dirName of subdirs) {
    const fullSub = path.join(patchDir, dirName);
    const imgs = fs
      .readdirSync(fullSub, { withFileTypes: true })
      .filter((e) => e.isFile() && /\.(jpg|jpeg|png|webp)$/i.test(e.name))
      .map((e) => `${dirName}/${e.name}`)
      .sort();
    if (imgs.length) {
      batches.push({ name: dirName, files: imgs });
    }
  }

  // 2. Standalone images in root of patchDir (group by post prefix, max 4 per batch)
  const rootFiles = entries
    .filter((e) => e.isFile() && /\.(jpg|jpeg|png|webp)$/i.test(e.name))
    .map((e) => e.name)
    .sort();

  if (rootFiles.length) {
    const byPrefix = new Map();
    for (const f of rootFiles) {
      const m = f.match(/^([a-z]+_\d+)_/i);
      const key = m ? m[1] : "misc";
      if (!byPrefix.has(key)) byPrefix.set(key, []);
      byPrefix.get(key).push(f);
    }
    for (const [key, files] of byPrefix) {
      for (let i = 0; i < files.length; i += 4) {
        const chunk = files.slice(i, i + 4);
        batches.push({
          name: files.length > 4 ? `${key}_part${Math.floor(i / 4) + 1}` : key,
          files: chunk,
        });
      }
    }
  }

  return batches;
}

function guessServer(batches) {
  const allNames = batches.flatMap((b) => b.files).join(" ");
  if (/\bbili_/i.test(allNames)) return "cn";
  if (/\bx_/i.test(allNames)) return "global";
  return "global";
}

function mimeFromExt(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  return "image/jpeg";
}

function normKey(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .trim();
}

/* ------------------------------------------------------------------ *
 * Gemini Vision API call with Structured Output (4.0.json schema)
 * ------------------------------------------------------------------ */

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    patchTitle: {
      type: "STRING",
      description: "Main patch/version title if visible in this batch, otherwise empty string.",
    },
    events: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          category: {
            type: "STRING",
            enum: [
              "Version Event",
              "Character Story",
              "Anecdote",
              "Side Event",
              "Time-Limited",
              "Warm Up",
              "Sign-In",
              "Event Rerun",
            ],
          },
          title: {
            type: "STRING",
            description: "English event title (translate cleanly from Chinese if source is CN).",
          },
          subtitle: {
            type: "STRING",
            description: "Short subtitle/type tag (e.g. 'Main Event', 'Character Story', '14-Day Sign-In'), or empty string.",
          },
          nameZh: {
            type: "STRING",
            description: "Original Chinese event name if present in the image, otherwise empty string.",
          },
          start: {
            type: "STRING",
            description: "Start date in YYYY-MM-DD format, or empty string if unspecified.",
          },
          end: {
            type: "STRING",
            description: "End date in YYYY-MM-DD format, or empty string if permanent or unspecified.",
          },
          duration_text: {
            type: "STRING",
            description: "Raw date/time string as shown in the image (include multiple phases if any).",
          },
          eligibility: {
            type: "STRING",
            description: "Unlock condition if shown, otherwise empty string.",
          },
          description: {
            type: "STRING",
            description: "Concise 1-2 sentence English description of the event gameplay/objective.",
          },
          rewards: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                item: { type: "STRING" },
                count: { type: "STRING", description: "Amount as string if specified, otherwise empty string." },
              },
              required: ["item", "count"],
            },
          },
        },
        required: [
          "category",
          "title",
          "subtitle",
          "nameZh",
          "start",
          "end",
          "duration_text",
          "eligibility",
          "description",
          "rewards",
        ],
      },
    },
  },
  required: ["patchTitle", "events"],
};

async function callGeminiBatch({ apiKey, model, patch, server, baseYear, patchDir, batch }) {
  const parts = [
    {
      text: `You are extracting Reverse: 1999 timeline events from Version ${patch} (${server.toUpperCase()} server) official content overview images.

Rules:
1. Extract EVERY distinct playable event, character story, anecdote, sign-in campaign, side event, time-limited mode, event rerun, garment/wilderness shop, or roar jukebox pass shown in these images.
2. Skip pure character summon banners (gacha banners are tracked separately in banners.json) and skip pure decorative cover/collage images with no event details.
3. Images in this batch may be consecutive vertical slices (p01, p02, ...) with ~800px overlap. Merge split or overlapping details for the same event into ONE entry — never duplicate events seen in the overlap.
4. For dates: the patch launches in year ${baseYear}. Convert dates like "11/5 10:00 ~ 12/7 4:59" into YYYY-MM-DD ("${baseYear}-11-05" to "${baseYear}-12-07"). If the end month is earlier than the start month (e.g. 12/7 to 1/15), increment the end year to ${baseYear + 1}. If multiple phases exist, use the earliest start and latest end, and keep the full schedule in duration_text.
5. Keep descriptions concise and accurate in English.`,
    },
  ];

  for (const relFile of batch.files) {
    const absPath = path.join(patchDir, relFile);
    const data = fs.readFileSync(absPath).toString("base64");
    parts.push({ text: `Image: "${relFile}"` });
    parts.push({
      inlineData: {
        mimeType: mimeFromExt(absPath),
        data,
      },
    });
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const body = JSON.stringify({
    contents: [{ role: "user", parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json",
      responseSchema: RESPONSE_SCHEMA,
    },
  });

  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      const text = await res.text();
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
        const waitMs = attempt * 3000;
        console.warn(`  [${batch.name}] ${lastErr.message} — retrying in ${waitMs / 1000}s...`);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
      }
      const json = JSON.parse(text);
      const outText = json.candidates?.[0]?.content?.parts?.find((p) => typeof p.text === "string")?.text;
      if (!outText) {
        throw new Error(`Empty candidate response for ${batch.name}`);
      }
      const parsed = JSON.parse(outText);
      return {
        patchTitle: parsed.patchTitle || "",
        events: Array.isArray(parsed.events) ? parsed.events : [],
        usage: json.usageMetadata || {},
      };
    } catch (err) {
      lastErr = err;
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, attempt * 2000));
      }
    }
  }
  throw lastErr;
}

/* ------------------------------------------------------------------ *
 * Main runner
 * ------------------------------------------------------------------ */

async function main() {
  loadDotEnv();
  const opts = parseArgs(process.argv.slice(2));
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY in .env or environment.");
  }

  const patchDir = path.join(MEDIA_FETCH_ROOT, opts.patch);
  if (!fs.existsSync(patchDir)) {
    throw new Error(`Patch folder not found: ${patchDir}`);
  }

  let batches = discoverBatches(patchDir);
  if (opts.only) {
    batches = batches.filter((b) => b.name.toLowerCase().includes(opts.only.toLowerCase()));
  }
  if (!batches.length) {
    throw new Error(`No image batches found in ${patchDir}`);
  }

  const server = opts.server === "auto" ? guessServer(batches) : opts.server;
  const baseYear = opts.year || new Date().getFullYear();

  console.log(
    `Extracting Patch ${opts.patch} (${server.toUpperCase()}, year ${baseYear}) via ${opts.model} — ${batches.length} batch(es)...\n`
  );

  const results = new Array(batches.length);
  let cursor = 0;

  async function worker() {
    while (cursor < batches.length) {
      const idx = cursor++;
      const batch = batches[idx];
      const t0 = Date.now();
      console.log(`  [Start] ${batch.name} (${batch.files.length} image(s))`);
      const res = await callGeminiBatch({
        apiKey,
        model: opts.model,
        patch: opts.patch,
        server,
        baseYear,
        patchDir,
        batch,
      });
      const dt = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(
        `  [Done]  ${batch.name} -> ${res.events.length} event(s) in ${dt}s (tokens: in=${res.usage.promptTokenCount || "?"}, out=${res.usage.candidatesTokenCount || "?"})`
      );
      results[idx] = { batch, ...res };
    }
  }

  await Promise.all(Array.from({ length: Math.min(opts.concurrency, batches.length) }, worker));

  const outPath = opts.out
    ? path.resolve(ROOT, opts.out)
    : path.join(OVERVIEWS_DIR, `${opts.patch}.json`);

  // Preserve any existing banner / bannerCn assignments if re-extracting an existing patch overview
  const existingBanners = new Map();
  if (fs.existsSync(outPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(outPath, "utf8"));
      for (const ev of prev.events || []) {
        if (!ev.banner && !ev.bannerCn) continue;
        const entry = { banner: ev.banner || "", bannerCn: ev.bannerCn || "" };
        if (ev.title) existingBanners.set(normKey(ev.title), entry);
        if (ev.nameZh) existingBanners.set(normKey(ev.nameZh), entry);
      }
    } catch {
      // ignore malformed previous file
    }
  }

  let detectedTitle = opts.title || "";
  const seen = new Set();
  const events = [];

  for (const r of results) {
    if (!detectedTitle && r.patchTitle) detectedTitle = r.patchTitle;
    for (const ev of r.events) {
      const dedupeKey = `${ev.category}|${normKey(ev.title || ev.nameZh)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const rewards = (ev.rewards || [])
        .filter((rw) => rw && rw.item)
        .map((rw) => {
          const num = Number(rw.count);
          return {
            item: rw.item,
            count: rw.count && Number.isFinite(num) ? num : rw.count || null,
          };
        });

      const preserved =
        existingBanners.get(normKey(ev.title)) || existingBanners.get(normKey(ev.nameZh)) || null;

      const item = {
        category: ev.category,
        title: ev.title,
        ...(ev.subtitle ? { subtitle: ev.subtitle } : {}),
        ...(ev.nameZh ? { nameZh: ev.nameZh } : {}),
        start: ev.start || "",
        end: ev.end || null,
        duration_text: ev.duration_text || "",
        ...(ev.eligibility ? { eligibility: ev.eligibility } : {}),
        description: ev.description || "",
        ...(preserved?.banner ? { banner: preserved.banner } : {}),
        ...(preserved?.bannerCn ? { bannerCn: preserved.bannerCn } : {}),
        rewards,
      };
      events.push(item);
    }
  }

  const doc = {
    version: opts.patch,
    title: detectedTitle || `Version ${opts.patch}`,
    server,
    extractedAt: new Date().toISOString(),
    events,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(doc, null, 2) + "\n", "utf8");

  const relOut = path.relative(ROOT, outPath).replace(/\\/g, "/");
  console.log(`\nDone! Wrote ${events.length} event(s) directly to ${relOut}`);
  if (server === "cn") {
    console.log(
      `Note: server="cn" — run \`npm run sync\` to publish CN events + auto-projected Global predicted (+84d) events.`
    );
  } else {
    console.log(`Run \`npm run sync\` to publish to data/events.json.`);
  }
}

main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
