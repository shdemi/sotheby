---
name: timeline-overview
description: Fetch & extract Reverse: 1999 Patch Content Overview posts (X/Twitter or BiliBili) directly into `content/patch_overviews/<patch>.json` using the external Gemini API key (0 Antigravity quota), then sync to `data/events.json` with automatic CN -> Global predicted (+84 days) projection. Use whenever the user sends a patch overview link (multi-image summary of a whole version) with a patch number.
---

# Timeline Patch Overview Pipeline

Extracts **event info & dates** from full Patch Content Overview posts (X or BiliBili) directly into `content/patch_overviews/<patch>.json` without cropping low-res thumbnails from the overview images.

## Steps

1. **Fetch & slice overview images** into `images/media_fetch/<patch>/` (git-ignored):
   ```powershell
   node scripts/events/fetch-media.mjs --patch <ver> <url1> [url2 ...]
   ```
   - Tall BiliBili infographics (> 2500 px) are automatically sliced into 2500 px chunks with 800 px overlap inside per-image subfolders.

2. **Extract structured JSON directly into `content/patch_overviews/<patch>.json`** (external `GEMINI_API_KEY` in `.env` — **0 Antigravity tokens**):
   ```powershell
   node scripts/events/extract-events.mjs --patch <ver> --server <cn|global> --year <YYYY>
   ```
   - Preserves any existing `banner` (Global) and `bannerCn` (CN) links already saved in `content/patch_overviews/<patch>.json`.
   - **Never** read overview images into the main agent context; always run `extract-events.mjs`.

3. **Publish to `data/events.json`**:
   ```powershell
   npm run sync
   ```

## Future Patch (`predicted`) Rule
- For a **future CN patch** (ahead of Global), set `--server cn`.
- `scripts/sync/derive/events.mjs` automatically publishes:
  1. CN timeline entries (`server: "cn"`, `predicted: false`), using `bannerCn || banner`.
  2. Projected Global entries (`server: "global"`, `predicted: true`, `lagDays: 84`, `start = cnStart + 84d`, `end = cnEnd + 84d`, keeping `cnStart`/`cnEnd`), using `banner || bannerCn`.
- When Global officially launches that patch later, re-run with `--server global` (using the Global overview post) + `npm run sync` to replace predicted dates with official Global dates while preserving existing `bannerCn`.
