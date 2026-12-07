---
name: timeline-event-post
description: Fetch a single Reverse: 1999 event announcement post from X (Twitter) or BiliBili, download its original Full HD banner (1st image) into `images/events/`, auto-link it to the matching event in `content/patch_overviews/<patch>.json` (separating Global `banner` from CN `bannerCn`), and publish via `npm run sync`. Use whenever the user sends a single-event X or BiliBili post URL to update an event's HD image or info on the timeline.
---

# Timeline Single Event Post Pipeline

Runs purely in Node.js (**0 AI tokens**) for maximum speed and minimal token usage.

## Steps

1. **Fetch HD banner & auto-match** (0 AI tokens):
   ```powershell
   node scripts/events/fetch-event-post.mjs <url>
   ```
   - Auto-detects patch version (`#Reverse1999Ver4.0`, `#重返未来4.1版本`), server (`global` vs `cn`), event title, and dates.
   - Downloads the **1st image** at full original resolution (`?name=orig` on X / stripped `@...` on BiliBili) directly into `images/events/v<ver>_<gl|cn>_<slug>.<ext>`.
   - Writes to separate fields so Global and CN never overwrite each other's artwork:
     - Global post (`Reverse1999_GL` / `--server global`) -> `banner` (shown on Global timeline)
     - CN post (BiliBili / `--server cn`) -> `bannerCn` (shown on CN timeline, and used as fallback on Global predicted timeline until a Global post replaces `banner`)

2. **If auto-match is uncertain**:
   - Inspect only the `Top candidates` printed by the script (do not read the whole JSON file!) and re-run:
     ```powershell
     node scripts/events/fetch-event-post.mjs <url> --match "<exact event title>"
     ```
   - Or if it is a brand-new event not yet in `content/patch_overviews/<patch>.json`:
     ```powershell
     node scripts/events/fetch-event-post.mjs <url> --add
     ```

3. **Publish to `data/events.json`**:
   ```powershell
   npm run sync
   ```
