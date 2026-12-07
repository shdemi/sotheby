---
name: media-fetch
description: Fetch original-resolution (Full HD / orig) images from X (Twitter) or BiliBili posts into `images/media_fetch/<patch>/` for Reverse: 1999 timeline event overviews. Use whenever the user provides X/Twitter or BiliBili post URLs alongside a patch version (1.0 - 4.1) to download event overview images.
---

# Media Fetch (Timeline Event Overviews)

Use `scripts/events/fetch-media.mjs` to download all images from X (Twitter) or BiliBili posts at their highest original resolution (`?name=orig` on X, stripped `@...` resize suffix on BiliBili `hdslb.com`) directly into `images/media_fetch/<patch>/`.

## Usage

```powershell
node scripts/events/fetch-media.mjs --patch <version> <url1> [url2 ...]
```

Common options:
- `--patch, -p <ver>`: Target subfolder under `images/media_fetch/<ver>/` (e.g., `1.0` through `4.1`). Created automatically if missing.
- `--prefix <name>`: Custom filename prefix (default: `<platform>_<postId>`).
- `--slice <px>`: Automatically slice tall images (e.g. BiliBili long infographics) into vertical chunks of `<px>` height inside a per-image subfolder `<imageName>/p01.jpg`, `p02.jpg`, ... (default: `2500`; pass `--no-slice` or `--slice 0` to keep uncut).
- `--keep-original`: Keep the uncut tall image alongside its `_p01`, `_p02`, ... slices.
- `--slice-dir <dir>`: Slice existing tall images in `<dir>` without re-downloading.
- `--include-quote`: Also download images from a quoted tweet on X.
- `--dry-run`: Resolve and print Full HD image URLs without downloading.
- `--out, -o <dir>`: Override output folder.

## Rules

1. Always run with network access (if sandbox blocks network, retry with `BypassSandbox: true`).
2. Keep the original image format and resolution — do not compress or downscale.
3. If the user provides multiple links for the same patch, pass all URLs in one command (or run sequentially for different patches).
4. After running, report the saved filenames, resolutions (`WxH`), and target folder path back to the user.
5. If a BiliBili post hits anti-bot risk control (`-352`) and returns 0 images, inform the user (setting `BILIBILI_COOKIE` env var or providing the direct image/post page can help).
