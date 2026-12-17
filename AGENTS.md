# AGENTS.md

Instructions for AI agents (and humans) working on **Sotheby's Mansion**.
Read this file first. It supersedes the old `README.md` (deleted 2026-11-06).

Owner language: Vietnamese. Codebase language: English. UI locales: `en`, `cn`, `vi`.

---

## 0. What this project is

A static resource hub for the game *Reverse: 1999*: **one page with 23 modals**
(`index.html` + `app.js`, ~13,960 lines) plus three Vercel functions: promo codes (§12),
share cards and share pages (§13).

| Feature | How it ships today |
|---|---|
| Suitcase (mainboard + settings) | the page itself |
| Team Building | modal |
| Rotations | modal |
| InfoBook | modal |
| Planner (Calculator + Character plan + stamina route + event shop) | modal (§14, §15) |
| Stages | data generated in `data/stages/`, UI missing (the Planner's `farm.json` is the one exception) |
| Timeline | no data yet |
| Share card / share page | `/api/og` PNG + `/sim` shell (§13) |

The multi-route rebuild (hub + `#/suitcase`, `#/teams`, …) was **cancelled on 2026-11-09**.
The single page is the shipped design: there is no `src/` layer, no `styles/` split and no
data manifest. Do not start that refactor unless the owner asks for it again.

---

## 1. Non-negotiables

1. **`data/` is machine-generated. Never hand-edit it.** If a value is wrong, fix the
   generator in `scripts/sync/`, then re-run it.
2. **`content/` is human-authored** (build guides, rotations, team archetypes, UI strings,
   translations). This is the only place a human edits data by hand.
3. **Only three data sources are allowed:**
   - `githubfetch/St-Pavlov-Foundation/re1999-data-global-main` (global server)
   - `githubfetch/St-Pavlov-Foundation/re1999-data-main` (CN server)
   - the community **banner history sheet** (§15), read through a committed snapshot only
     (`data/banner_history.json`): `npm run sync:banners` fetches, the generator joins it
   Images come from a fourth source, assets only:
   - `githubfetch/Myssal/Reverse-1999-CN-Asset`
   The Fandom wiki (`reverse1999.fandom.com`, read-only) is the **one** allowed runtime
   source, and only for promotional codes (§12). It never feeds `data/` other than
   `data/promo_codes.json`. The banner sheet never feeds the app at runtime either — its
   snapshot is a committed file, so `npm run sync` stays offline.
   **One exception:** no game table carries stage *drop rates*, so `data/stages/farm.json`
   takes them from the local Kornblume checkout (§14, "The drop table"). It is still
   machine-generated — `scripts/sync/derive/farm.mjs` writes it and
   `maps/kornblume-names.json` is the frozen rename table — so the "never hand-edit `data/`"
   rule is intact.
4. **No Kornblume.** It was a third-party data + image source; it is being removed. The
   only surviving input is the stage drop table above: the numbers do not exist in
   St-Pavlov, and they do not drift often enough to matter.
5. **No hand-numbered IDs.** Every object keyed by an id must use the **game id** from
   St-Pavlov (see §5 for the psychube re-key).
6. **Never scan the big folders** (`githubfetch/**`, `ignore/**`, `images/**` recursively in
   bulk). A single recursive read can blow up context. Query specific tables.
7. **`sources`/raw checkouts are not committed.** See §2.
8. Do not delete `content/` material because it "isn't in the game data" — it is editorial
   by design.
9. **Every commit message follows `Area(type): Description`**, commits made by Claude or any
   other agent included. See §9, "Commit messages".

---

## 2. Local source checkouts (not committed)

These live under `githubfetch/` locally and are git-ignored. Do not commit them.
Do not assume CI has them; CI must clone/download them itself.

```
githubfetch/
  St-Pavlov-Foundation/
    re1999-data-global-main/     # global server tables + languages
      data/json/*.json           # 1,846 tables
      data/configs/language/*.json   # en, zh, tw, jp, kr, de, fr, thai, server_*
      data/lua/**, data/meta.json
    re1999-data-main/            # CN server tables (content ahead of global)
      data/json/*.json           # 2,008 tables
      data/configs/language/*.json   # ALL EMPTY (2 bytes) -- do not read text from here
      data/meta.json
  Myssal/
    Reverse-1999-CN-Asset/       # IMAGES ONLY (no game data tables)
      singlebg/**                # icons, backgrounds, item art
      roles/**, live2d/**        # character art
      mappings/ArcanistMap.json  # aggregated character + skin mapping
      mappings/GeneralMap.json
      mappings/StorySpriteMap.json
```

Version stamps (from `data/meta.json`):

- global: `111.0.1077`
- CN: `113.0.1421`

**Rule:** numbers/tables come from St-Pavlov (global and/or CN). Text comes from
**global's** `language_*.json` even for CN-only content, because the CN repo has no text.
Images come from Myssal only.

Anything CN-only (present in CN, absent in global) is what the app calls **Future Sight**.

---

## 3. Data provenance map

Three classes. Class C is not "data" in the pipeline sense — it is content.

### Class A — fully derivable from St-Pavlov (no manual input)

| Output | Source table(s) | Notes |
|---|---|---|
| `characters_by_rarity.json` | `character.json → rare` | 134 global / 140 CN |
| `characters_by_afflatus.json` | `character.json → career` | see caveat below |
| `character_profiles.json` | `character.json → dmgType`, `character_battle_tag.json` | `dmgType`: 1=Reality, 2=Mental; `battleTag` is `101#117#122` → needs a role map |
| `character_skills.json` | `character.json`, `character_rank_replace.json`, `skill.json`, `skill_effect.json`, `skill_passive_level.json`, `skill_ex_level.json`, `fight_device.json` + global `language_*` | **derived**: 139 characters; device heroes take stances/specials from `fight_device`; CN-only English + all Vietnamese live in `content/translations/skills.json` |
| `characters_mats_required.json` | `character_rank.json`, `character_talent.json`, `talent_style_cost.json`, `item.json` + global `language_*` | **mixed**: `insight`/`resonance`/`frequency` derived; `stats`/`euphoria`/`mastery` come from `content/progression_costs.json` |
| `pattern_costs.json` | `talent_style_cost.json` + `item.json` + global `language_*` | **derived**: one bill per (arcanist, resonance pattern) — the same rows `characters_mats_required.frequency[]` carries, keyed by pattern name so the Planner's frequency picker can price a pick |
| `progression_levels.json` | `character_cosume.json` | **derived**: what one level costs in Dust (`2#5`) + Sharpodonty (`2#3`), 10 groups by rarity set + insight, 410 rows; the `level` column is cumulative over the four insight tiers, so the band offset is the only translation (§14) |
| `items.json` | `item.json` (`isShow === 1`), `currency.json`, `item_use.json` (category) + global `language_*` | **derived**: 425 entries keyed by game id; `subType` → category label; Vietnamese + the editorial `source` live in `content/translations/items.json` |
| `item_formulas.json` | `formula.json` (`produce`, `costMaterial`, `costScore`) | key = produced item id; inputs are `costMaterial` + `costScore` |
| `psychube_id.json` | `equip.json` | key = `equip.id` (see §5) |
| `psychubes_data.json` | `equip.json` + global `language_*` (and equip effect tables, to verify) | |
| `character_euphorias.json` | `character_destiny.json`, `character_destiny_facets.json`, `character_destiny_facets_consume.json`, `destiny_facets_ex_level.json` + global `language_*` | **derived**: 47 characters / 57 trees; there is no table named "euphoria" - `destiny` is the internal name. CN-only trees are included (union of both servers); their English lives in `content/translations/euphorias.json` |
| `skill_glossary.json` | skill/buff effect tables + global `language_*` | |
| `name_map.json` | `character.json` + `language_en.json` + `language_zh.json` | EN↔CN name pairs |
| `global_name_transfer.json` | `character.json → nameEng` + the canonical roster name | maps the game's own English label → canonical key whenever they differ |
| `ArcanistMap.json` | `character.json`, `skin.json` (global + CN) + global `language_*` | **derived**: 139 entries / 431 skins, ascending by game id; one entry per canonical name (CN APPLe `3999` folds into `3028`); the dummy `9998` and the Myssal-only URL fields are not emitted (§4) |
| `future_sight.json` | `diff(CN, global)` on characters, equips, skins, destiny | **verified**: 6 CN-only characters + 10 psychubes |
| `code_reward_index.json` | `power_item.json` + `equip.json` (`rare <= 3`) + global `language_*` | **derived**: the reward names the Codes tab cannot resolve through `items.json` (stamina candy, EXP-fodder psychubes like Enlighten II/III). Keyed by lowercased name; art copied to `images/code_items/` |
| `stages/*.json` | `chapter.json`, `episode.json`, `battle.json`, `monster*.json`, `tower_permanent_episode.json`, `activity128_*.json` (CN) | already produced by `scripts/build_stages_data.mjs` |
| `stages/farm.json` | **not St-Pavlov** — the local Kornblume checkout's `stages<major>_<minor>_greedy.json` (§1.3 exception, §15) | **derived**: 105 stages (Story / Hard / Resource / Insight) with the expected yield of one run per material, as a ratio. Kornblume's names are resolved through `maps/kornblume-names.json`; an unresolvable drop is a hard error. Order is Kornblume's (the game's), the app sorts by its own layers |
| `event_shop.json` | `activity107` + `activity` + `language_prefab` + `item`/`currency`/`equip`/`skin`/`character`/`block_package` + global `language_*` | **derived**: the event shops the client ships, with per-slot name/icon/price/cap for the Planner (§14). Patch-invariant: the shop is keyed by `activityId`, the patch by `activityId / 100` |
| `banners.json` | `data/banner_history.json` (the frozen sheet snapshot) + `summon_pool` + `character.json` + global `language_*` | **derived**: 406 banner rows (199 global + 199 CN + 8 CN runs predicted for Global at a measured 84-day lag). Every row keeps its sheet facts (version, dates, type, rate-up label) and gains the server's pool rule from `summon_pool`; see §15 |
| `gacha_rules.json` | `item.json` / `currency.json` (art) + `summon_pool` rates + `calculator.xlsx` (the ledger) | **mixed**: the rates and the 6★ curve are read from `sources`; `portraitCopies`, `dropsPerUnilog`, the per-banner-kind rule table and the `income` ledger are hand-declared in `scripts/sync/maps/gacha.json` / `calc-income.json` (§15) |

`characters_by_afflatus` caveat: `career` is the primary afflatus key
(3=Plant, 4=Beast, 5=Spirit, 6=Intellect, 101=hybrid `Mineral_Star`), but current
hand data disagrees for ~2 entries (`Necrologist`, `The Fool`) and `career` 1/2 mix
Mineral/Spirit and Star/Spirit. **Maintain an explicit override list in
`scripts/sync/maps/afflatus.json` and verify those entries.**

### Class B — derivable but needs a small hand-written mapping table

Keep these maps in `scripts/sync/maps/`.

| Output | Needs |
|---|---|
| `character_profiles.roleTags` | `battleTag` id → label (`101`, `117`, `122`, …) → "DPS"/"Support"/"Heal" (EN + CN + VI) |
| `characters_by_afflatus` | afflatus overrides (§above) |
| `exclude_character.json` | exclusion policy (currently `["Schneider"]`) |
| `collab_character.json` | collab detection rule (`heroType` / tag / id range) |
| `character_reso_shape.json` / `shape_patterns.json` | shape ↔ pattern list mapping from `resonance.json` |
| `banners.json` | `banner-aliases.json` (sheet name → pool name) and `hero-aliases.json` (sheet spelling → roster name); the CN→Global prediction needs no map — the lag is measured (§15) |
| `gacha_rules.json` | `gacha.json` (the per-banner-kind odds rule table — kinds, pity tracks, free pulls, ten-pull discounts, the first-6★ selector) and `calc-income.json` (the `calculator.xlsx` Pull Calculator ledger: daily/weekly tasks, Limbo, the Bass Counter, the patch payouts, the Roaring Month pass, the Offer of the Month, the daily purchasing ladder) (§15) |
| `character_skills.json` | `skill-extras.json` (Rhiannon's two Bendith cards, Beryl's three emanations, Ms. Stranger's `[A Moth to a Flame]` omni card, Huntsworn Lilya's `Shoot Down`, the four base-kit specials, and 37's / Regulus's Euphoria-gated cards), `skill-badges.json` (card-type overrides), `adaptive.json` (cards whose variants are cast options instead of stance cards: Brume S1, Nautika S2) and `single-rank.json` (heroes whose Conduit incantations ship one rank: The Twins, Hedone) |

### Class C — human-authored content (NOT derivable)

Owned by the project, not the game. Lives in `content/` (moved out of `data/` in Phase 2).

| File | What it is |
|---|---|
| `builds.json` | community build recommendations |
| `rotations.json` | skill rotation plans |
| `guide_skills.json` | skill icon/variant mapping |
| `progressions.json` | progression charts |
| `progression_costs.json` | the hand-authored half of `characters_mats_required.json`: `stats` (level bands), `euphoria`, `mastery` (seeded by `scripts/sync/tools/extract-progression.mjs`) |
| `teams.json` | team presets |
| `i18n.json` | UI strings + VI translations |
| `credits.json` | acknowledgements |
| `skill_glossary.json` | InfoBook glossary terms (editorial tags + popover text) |
| `curation.json` | exclude/collab policy; the pipeline still emits `data/exclude_character.json` and `data/collab_character.json` from it |
| `translations/psychubes.json` | English for CN-only psychubes + every Vietnamese psychube/amplification string |
| `translations/euphorias.json` | English for CN-only Euphoria trees, the editorial `version` of each tree, and every Vietnamese rank description (`vi.ranks`) |
| `translations/skills.json` | English for CN-only skills/insights/portrays + every Vietnamese skill string + the collab weapon charts |
| `translations/items.json` | every Vietnamese item string (description/usage/source) + the editorial `source` prose + English for CN-only items |

`guide_cards.json` and `reso_shape.json` were dropped on 2026-11-06 (never fetched,
byte-identical duplicate). The hand-typed `pattern_costs.json` was dropped the same
day for being unused; the file ships again now, but as **generated** data from
`talent_style_cost` (§3 Class A) — never re-type it.

`euphoria_list.json` was dropped on 2026-11-06: it stored stale effect tags
(“General”, “Pursuit”) instead of the trees' real names, which
`character_euphorias.json` now carries in all five languages.

---

## 4. Asset mapping (Myssal repo)

Verified paths inside `githubfetch/Myssal/Reverse-1999-CN-Asset/`:

| Kind | Path | Key |
|---|---|---|
| Psychube icon | `singlebg/equipment/icon/<equip.id>.png` | game id from `equip.json` |
| Psychube suit/bg | `singlebg/equipment/suit/<equip.id>.png` | game id |
| Psychube default fallback | `singlebg/equip_defaulticon/<equip.icon>.png` | `equip.icon` |
| Item / material | `singlebg/propitem/prop/<item.id>.png` | game id from `item.json` |
| Currency item | `singlebg/currencyitem/<id>.png` | |
| Character head (small) | `singlebg/headicon_small/<skinId>.png` | `skinId` (default = `<charId>01`) |
| Monster head | `singlebg/headicon_monster/<id>.png` | |
| Character signature | `singlebg/signature/<charId>.png` | |
| Skill card art | `singlebg/fight/**` | skill id |

IDs collide across folders (e.g. `620101.png` exists as item, monster and head icon), so
**always namespace by category folder** when caching.

Insight, afflatus and damage-type icons are static UI art; the pipeline ignores them.
Trait/tuning icons are still unverified.

`data/ArcanistMap.json` is generated from St-Pavlov now (see §3). It is the
character/skin identity map the app and the editor read: `character.json` (id, zh
name, `nameEng`, `roleBirthday`) plus `skin.json` (the union of both servers,
global first so its Chinese language keys win over the CN literals). It is sorted
by ascending game id and only carries fields something reads, so the Myssal
mapping file is no longer a data source — only `images/` comes from that repo.

`scripts/sync/assets.mjs` owns the cache (`npm run sync:assets`, `--check` to
report). It copies six groups, each keyed by game id and each driven by a
generated `data/` file (skills by `content/guide_skills.json`) so only showable
art is downloaded:

| Group | Needed | Source | Local path |
|---|---|---|---|
| Items + currencies | 425 | `propitem/prop/`, `currencyitem/` | `images/items/icon/<id>.png` |
| Psychubes | 119 (3 without art) | `equipment/icon/` | `images/psychube_icon/<rarity>/<id>.png` |
| Psychube detail art | 119 | `equip_defaulticon/` (276x228) | `images/equip_defaulticon/<id>.png` |
| Character heads | 431 (8 without art) | `headicon_small/` | `images/headicon_small/<skinId>.png` |
| Skill cards | 456 (7 without art) | `fight/skill/` | `images/skills/<name>.png` |
| Code-reward items | 19 | `propitem/prop/` (power items), `equipment/icon/` (EXP fodder) | `images/code_items/<key>.png` |
| Event shop goods (§14) | 47 | `propitem/prop/`, `currencyitem/`, `equipment/icon/` | `images/items/icon/`, `images/psychube_icon/<rarity>/` |

`images/equip_defaulticon/` is the **detail pane only**: the InfoBook psychube detail
hero (`psychubeDetailArt()` in `app.js`) loads it because it is the wide illustration
the game's own psychube screen shows. The psychube **rail** keeps `p.icon`
(`images/psychube_icon/`), the 180x214 board icon. The folder is flat, keyed by game
id, and refreshed by `npm run sync:assets`; `npm run sync:prune` trims it to the 119
ids `data/psychube_id.json` names.

CN 113.0.1421 landed ahead of the Myssal art sweep (that checkout is already at its
remote HEAD, 2026-09-28), so a few assets had to be added by hand: Perchta's three skill
cards (`31590111/21/31`) and the Euphoria portraits
`images/arcanists/euphoria/3072_2.webp` (Shamane E2) and `3107_1.webp` (Ulrich E1). The
four long-standing skill gaps (Beryl's three crystals and `31460151`) are unrelated.

**Eight head icons were WebP data under a `.png` name** (`305903`, `311304`, `312704`,
`313703`, `313904`, `314404`, `315901`, `315902`). A browser sniffs the bytes, so the app
looked fine; satori trusts the extension, drew nothing and left an **empty portrait box**
on those characters' share cards (Perchta `315901` was the visible one). They are real
PNGs now. `scripts/sync/assets.mjs` copies whatever bytes Myssal ships, so a re-sync can
bring the problem back: `api/_lib/og/assets.mjs` detects the format from the magic number
(PNG/JPEG only — resvg cannot decode WebP) and `npm run sync:verify` asserts that every
`og_index` head icon is a real PNG or JPEG, not merely present.

The oldest head gap is `302902` (a Schneider skin; Schneider is excluded anyway); the
dummy `Machine D III` is gone from the map, so its placeholder head is no longer needed.
The four long-standing skill icons Myssal never shipped are Beryl's three crystal variants
and `31460151`; they are editorial entries in `guide_skills.json` and stay as committed.
Signature art is not copied: nothing in the app reads it.

`scripts/sync/tools/prune-images.mjs` keeps `images/` honest (`npm run sync:prune`,
`--delete` to act). It prunes two things and reports everything else:

- **dead directories** — a folder under `images/` whose path prefix
  (`images/<dir>/`) occurs nowhere in the shipped text. Every image path in the
  codebase names its folder literally and only interpolates the leaf, so such a
  folder cannot be reached. This is what retired `attribute/`, `bossrush/`,
  `fight/`, `headicon_middle/`, `headicon_monster/` and `arcanists/misc/`.
- **stale cache files** — the generated caches (`items`, `psychube_icon`,
  `equip_defaulticon`, `headicon_small`, `skills`, `arcanists/euphoria`,
  `shape_pattern`) are reduced to the set the data names, plus any literal
  reference found in the repo.

It is idempotent (a second run reports zero) and refuses to prune a file that its
own needed set names. `images/dungeon/` is left whole on purpose: `data/stages/*.json`
references it and stage data is unfinished (§10.1), so unused covers stay until
Phase 6. `images/.git/` (a nested checkout) is never touched.

After the first prune `images/` went from 8,251 files / 337.7 MB to 1,801 files /
90.8 MB. `npm run sync:assets --check` reports the same coverage before and after,
which is the invariant: pruning removes only what the data does not name.

---

## 5. Psychube re-key migration (id → game id) — DONE

The old pipeline (`ignore/testCodeChube/compose.py`) composed icons by hand and
**invented sequential ids** (e.g. `6:73`), storing the real id separately as `gameId`.
That is retired.

Rule: **the psychube key is `"<appRarity>:<equip.id>"` using the game id**, where
`appRarity = equip.rare + 1`. The chube once stored as `"6:73"` is now `"6:1579"`.

Facts preserved during the migration:

- `equip.json` (global) has 128 rows; `name_en` is populated on all of them.
- Display name: EN = `language_en[equip.name]`, then `equip.name_en` as the fallback
  (the CN client's `name_en` column is stale for a few rows: `1433` ships as "The
  Unknown Artist" but the global client shows "The Loner"; `1512` "The Carat of A Heart"
  → "The Carat of a Heart"); CN = `language_zh[equip.name]`.
- Icon: `singlebg/equipment/icon/<equip.id>.png`.
- Old `data/psychubes_data.json` has 116 entries; **109 match `equip.json` by `gameId`**.
  The 7 that do not (`1450`, `1451`, `1575`, `1576`, `1577`, `1578`, `1579`) are exactly
  the CN-only psychubes → they belong in `future_sight.Psychube`.
- Rarity 6/5 grouping comes from `equip.rare`; keep the "newest id first" ordering the app
  assumes.
- IDs `999` and `10002` exist in `equip.json` but may not be real psychubes — filter.

Because user saves in `localStorage` (`r1999_psychube_v1`) were keyed by the old
`"<rarity>:<oldId>"`, the scheme change would silently drop every existing collection.
`scripts/sync/legacy/psychube-migration.json` freezes what git held at the switch, and
`data/psychube_key_map.json` ships it to the app. `app.js` calls `migratePsychubeKeys()`
before sanitising state, and merges duplicate targets with `mergePsychubeState()`.
`scripts/sync/tools/migrate-psychubes-legacy.mjs` performed the one-time data + icon rename.

---

## 6. Repo layout

```
/
  index.html                 the app shell (header/footer + all 23 modals)
  app.js                     the whole client app (~13,960 lines)
  styles.css                 all styling (~283 KB, one file)
  themes.css                 GENERATED theme colours (`npm run theme`, scripts/theme/build.mjs, §16.12)
  rotation-export.js         rotation export helper
  rotation-builder.js        visitors build their own rotations in the Rotations board (§16.15)
  rotation-tools.js          share codes, filters, pins, PNG export, compare for rotations (§16.15)
  filters.js                 filter groups as dropdowns (§16.9)
  serve.py                   dev server (HTTP, not file://)
  AGENTS.md                  this file
  vendor/glpk.min.js         glpk.js 4.0.2, verbatim: the farm solver (§14)
  data/                      GENERATED  (committed, never hand-edited)
    _meta.json               { globalVersion, cnVersion, generatedAt, sources[] }
    global_name_transfer.json  name_map.json
    characters_by_rarity.json  characters_by_afflatus.json
    psychube_id.json  psychube_key_map.json  future_sight.json  code_reward_index.json
    characters_mats_required.json  items.json  item_formulas.json
    psychubes_data.json      detail rows; regenerate with `npm run sync`
    character_skills.json  character_euphorias.json  skill_glossary.json
    ArcanistMap.json  promo_codes.json  og_index.json  stages/*.json
    stages/farm.json         the Planner's stage drop table (§14)
    event_shop.json          the Planner's event shops (§14)
    pattern_costs.json  progression_levels.json   the Planner's bills (§14)
    banner_history.json      frozen banner-sheet snapshot (§15) — not generated by `sync`
    banners.json  gacha_rules.json   the Calculator's data (§15)
  api/                       Vercel Node functions
    codes.js                 GET /api/codes + edge cache (§12)
    og.js                    GET /api/og PNG share card (§13)
    sim.js                   GET /sim share page shell (§13)
    _lib/wiki.mjs            the one outbound request
    _lib/parse-codes.mjs     pure wikitext parser (unit-tested)
    _lib/og/*.mjs            card renderer (labels, assets, theme, cards, render, resolve)
    _lib/sim/params.mjs      share payload, title/description, cache key (§13)
  assets/og/*.ttf            TTF fonts satori can load (§13, generated once)
  vercel.json .vercelignore  function config + upload exclusions
  content/                   HAND-AUTHORED (class C)
    builds.json rotations.json teams.json progressions.json
    guide_skills.json skill_glossary.json progression_costs.json
    i18n.json curation.json credits.json translations/
  scripts/
    banners/
      snapshot.mjs           the banner sheet -> data/banner_history.json (`sync:banners`)
    sync/
      config.mjs  util.mjs  sources.mjs
      derive/names.mjs  derive/characters.mjs
      derive/psychubes.mjs  derive/futureSight.mjs
      derive/banners.mjs     sheet rows + summon_pool + CN→Global prediction -> data/banners.json,
                             and the calculator.xlsx ledger -> data/gacha_rules.json (§15)
      derive/ogIndex.mjs     the compact lookup the share cards read
      derive/farm.mjs        data/stages/farm.json, from the Kornblume checkout (§14)
      maps/*.json            hand-written mappings (class B): gacha.json (odds rules),
                             calc-income.json (the ledger), banner-aliases.json,
                             hero-aliases.json, kornblume-names.json (farm drops)
      legacy/                frozen migration inputs (do not regenerate)
      tools/                 one-time migration scripts
      index.mjs              run the whole pipeline
      verify.mjs             assert the generated invariants
    og/
      fetch-fonts.py         rebuild assets/og/*.ttf (fonttools)
      pattern-icons.py       rebuild assets/og/pattern/*.png (Pillow, 44px)
      render.mjs             render sample cards to .tmp-og/*.png
    build_stages_data.mjs    (existing, fold into sync/)
  editor/                    JSON editor (keep working; reads/writes `content/`)
  images/                    asset cache (generated from Myssal)
```

There is **no** `src/` layer and no data manifest: `app.js` owns its own `fetch()` calls and
cache for `data/*.json`, and `editor/files.js` (`dirFor()`) is what maps a file to
`data/` or `content/` for the editor.

---

## 7. Phases

Ordered. Each phase must leave the site working. Do work on a branch and keep `main`
deployable. Phase numbers are **not** renumbered: the old Phase 4 (frontend shell) and
Phase 5 (port features route by route) were cancelled on 2026-11-09 with the multi-route
rebuild, so the list jumps from 3 to 6.

### Phase 0 — Freeze & document (done)
- Deleted the outdated `README.md`.
- This `AGENTS.md` is the onboarding document.

### Phase 1 — Data pipeline foundation
- Create `scripts/sync/` with global + CN adapters and `index.mjs`.
- Emit `data/_meta.json`.
- Pilot three generators and prove them against verified numbers:
  1. `future_sight.json` → expect 6 CN-only characters, 7 CN-only psychubes.
  2. `psychube_id.json` → expect 128 equips, keyed by game id.
  3. `characters_by_rarity.json` + `characters_by_afflatus.json` → 134 global characters.
- Acceptance: generated files are structurally identical to today's, except psychube ids.

### Phase 2 — Full data generation
- Implement the rest of Class A, then Class B with `scripts/sync/maps/`.
- Move Class C into `content/` and set the editor to read/write `content/` for those.
- Delete orphan files (`guide_cards.json`, `reso_shape.json`).

### Phase 3 — Asset pipeline
- Download only the assets we need from the Myssal repo, keyed by game id, into `images/`.
- Delete `ignore/testCodeChube/compose.py` from the workflow.

### Phase 6 — Stages
- Data exists in `data/stages/`. `events.json` is ~18 MB and **must not** be one fetch:
  split into `data/stages/<mode>/index.json` + per-chapter files, load lazily.
- Drop the three orphan stage files with no generator (`main_story.json`, `resources.json`,
  `events.json` as-is) — regenerate them properly or remove.

### Phase 7 — Timeline
- New `data/timeline.json`: `[{ version, date, characters[], psychubes[], banners[], notes:{en,cn,vi} }]`.
- Seed from `psychube_id.releasePatch` / `equip` data and CN-only detection (`future_sight`).

### Phase 8 — Hosting migration
- Move from GitHub Pages to **Netlify** or **Vercel** (owner approved).
- Needed for clean paths (`/suitcase`), redirects, and serverless functions.

### Phase 9 — Accounts & public profiles
- Start with **share links** (no account): compress roster into a URL, or upload a snapshot
  and get a short id. Store a `dataVersion` with each snapshot.
- Later: Discord OAuth + `sothebymansion.com/u/<handle>`, opt-in public, per-field
  visibility, delete button. See §8.

---

## 8. Hosting & accounts notes

- The site is deployed on **Vercel** (Phase 8 landed early, 2026-11-09). `vercel.json`
  configures the one Node function, `api/codes.js`; `.vercelignore` keeps the raw
  checkouts, test artifacts and `scripts/` out of the upload. `CNAME` is kept for the
  GitHub Pages copy.
- **Web Analytics is the HTML install, not the npm package.** This page has no Next.js
  build step, so `@vercel/analytics/next` cannot resolve; `index.html` instead queues
  through `window.va` and loads `/_vercel/insights/script.js` (deferred, last in
  `<head>`). Vercel serves that file only once Analytics is enabled for the project —
  every other host, including `python serve.py` and GitHub Pages, just 404s it and the
  page carries on. Custom events are `window.va("event", { name: "…" })`.
- **A force-push does not re-point production.** Vercel ties the production alias to the
  deployment it built; rewinding `main` onto a commit it has already built creates no new
  deployment, so the site keeps serving the newer build. Redeploy/promote that commit in
  the dashboard, or push a new commit (any new SHA, even `--allow-empty`) to force a build.
- Discord OAuth2 cannot be done from a static page: the token exchange needs a
  `client_secret`, so it requires a backend/serverless function.
- Clean `/u/<handle>` URLs require host rewrites — another reason for Phase 8.
- Public rosters are sensitive (they reveal spending). Default **private**, opt-in public,
  allow hiding sections (roster / psychubes / teams), support deletion.
- Use the immutable Discord user id as the primary key; treat the handle as a mutable
  unique name for the URL.
- **Shared rosters must store the `dataVersion`** so old links still render after a game
  update. This ties the data pipeline (`data/_meta.json`) to the accounts feature.

---

## 9. Commands

```powershell
# Serve the site (fetch() needs HTTP, not file://)
python serve.py
# or
python -m http.server 8000

# Editor + regression tests (see package.json)
npm test

# Data pipeline (Phase 1)
npm run sync          # writes every generated file under data/
npm run sync:verify   # asserts the invariants (rarity, psychubes, future sight, items)
npm run sync:assets   # fills the images/ cache from Myssal (items, psychubes, heads, skills)
npm run sync:prune    # reports unreachable art under images/ (--delete to remove)
npm run theme           # recolours styles.css for the themes, writes themes.css (§16.12)
npm run codes:snapshot  # refreshes data/promo_codes.json from the Fandom wiki
npm run sync:banners    # refreshes data/banner_history.json from the community sheet (§15)

# Share cards (see §13)
python scripts/og/fetch-fonts.py   # rebuild assets/og/*.ttf (needs fonttools)
node scripts/og/render.mjs         # render sample PNGs to .tmp-og/ (no server needed)

# Stages data (existing)
node scripts/build_stages_data.mjs

# The farm drop table on its own (§14; needs ignore/kornblume-main/, --check to
# only report). `npm run sync` calls it too, and leaves the committed file alone
# when the checkout is absent.
node scripts/sync/derive/farm.mjs
```

- Must be served over HTTP; `file://` breaks `fetch()`.
- All user state is in `localStorage` under `r1999_*`. Preserve schema compatibility.

### Commit messages

Owner's rule, 2026-12-08: every commit subject is **`Area(type): Description`**. This is
mandatory for every commit, **including the ones Claude or any other agent makes**.

```
InfoBook(feat): Add character Evelyn
Planner(fix): [Calculator] Pay the summary in purse order
```

- **Area** is the part of the site the visitor sees, spelled like this: `InfoBook`, `Planner`,
  `Pull Tracker`, `Rotations`, `Timeline`, `Home`, `Suitcase`, `Teams`, `Tierlist`, `DMG Calc`,
  `Appearance`, `Editor`, `UI` (looks shared by several parts), `News` (a large new feature).
  Behind the site: `Data` (sync and game data), `Analytics`, `Hosting`, `Tests`, `Docs`.
  A new board gets its own name.
- **Type** is lowercase: `feat` (something new), `fix` (a bug), `change` (a new look, text or
  behaviour of something that exists; replaces the old `changes`, `ui` and `style`), `perf`
  (faster), `test`, `chore` (clean-up, config).
- **Description** is English, starts with a capital letter, has no full stop and says what changed
  ("Add changes" is not enough). A tab or a smaller part goes first, in square brackets:
  `[Calculator]`, `[Event]`, `[Character]`, `[Shop]`, `[Codes]`.
- No space before `(`, one space after `:`. Not `feat(timeline): ...`, not `Timeline: ...`.
- **One commit, one thing.** Two areas are two commits; a change that cannot be split takes the
  main area.
- Git's own `Merge ...` and `Revert "..."` subjects stay as they are. A longer explanation and
  `Co-Authored-By` lines go in the body, after a blank line.

Real ones from the history:

```
InfoBook(fix): Perception panel head + new skill icons
InfoBook(feat): Tooth Fairy portrait line graph & psychube bonus stats
Planner(feat): [Character] Slider pairs for Level, Resonance and Mastery
Planner(feat): [Pull Calculator] Freebies on by default, kind tag wears the rail colour
InfoBook(style): Switch Tooth Fairy portrait chart to interactive bar chart   (now `change`)
Editor(feat): [Rotations] Export one plan to a file, import one back
```

---

## 10. Resolved questions & Phase 1 facts

These were open questions; answers are settled as of Phase 1 (2026-11-06).

1. **Stage file set:** deferred. Stage data is unfinished game content and the owner
   does not know what to keep yet. Do **not** generate or delete stage files until Phase 6
   is scheduled.
2. **Missing asset folders:** skill-card art lives under
   `singlebg/fight/` in the Myssal repo. Insight / afflatus / dmg-type icons are static
   UI and are ignored by the pipeline.
3. **`guide_skills.json`:** hand-authored. Its slot numbers and variant art (Beryl's
   crystal icons, stance duplicates for Nautika/The Twins/Rhiannon) are editorial
   choices, not a table lookup; it lives in `content/`.
4. **`pattern_costs.json`:** the hand-typed file was deleted 2026-11-06 (unused). The name
   is back as a **generated** file — `talent_style_cost` prices the five craftable
   resonance patterns per hero, which is what the Planner's Frequency picker spends
   (§3 Class A, §14).
5. **`exclude_character` / `collab_character`:** hand-curated policy. Both now derive
   from `content/curation.json`.
6. **Old psychube localStorage migration:** yes. `scripts/sync/legacy/psychube-migration.json`
   maps every old key to `<appRarity>:<gameId>`; `app.js` applies it once on load and
   re-saves (`psychubeKeyMapCache` ← `data/psychube_key_map.json`).

### Phase 1 facts worth not re-deriving

- **Rarity is `game.rare + 1`** for both characters and psychubes (a 6★ is `rare: 5`).
  The generator owns this offset (`config.mjs` → `RARITY_OFFSET`); never add 1 by hand.
- **Roster is 139 characters** (was 141). The pipeline drops the dummy `9998`
  (“Machine D III” / `???`), de-duplicates `aliEn T`, `Joe`, and skips CN rows the CN
  client has not released yet (`isOnline: "0"`, placeholder skills and no art — e.g.
  Evelyn `3160`; global rows are exempt because there `isOnline: "0"` just means NPC).
- **Psychubes are 119** = 109 global real (68 six-star, 41 five-star) + 10 CN-only
  (7 six-star, 3 five-star). Two global rows (`5:1448` Growing Pains, `6:1534` Stray
  off the Path) exist in `psychube_id.json` but not yet in `psychubes_data.json`; the
  app handles that gracefully. A CN-ahead chube whose `equip_skill` rows have not
  shipped yet (`6:1581`) gets an empty `amplifications` list.
- **`future_sight` is derived completely.** The old hand file was stale: it listed 11 skins,
  the derived set has 32 (CN-only skins for CN-only arcanists), and Euphoria is now in
  descending hero id. Treat the derived file as correct.
- **`psychube_id.json` no longer carries a `gameId` field** — the id *is* the game id.
- **Data formatting mirrors the editor** (`editor/json-patch.js` `renderValue`):
  arrays of short primitives stay on one line (tag lists), everything else is 2-space
  pretty JSON. `scripts/sync/util.mjs` `writeJson` owns this.
- The pipeline writes `data/_meta.json` with both server versions and `generatedAt`.
  Every generated file is reproducible with `npm run sync`; `npm run sync:verify` asserts
  the invariants above.

### Phase 2 facts worth not re-deriving

- **Euphoria is `destiny`.** `character_destiny` lists 1–2 facet ids per hero (Regulus,
  Centurion, Matilda have two); `character_destiny_facets_consume` carries the display
  name, keyword tags and upgrade cost; `destiny_facets_ex_level` carries the 5 portrait
  tiers for 5 heroes. A character's entries map positionally to E1/E2.
- **Facet lists are the union of global + CN** (CN adds `302502`, `303202`, `304102`).
  57 trees over 47 characters; 8 are CN-only and take their English from
  `content/translations/euphorias.json`. Their `tags` are supplied by that overlay too,
  because the CN `keyword` is literal Chinese (2026-11-08: Ulrich `310701` → `Dynamo`,
  Shamane `307202` → `Shift`).
- **New-mechanic vocabulary (no official EN yet, invented once and reused).** The CN-ahead
  rows lean on two systems the overlays already name: 洞知 is **Pursuit**, the global
  client's word (owner, 2026-12-12: `[Pursuit Scope]` for 洞知眼, `[Pursuit Incantation]`,
  `Pursuit Points`, `[Star Pursuit Point]` for 星系洞知点, `Pursuit Skill Set`,
  `[Pursuit Ability-N]`, `[Full Pursuit]` for 弱点洞穿; the card tag reads `Pursuit Skill`;
  37's 数维的感知 stays `[Numeral Perception]`) and 脉络 is **Thread**
  (`Thread Points`, `[Thread: Clear Sight]`). Perchta `3159` adds 砍创 **`[Cleave]`**,
  七友人 **`["Seven Friends"]`**, 七友人守护 **`["Seven Friends' Ward"]`**, 圆满结局
  **`[Happy Ending]`**, 复仇线索 **`[Vengeance Clue]`** and 雪恨 **`[Vengeance Sated]`**;
  Shamane's `307202` adds 沃土 **`[Fertile Soil]`**. Replace them if a global build ships
  official wording.
- **Rank text embeds skill names as `▩N%s`**, where N is 0 insight passive, 1/2 the two
  incantations, 3 the ultimate. `derive/euphorias.mjs` resolves them per language and
  brackets them `[X]` for en/kr, `【X】` for zh/tw/jp. Two heroes need the family-skill
  fallback: `exSkill: 0` falls back to the `<skinId>3<rank>` skill (Nautika), and Nautika's
  `character.skill` ids are from her reworked skin family, so the first `#` id can still
  point at a renamed skill — the generated text is correct, the legacy file was stale.
- **CN-only rows carry literal Chinese instead of `language_*` keys**, so literal text is
  only accepted for `zh`; `tw/jp/kr` fall back to `"N/A"` rather than mislabeling Chinese.
- **Vietnamese Euphoria text lives in the same overlay.** `content/translations/euphorias.json`
  carries a `"vi": { "ranks": { "<rank>": "..." } }` block for every one of the 57 trees
  (228 rank rows); `derive/euphorias.mjs` copies it to `description.vi`, so all six
  languages are non-empty and `sync:verify` asserts that. Tree names stay English in VI
  (proper nouns), so there is no `vi` name field. Portraits (25, five tiers on five heroes)
  are not rendered by the app and carry no VI.
- **`character_skills.json` is keyed by canonical roster name only.** The legacy file also
  stored raw aliases (`Joe`, `Six`, `Thirty-seven`, `Вила`, …) pointing at the same object;
  those were redundant because `resolveCharacterName()` maps them through
  `global_name_transfer.json` first. The CN server's duplicate APPLe row (id `3999`)
  collapses onto the global one (`3028`).
- **The device path is chosen by data, not by hand.** A hero takes its incantations from
  `fight_device` when the device has a `specialPowerSkill` or a multi-part `skill1`/`skill2`
  (Coppélia, Everecho, The Twins). Hedone also has a device but its `character.skill` is
  already the full kit, so it uses the normal path; the device still supplies `cost`.
- **`cost` and `harmonization` are fully derived.** `cost` is the third field of the
  device's `skill1`/`skill2` entries; `harmonization` is the `60292#<n>` behaviour on the
  skill effect, and an ultimate takes its negative value from `uniqueSkill_point`
  (`4#100` → `-100`). `scripts/apply_conduit_cost_harm.mjs` (hardcoded maps) is deleted.
  The app shows both in the skills detail board only, as label → shape → number:
  Cost is the game's own diamond icon (`images/random_icon/costDiamond.png`, 34×34
  RGBA cropped from the game) and its value always carries the minus the game prints
  (`-0`, `-2`, `-3`) even though the table stores it positive; Harmonization is an
  empty skewed chip (`#fddf7a`) followed by a signed value. Numbers are `#DD3838` for
  Cost and `#60A566` for Harmonization (both signs). Nothing is drawn on the card art
  itself.
- **The legacy file invented slot-4 "Special" skills** for Regulus, Vila, Argus, Barbara,
  Recoleta, Hissabeth, Ms. Stranger, Hedone, 37 and Huntsworn Lilya (some pointing at the
  nonexistent skill ids `790001`/`790002` — `790001` is only 37's card icon). Those rows
  are not in any game table and are gone. Only game-declared specials remain: device
  `specialPowerSkill`, plus the hand-mapped Rhiannon and Beryl entries in
  `scripts/sync/maps/skill-extras.json`.
- **Six of those slot-4 cards were real, and are back through `skill-extras.json`.**
  Ms. Stranger's special card is skill `31470131` — `[A Moth to a Flame]`, the only
  "Sovereign Incantation" (主格特殊咒语) in the game besides Beryl's three emanations —
  and Huntsworn Lilya's is `31550151` (`Shoot Down` / 击毁), her `[Full Pursuit]` pursuit
  skill. Both ids carry `showInBattle: 0` and are absent from `character.skill`, so no
  table walks you to them: the map names them. Four more are base-kit cards the legacy
  file had merely guessed at: Recoleta `31140151` (`Flood of Fiction`), Hissabeth
  `31160101/102/103` (`Hiss!`), Vila `30870191` (`Song of Inspiration`) and Argus
  `30970171/172/173` (`Grave Digger`, the only one that is an "Attack" card). All six
  are `showInBattle: 0` too. A map entry may carry `badge: { en, zh }` to force the
  card-type label the heuristic would get wrong — `attribute` / `attributeZh` in the
  generated row — because `[A Moth to a Flame]` is an omni ("Versatile" / 万能) card
  whose own name says nothing about it. Barbara's legacy "special" is still invented (a
  duplicate of insight 0); Hedone's is real — the device's `specialPowerSkill` gives her the
  Energy card `Flame Undying` (`31560182/183/184`), and by editorial choice only the rank-1
  row ships (`"ranks": [31560182]`), so the app shows a single Energy card instead of three
  star tiers of it.
- **Rhiannon ships no Feast Call card.** `31460181` (`Feast Call` / 祝宴) used to sit in
  `skill-extras.json` as her Conduit special; the owner had it dropped on 2026-11-11, so
  her extras entry now carries only the two `Bendith` cards and the Arcane Skills strip
  reads S1, S2, Ultimate in both stances. The game casts it from the queue, not from a
  card the player picks. Its `4|Feast Call` Vietnamese overlay in
  `content/translations/skills.json` is kept (unused) rather than deleted with the card.
- **Lucy's `Conservation of Energy` is a one-rank card, not a three-rank one.**
  `30860141/142/143` are the same rank-2 ascension incantation at portray 0, 1 and 4
  (100/150/200% Reality DMG — P1 and P4 say exactly that), so
  `skill-extras.json` ships only `30860141`. It is base kit: her Insight III passive casts
  it, and every row carries `showInBattle: 0`, so only the map walks to it. Its card art
  `760001.png` is Lucy's, not an item id.
- **A Perception Incantation card carries ability panels.** 37 `3066`, Perchta `3159` and
  Huntsworn Lilya `3155` sit their passives in separate CN skill rows, so their
  `skill-extras.json` entries name them as `"abilities": [<id>, <id>]`
  (37 `306601521/306601531`, Perchta `31590152/31590153`, Lilya `31550154/31550155`).
  The generator copies them onto the skill row as `panels: [{ label, descEn, descZh,
  descVi }, …]` and adds `perceptionTag` (`Perception Incantation` / `洞知咒语`) plus
  `perceptionCost`, parsed from the base skill's `skill_effect.qtePowerCost` (`"2#N"` → N
  Perception Points; 37 = 1, Perchta = 8, Lilya = 1). The game ships no EN text for these
  CN rows, so EN and VI live in the per-hero overlay under
  `skills["4|Special 1"].abilities["1"|"2"]`. `app.js` renders the card as three equal
  side-by-side panels — the base incantation (with its cost tag) and one panel per
  ability; there is no card-art column and no rank pips. Lilya's rank-1 text is trimmed
  to the incantation line because the cost and her two pursuit abilities moved into the
  panels.
- **Euphoria-gated cards carry `requires`, and the E1/E2 switch is exclusive.** 37's
  `306601511` (`Reductio ad Absurdum` / 归谬) and Regulus's two cards — `228101`
  (`Rock 'n' Roll Forever!` / 摇滚永生！, tree 0) and `31447002`
  (`Carbonation Explosion` / 碳酸释放, tree 1 `Rock 'n' Roar`) — carry
  `"requires": { "euphoria": <tree index>, "rank": N }` (index into that hero's
  `character_euphorias.json` array). Regulus has two facets, so his Conduit card is the
  E2 one: its `rank` is the E-button that reveals it, not the facet level the game uses
  (the device and its `specialPowerSkill` ship with facet level 1). `app.js` hides gated
  cards until a button is pressed and shows only the cards whose `rank` matches the
  active button, never the lower ones. `790001` is a real icon id (37's card art), not
  one of the invented ones.
- **Reinforce is a view switch on the card, not a second card (Lucy).** The game shows
  an incantation in two states, 初始 (Base) and 升华 (Reinforce), and `hero_upgrade_options`
  is the table that says which heroes own the system (only Lucy). `hero_upgrade_breaklevel`
  then maps each base skill id onto its reinforced one (`30860111` → `30861111`), so
  `derive/skills.mjs` attaches `reinforce: { ranks }` to every card of a listed hero (the
  ultimate needs `id` on its row for this). Two filters keep the table's other rows out:
  `hero_upgrade_breaklevel` also carries Rhiannon's Bendith stance (`31460111` → `31460211`,
  already a stance tab) and two parallel copies of Lucy's chain (`30863211` → `30863111`,
  `30865211` → `30865111`) whose source ids are duplicates of the base card. Only the
  chain starting from the card's real id (the `01` family) is the in-game step. `app.js`
  draws a Base / Reinforce bar next to the Euphoria switch (`charSkillsReinforceLevel`,
  0/1, reset per hero), keeps the 4-card strip and the ★ selector, and swaps the
  description of every card that carries a reinforced set. These rows are global, so
  Vietnamese sits in `content/translations/skills.json` under
  `<hero>.reinforce.<slot>.ranks.<n>.descVi`.
- **Cards are emitted slot-ascending (S1, S2, Ultimate, Special).** The build loop walks
  `character.skill` group by group and then appends the hand-mapped `skill-extras` rows, so
  a stance hero would otherwise list its ultimate first and its base S1/S2 last once the
  stance filter drops the other block. `skills.mjs` stable-sorts `entry.skills` by `slot`
  at the end, which keeps each stance's cards in order (`Rhiannon`: S1, S2, Ultimate in
  both Base and Bendith) and moves The Twins' rows to S1 Set A/B, S2 Set A/B
  without changing what either stance shows.
- **A card's type label is a heuristic plus a hand override.** `getSkillBadgeText()` in
  `app.js` guesses from the name and the rank-1 text, and gets it wrong often: it only reads
  the rank-1 wording, so a card whose debuff arrives at ★2 or whose text merely *mentions*
  a status ("[Counter] status", "channeling state") lands in the wrong bucket. The game's own
  `skill_effect.showTag` is the reference (`1`/`2` Attack, `3` Debuff, `4` Buff, `5` Counter,
  `6` Health, `9` Channel, `11` Versatile, `14` Energy — the label is **Health** / 治疗, not
  "Heal"; empty on 107 legacy rows and mixed on
  Blonney S2 / Marcus S2 / Yenisei S1) — it agreed with all 16 badges confirmed against the
  game by hand, so the mismatches were pinned from it. `skill-extras.json` `badge` pins a card
  the map *adds*, and `maps/skill-badges.json` patches one the loop already built (matched on
  slot + sub-slot: 83 cards over 67 heroes, of which 25 pin a single rank, because the game
  relabels a card when a later rank adds an effect — Click's S1 is Attack at ★1 and Debuff
  at ★2). Both copy to `attribute` / `attributeZh`, and `app.js` `getSkillBadgeText()`
  prefers `ranks[rank].attribute` over the card's own. Five
  known "mismatches" are deliberate: Cornerstone S1 and Desert Flannel S1 stay `Counter`,
  Huntsworn Lilya S1 stays `Channel`, and Horropedia S2 / Jessica S2 stay as they are — the
  owner confirmed all five against the game, so `showTag` loses to the eye there.
- **Ultimates carry their own card type in the data.** `derive/skills.mjs` copies
  `skill_effect.showTag` onto every ultimate row as `attribute` / `attributeZh`
  (`config.mjs` → `SKILL_SHOW_TAGS`), so all 139 have a label; where the global row
  leaves the column blank the CN row fills it (Perchta's ultimate). Only ultimates get
  this — every other card keeps the hand-pinned labels above. The strip badge still
  reads `Ultimate` / `至终`; the detail board prints the pair as `Ultimate · Buff`
  (`app.js` `getCardTypeLabel()`, which also returns `""` instead of `S3` when an
  ultimate's text cannot be read).
- **Brume's four "sets" are really three.** `character.skill` spells Calculated Path as
  `…,313501112#313501122,313501132` — the rank-3 row sits in its own comma group. The
  ids step evenly and both groups share a name key, so `mergeSetRanks()` folds that
  trailing single-rank group back into the set it continues; Set D no longer exists.
- **An Adaptive card picks its variant when cast, so it has no stance bar.** Brume's S1
  (`31350111`) and Nautika's S2 (`31200121`) are one card whose text says "choose 1 out of
  [A] and [B]"; the variants (`313501111`/`313501112`, `31200151`/`31200161`) are not
  stances the reader flips between, so `scripts/sync/maps/adaptive.json` names the card and
  its option ids. `derive/skills.mjs` then moves them onto the card as `adaptiveOptions`
  (each keeps its own `ranks`, so every option has its own ★1/★2/★3 rows), drops them from
  the strip and clears the card's `subSlot`. `app.js` renders one panel per option under the
  base text, each with its own art + ★ picker (`charSkillAdaptiveRanks`, keyed by the
  option's ★1 skill id) — which is exactly what the game shows on tap. The card's own type
  label is pinned to `Adaptive` / 自适应 in `maps/skill-badges.json`, and the base line
  loses the redundant "rank N" token via `stripSkillRankMention()` because the picker
  already says it.
- **A device field is a stance, not a slot.** `fight_device.skill1` is the first incantation
  set and `skill2` the second, and each `|` part inside one field is a card of that set
  (slot 1, slot 2, …). That is why The Twins read as "Set A: Atomic Fusion, Polymeric Ray"
  and "Set B: Extreme Overclocking, Balancé Across the Stars" — the pairs are stances, not
  slots. A device with one part per field (Coppélia, Everecho) has no stance at all, so its
  parts stay slot 1 / slot 2. `scripts/sync/maps/device-ranks.json` is gone: it used to
  expand The Twins' ids into ★1/★2/★3 variant rows with numbers the game does not ship.
- **Conduit incantations have exactly one rank.** The Twins' and Hedone's cards are never
  upgraded (their scaling comes from portrays, not from ★), so each card carries only
  `ranks["1"]` and the app draws no ★ selector. The game does ship ★2/★3 rows for both
  heroes, but they repeat the ★1 text verbatim — only the Harmonization number moves
  (The Twins 8→20, Hedone 20→30) — so the list lives in
  `scripts/sync/maps/single-rank.json` and `incantation()` keeps just the first id.
  Their portrays still quote the rank-2/3 numbers because that is what P2/P3 unlock —
  the card itself stays at its base value.
- **Do not strip `<1>`/`<2>`/`<i>` from skill text.** Those are game markers (they tell
  repeated portray lines apart) and the app renders them as HTML. `cleanGame()` mirrors
  the legacy cleaner rather than calling `stripMarkup()` on descriptions.
- **`characters_mats_required.json` is split by provenance.** `insight` comes from
  `character_rank` (rank 2..N → insight 1..N-1), `resonance` from
  `character_talent` (talent 2..N → resonance N) and `frequency` from
  `talent_style` / `talent_style_cost` (the five craftable resonance patterns of the
  hero's board); all three merge CN + global and match the legacy quantities exactly.
  `stats`, `euphoria` and `mastery` cannot be derived from any table, so they live in
  `content/progression_costs.json`, keyed by canonical name. Lower-rarity arcanists have
  four stat bands, not five.
- **Material names are refreshed from `item.json`.** The legacy file carried older
  translations ("Alopecurus Pratensis", "Golden Herb Incense", "Pyroxene Ore"); the
  generated file uses the current global names ("Fox Tail", "Golden Grass Incense",
  "Luminite Ore"). Tier counts and quantities are unchanged.
- **Stale mats rows are dropped.** The legacy file also held `10081:J`, `10067:Ezra
  Theodore` and `9998:Machine D III`; J/Ezra now key on their real ids and the dummy is
  gone. Schneider and Ezra had empty costs and now get theirs from the tables.
- **Class C lives under `content/`.** `builds.json`, `rotations.json`, `teams.json`,
  `progressions.json`, `guide_skills.json`, `skill_glossary.json`,
  `progression_costs.json`, `i18n.json`, `credits.json` and `curation.json` moved out of
  `data/`; `app.js` and the editor read them from there (`editor/files.js` `dirFor()`).
  `guide_cards.json` and `reso_shape.json` were deleted.
- **`items.json` is now derived (Phase 3).** Items are the union of `item` rows with
  `isShow === 1`, `currency` rows with a real name, and (when an overlay provides an
  English name) CN-only `item` rows; every key is the game id. `subType` is an
  `item_use` id, so the category label comes from that table and only the Vietnamese
  label plus a few broken game labels live in `scripts/sync/maps/item-categories.json`.
  Families the game never labels (19, 21, 22, 23, 25, 26, 27, 34, 85, 98, 100 —
  wilderness decor, critter food, explore items, …) are skipped rather than dumped into
  an invented bucket. 425 entries, 31 categories, every one with artwork.
- **`item_formulas.json` is of the Wishing Spring crafting list.** `formula.produce` is
  `type#id#qty`; the inputs are `costMaterial` *and* `costScore` (the latter is the
  Sharpodonty fee, which legacy Kornblume dropped for two recipes). Keys are the produced
  item ids, and only recipes whose output is in `items.json` are kept (40).
- **Artwork is keyed by game id.** `npm run sync:assets` copies
  `singlebg/propitem/prop/<icon|id>.png` (items) and `singlebg/currencyitem/<icon|id>.png`
  (currencies) to `images/items/icon/<id>.png`, `singlebg/equipment/icon/<icon|id>.png` to
  `images/psychube_icon/<rarity>/<id>.png` (116), `singlebg/headicon_small/<skinId>.png`
  to `images/headicon_small/<skinId>.png` (421) and `singlebg/fight/skill/<name>.png` to
  `images/skills/<name>.png` (453, the icons `guide_skills.json` points at). 92 items share
  art through `icon`. The Kornblume `images/items/icon/*.webp` cache is gone. `item.icon` is
  empty when Myssal has no art, and the app skips the `<img>` in that case. Rarity frames
  stay at `images/items/border/<rarity>.webp`.
- **`ArcanistMap.json` is derived too (Phase 3).** The Myssal mapping file is no longer a
  data source. The generator keeps `character.json` rows from both servers, one per
  canonical name (the CN APPLe `3999` folds into global `3028`; the dummy `9998` is
  dropped), and takes each hero's skins from the union of both `skin.json` tables, global
  first. It emits only what the app/editor read — `id`, zh name, `nameEng`,
  `roleBirthday`, and per skin `id`, zh name, `nameEng`, `des`, `characterSkin`,
  `characterSkinNameEng`, `skinDescription`. The Myssal-only `signature`, `spine`,
  `cubism` and `alternateSpine` URLs are not emitted, and the file is sorted by ascending
  game id (138 entries / 423 skins). The game's `nameEng` is newer than the Myssal copy for
  two heroes — `3056` "Changeling"→"Jessica" and `3110` "Liang"→"Liang Yue" — and that is
  what the app now shows (both were already covered by `CANONICAL_NAME_OVERRIDES`).
- **`global_name_transfer.json` now comes from the game.** It maps a character's `nameEng`
  onto the canonical roster key whenever they differ (9 entries: `Six`, `Thirty-seven`,
  `Ezra Theodore`, `Matilda Bouanich`, `Joe`, `aliEn T`, `Авксивий`, `Вила`, `Енисей`).
  The legacy labels the game no longer ships — `Changeling`, `Liang`, `Black Dwarf` — are
  handled by `NAME_ALIASES` in app.js instead, so the editor's "transfer key must be an
  ArcanistMap `nameEng`" check stays clean.
- **Item names changed with the patches.** The legacy file carried old translations
  (`Rhine Gold`, `Alopecurus Pratensis`, `Key of Reverie`, `Golden Herb Incense`, …); the
  generated file uses the current ones (`Rheingold`, `Fox Tail`, `Key of Thought`,
  `Golden Grass Incense`, …). `content/progression_costs.json` was rewritten to the new
  names by `scripts/sync/tools/extract-item-translations.mjs` so every material still
  resolves to an icon. Item `rarity` is `rare + 1`, same as characters and psychubes.
- **`source` is editorial.** No table carries a readable source, so the probe stays empty
  and the legacy prose ("Pawnshop", "Story", …) lives in
  `content/translations/items.json`. `usage` comes from `useDesc` unless the game has none.

---

## 11. Legacy: what stays

- `app.js` (repo root, ~13,960 lines): the shipped single-page app with all 23 modals.
  It is **not** being replaced — the multi-route rebuild was cancelled 2026-11-09, so
  changes go into this file rather than a new `src/` tree.
- `styles.css` (~283 KB): the shipped stylesheet. It stays one file; do not split it into
  `styles/base.css` + per-route files unless the owner approves a new plan.
- Root `README.md`: deleted 2026-11-06 (out of date: claimed "14 JSON files", documented
  only 14 of the 30 shipped files).
- `editor/`: keep. It reads/writes data over HTTP and exports a ZIP; it points at
  `content/` for hand-authored files and does not offer generated files.
- Rotations are authored in `editor/`'s **Rotations** tab and nowhere else. A standalone
  workbench was split out into `rotation/` on 2026-11-17 and **removed on 2026-11-21**:
  it was a second surface over the same `content/rotations.json`, and the owner wants
  one. Do not recreate it — extend the editor tab (its model lives in
  `editor/model.js`, its tests in `editor/_test/rotation-*.test.mjs`).

### The Appearance modal (Options / Styling / Tiers)

Three tabs over one window (`#appearance-modal`, `switchAppearanceTab()`), and two things
that are easy to break again:

- **The open tab is remembered.** `switchAppearanceTab()` writes the tab to
  `localStorage["r1999_appearance_tab_v1"]` (`options` / `styling` / `tiers`) and
  `openAppearanceModal()` defaults to whatever was last stored, so the plain Appearance
  button (`#btn-appearance`) reopens where the reader left off instead of jumping back to
  Options. It is a UI preference only — it is not part of the display-options blob, so
  Reset leaves it alone. `openOptionsModal()` / `openCustomizeModal()` / the listing button
  still name their own tab explicitly.
- **The title is serif, like every other modal.** A blanket
  `:is(#listing-modal, #roster-modal, …) .modal-card *` rule sets the body sans on every
  descendant, which landed on the `<span>` inside the `<h2 class="archetype-modal-title">`
  and made Appearance and Manage print their headings in the body font while Teams,
  Rotations and the rest printed Georgia. The fix is a `!important` serif on the heading
  **and its descendants** (`.archetype-modal-title, .archetype-modal-title *`), placed right
  after that blanket rule; a test compares Appearance, Manage and Teams computed families.

---

## 12. Promotional codes (`/api/codes`)

The InfoBook **Codes** tab (`#builds-tab-codes`) lists only the codes the Fandom page
still marks Active. This is the one feature that reads the internet at runtime.

**Source.** `https://reverse1999.fandom.com/wiki/Promotional_Code` (CC BY-SA), read
through `api.php?action=parse&prop=wikitext|revid&formatversion=2&origin=*`. The shared
fetcher is `api/_lib/wiki.mjs` (browser UA, 8 s timeout, 2 attempts); the pure parser is
`api/_lib/parse-codes.mjs` (no network, unit-tested).

**Parser rules.**

- Only `== Active ==` / `=== Permanent ===` / `=== Current ===` rows are kept; `Expired`
  is ignored and duplicate codes (case-insensitive) are dropped.
- A row is `|CODE<!-- Expires: date -->` followed by `{{Item Box|qty|name|rarity}}`
  templates, which may share a line. Names inside `[[…]]` are unwrapped.
- Expiry comments are hand-written and unreliable (`idk`, `??/??/2026`, `04/11/2026`).
  The parser keeps `{ raw, iso, uncertain }` and only sets `iso` when the date is
  unambiguous (ISO, or a slash date where one part is > 12). **Never hide a code
  because its date cannot be read**; the UI shows "Expiry unknown (idk)" instead.
- Seeing a code here does not prove it still redeems — the wiki lags the game sometimes.

**Function.** `api/codes.js` returns `{ source, title, revid, fetchedAt, stale,
permanent[], current[] }` with `Cache-Control: public, s-maxage=21600,
stale-while-revalidate=86400`. This is the plain-function equivalent of ISR, **not ISR
itself** (ISR is a Next.js feature and does not exist for Vercel Functions): the CDN
serves the cached response for six hours, then serves it stale for a day while it
revalidates. If Fandom is unreachable (Cloudflare can block datacenter IPs) the handler
returns the committed snapshot with `s-maxage=300` and `stale: true`; only when that
file is missing does it return 502.

**Snapshot.** `npm run codes:snapshot` = fetch → parse → `data/promo_codes.json`
(`scripts/codes/snapshot.mjs`), written with `writeJson` and skipped when `revid` and
the rows are unchanged. It exists so `python serve.py` (no functions), the GitHub Pages
copy and the function's error path all have data. Regenerate it instead of editing it.
The app calls `/api/codes` first and falls back to `data/promo_codes.json` on any
failure, so local development needs no Vercel CLI.

**UI.** The tab is a mode tab next to Characters / Psychubes / Glossary
(`#builds-tab-codes`, `renderCodesRail()` + `renderCodesDetail()` in `app.js`). The rail
lists the active codes with an expiry badge; the detail pane shows the code with a Copy
button (`guideCopyText`), its rewards as item stickers (`renderItemStickerHtml`), a
`Permanent` / `Expires …` / `Expiry unknown` badge, and the CC BY-SA source link. The
`data/promo_codes.json` file is added to the function bundle with
`vercel.json → functions["api/codes.js"].includeFiles`.

A reward name is resolved by `getItemByName()` against `data/items.json`; when it misses,
the function falls back to `data/code_reward_index.json` (generated, §3), which covers the
two families that table never holds: `power_item` stamina candy ("Picrasma Candy", "Jar of
Picrasma Candy") and EXP-fodder psychubes ("Enlighten II/III", `equip.rare <= 3`). Their art
is copied to `images/code_items/` by `npm run sync:assets`, and `npm run sync:verify` asserts
every index icon is a real PNG/JPEG and that the four known gaps still resolve.

**Tests.** `editor/_test/codes.test.mjs` runs against
`editor/_test/fixtures/promo-codes.wikitext`; it never touches the network. It covers
section filtering, duplicate handling, reward parsing, every expiry shape and the
snapshot shape.

---

## 13. Share images (`/api/og`) and share pages (`/sim`)

A team build, a character build or a skill rotation can be shared as a link. **Since
2026-11-09 the link preview is deliberately plain**: no generated image, no build summary —
Discord shows the same title + "Suitcase. With information. R1999." snippet as any other
page of the site.
The card renderer is still deployed (and still what `scripts/og/render.mjs` uses for local
previews) but **nothing links to it any more**; re-enabling cards means putting the four
`og:image*` / `twitter:image` tags back in `api/sim.js` and `index.html`.

| Route | What it returns |
|---|---|
| `GET /api/og?…` | 1200-wide PNG (character card, team card, or the brand card; 630 tall, or shorter for a character without a progression chart). Direct hits still work; no page references it |
| `GET /sim?…` | the app shell with `<title>`, the plain description, and `window.__SIM__` |

Link scheme (both routes take the same parameters). The canonical, compact shape stores
**game ids**, so a link is short and never goes stale on a rename:

```
/sim?t=308601-3-60-5-1527,305601-3-60,307901-3-60,307701-3-60&name=FUA&lang=en
/sim?c=308601&lang=vi
/sim?r=huntsman-lilya-w-rhiannon&lang=en
```

- A team member is `<skinId>-<insight>-<level>-<portrait>-<chubeGameId>`; **trailing zero
  fields are omitted**, so `305601-3-60` is a member with no portrait and no psychube.
- `skinId` is `<charId><skinSuffix>` (`01` = the default skin), so it already carries the
  character: `308601` is Lucy's first skin. A bare `charId` (`t=3086`, `c=3086`) is
  accepted and expands to the default skin.
- A psychube is the bare game id (`1527`, not `6:1527`); the id is unique across
  rarities, so `findPsychube()` maps it back to its `<rarity>:<id>` key.
- A rotation is `r=<presetId>` from `content/rotations.json`. The link carries the id,
  not the plan, so updating a preset updates every shared link. The client resolves the
  full rotation from its own copy; an unknown id falls back to the plain brand page.
- Unknown ids are **dropped** (a dropped member takes its psychube with it) so a stale
  link still renders. An empty team slot is skipped entirely rather than kept as a gap.
- `lang` is written by both share buttons so the title/description a crawler caches and the
  page the visitor lands on are the same language; the switcher on the page rewrites it in
  the URL. It stays optional: a hand-written link without it gets `en` tags for crawlers and
  the visitor's saved language on the page (`normalizeSim` reports `langExplicit`).

The **legacy** shape is still parsed, so links already posted keep working:

```
/sim?team=Lucy,Jessica,6,Windsong&chubes=6:1527,6:1504,6:1545,6:1539&name=FUA&lang=en
/sim?character=Lucy&lang=vi
```

- `team` is at most four names; `character` is used when `team` is absent.
- `chubes` is positional: the *n*-th psychube belongs to the *n*-th team member. Names and
  chubes resolve case-insensitively against `data/og_index.json`; unknown tokens are
  dropped before the four-member cut, so a junk token cannot consume a slot.

**Why `/sim` is server-rendered.** Discord, X and Reddit read the HTML of the URL; they do
not run JavaScript. `api/sim.js` therefore loads `index.html` from disk and injects
`<title>`, `og:*` / `twitter:*`, `<link rel="canonical">`, and a
`<script>window.__SIM__ = {…}</script>` before `app.js`. `index.html` keeps its base tags
between `<!-- og:base -->` and `<!-- /og:base -->`; the function **replaces that block**,
so a crawler never sees two `og:title` / description tags.

**The preview is plain — on purpose.** `simDescription()` returns the site tagline for
every mode (`Suitcase. With information. R1999.`, translated for `vi`/`cn`); team links do
not list members and character links do not print the build. There is **no `og:image`** in
either `api/sim.js` or `index.html`, so Discord renders title + description only. Keep it
that way unless the owner asks for cards again: the tags are the switch, the renderer is
still there.

**The client view.** `app.js` `renderSimView()` draws a fixed overlay (`#sim-view`,
`body.sim-mode`) over the app, so one page serves both the crawler and the visitor. It
reads `window.__SIM__` when present and otherwise parses `location.search` itself
(`readSimParams()`), which is what makes `python serve.py` work without Vercel: `serve.py`
maps `/sim` onto `index.html`. The overlay has a language switch (which rewrites `lang` in
the URL, so the copied link keeps following the visitor) and a copy-link button.

The two views are **the app's own markup**, not a second design: the team view emits
`.team-card` / `.team-slots` / `.team-slot*` (the exact card the PNG export renders) straight
on the page's `images/background.png`, and the character view calls `renderBuildsDetail()`
and copies `#builds-detail` out — inside the InfoBook's own `.modal-card` frame
(`.sim-build-card`) — dropping `.builds-share-btn`, `.char-skills-section` and
`.build-notes-box` so only the build shows. The notes callout is
dropped because 105 of the 107 notes are just "Recommended Portrait: 0/1/2/5", which the
chart already draws (only Charlie and Matilda carry prose). The rotation view reuses
`rotationPlanHtml()` — the same hero, team, notes and rounds the Rotations modal draws —
inside `.sim-rotation-card`, with its own share button left out. The rounds **size
slider stays**: it only changes how the cards are drawn, and it is wired by the same
`wireRotationPlan()` the modal uses. The card frame is transparent — the page already
paints the wallpaper (`.sim-view::before`), so the plan sits straight on it and only the
section rows carry a surface — but the border, corner radius and glow of
`.archetype-modal-card` stay.
The toolbar is the app's
`.top-controls` / `.header-*` / `.lang-switcher` / `.btn` markup with the middle cluster
(search, Manage, JSON, Export PNG) left out. Keep new visuals in `styles.css` modal rules;
do not add a parallel `/sim` look.

One rule exists because of that reuse: below 768px the InfoBook swaps rail + detail for a
master-detail flow, so `.builds-body .builds-detail` is `display: none` until the body
carries `.is-detail` — which `/sim` never sets (there is no rail to come back from). The
share pane was therefore **blank on a phone**. `.sim-build-card .builds-detail
{ display: flex }` sits after that media query on purpose (same specificity, later in the
file) and keeps the copied pane visible at every width. The rotations modal has the same
master-detail rule, so `.sim-rotation-card .rotations-detail` repeats the override.

The wallpaper is painted on `.sim-view::before` (`position: fixed` + `inset: 0`), the same
trick as the app's `body::before`, **not** as `background-attachment: fixed` on the
scrolling overlay: iOS Safari does not support fixed backgrounds, sizes the 1920x800 art
against the scroll container's content box instead, and the page shows a few giant torn
pixels. The overlay is `position: fixed` with a z-index (so it is a stacking context), which
keeps the negative layer above the panel colour and below the shell.

**Share buttons.** Each team card's head carries an icon-only button
(`.btn-team-share`, `images/random_icon/share_icon.png`) as does the InfoBook character
build hero (`.builds-share-btn`) and the rotation plan hero (`.rot-share-btn`, the same
`.builds-share-btn` art). All call `copyShareLink()` → `guideCopyText()` and
flash green/red for 1.2s, since there is no text label.
`simShareUrlForTeam()` builds
`/sim?t=<skinId>-<insight>-<level>-<portrait>-<chube>,…&name=…&lang=…` from the roster + slot
data (skin id is the equipped skin, or `01` when skins are hidden),
`simShareUrlForCharacter()` builds `/sim?c=<skinId>&lang=…`, and
`simShareUrlForRotation()` builds `/sim?r=<presetId>&lang=…`. All append the current
language. The export PNG sheet hides the share button (`.team-export-sheet .btn-team-share`).

**Caching.** `/sim` answers with `s-maxage=300` (five minutes), so a title or description
fix reaches Discord after one revalidation. `/api/og` — which no page references any more —
still uses the content-addressed scheme it always had: `&v=<sha1, first 10 hex, of
"<CARD_RENDER_VERSION>:<canonical query>">` with `s-maxage=31536000`, because Discord caches
an OG image by URL forever. `simVersion()` / `CARD_RENDER_VERSION` in
`api/_lib/sim/params.mjs` are kept for that endpoint and its tests; `/sim` no longer appends
`v`, so nothing there needs a bump when card layout changes.

**The renderer.** `@vercel/og` 0.6.8 on the **Node runtime** (not Edge: the Edge bundle cap
is 4 MB and the fonts alone are ~600 KB). 1.0.x crashes on Node 24
(`Dynamic require of "fs" is not supported`), so the version is pinned.

- `api/_lib/og/render.mjs` `renderOg({ query, origin })` — takes the **raw query string**
  (falls back to the argument itself), normalises it with `normalizeSim`, then loads art and
  builds the `ImageResponse`. `/api/og` therefore parses a link and a card identically.
- `api/_lib/og/cards.mjs` — the three card trees. The **team card is the parchment export
  card** (`P` palette in `theme.mjs`): one `.team-card`-style sheet with four slots of
  portrait + afflatus emblem + insight/Lv band + five portrait dashes + a side psychube,
  `+` placeholders for empty slots and the site footer. The **character card is the
  InfoBook's detail pane** (`BUILD` palette, `#B55829` frame, flat `#111111` field — the
  wallpaper was cropped past recognition at 1200x630 and read as noise): hero row (84px
  portrait, rarity diamonds, damage icon + role tags), the Portrait Value bars, Recommended
  Psychubes and the Resonance panel with its orange preset buttons. It is **1200x630 when a
  chart fills the sheet and shorter when it does not** — `characterCardHeight()` returns the
  natural height of the two loadout panels for the 85 heroes without a progression chart,
  so the sheet is never half empty and the preview keeps the `/sim` pane's proportions.
  `theme.mjs` also has palette, rarity colours, `h()` / `img()` / `frame()` / `safeText()`;
  `labels.mjs` — locale lookup from `content/i18n.json`.
- Satori's `objectFit` is not reliable: the 170x114 pattern glyphs were drawn stretched into
  the 44x44 `.build-pattern img` box, and even the corrected ratio came out muddy because
  resvg's bilinear downscale drops the 1px strokes. The fix is pre-scaled art: **the glyphs
  are 44px PNGs** in `assets/og/pattern/<shape>/<pattern>.png`, generated once by
  `scripts/og/pattern-icons.py` (Pillow, LANCZOS) from `images/shape_pattern/**`.
  `render.mjs` prefers them and only falls back to the originals. `assets.mjs`
  `imageSize()` still reads the PNG header, so a fallback glyph keeps its real ratio inside
  the fixed 44x44 box (psychube art is 180x214 in a 54x64 box — near enough to need no help).
- `safeText()` runs on every string the cards print: it maps the site's decorative
  codepoints (`✦ ★ ⌽ → …`) to ASCII and **drops anything the fonts cannot draw**, because
  an unknown codepoint makes satori attempt a Google-font download that 400s and kills the
  whole card. `builds.json` notes carry `⌽`/`✦`, and six heroes have a Cyrillic `nameEng`
  (`Авксивий`, `Вила`, `Енисей`, `Зима`); the Chinese name is the fallback there.
- Satori is **flexbox only**: no grid, no `box-shadow`, and every element with more than
  one child needs `display: flex`. Do not print `★` / `✦`: satori treats the codepoint as
  a missing glyph and tries a **dynamic Google-font download that 400s**. Rarity is drawn
  as gold pips instead.
- Art is fetched over HTTP from the deployment origin (`x-forwarded-host`), falling back to
  reading `images/**` from disk, then cached per instance as data URIs. That keeps the
  function bundle free of the asset cache.

**Fonts.** Satori only accepts TTF/OTF/WOFF (WOFF2 throws
`Unsupported OpenType signature wOF2`), so `assets/og/` ships:

| File | Covers |
|---|---|
| `be-vietnam-pro-400.ttf` / `-700.ttf` | Latin + full Vietnamese diacritics |
| `noto-sans-sc-400.ttf` / `-700.ttf` | **subset**: the Chinese glyphs a card can print |

Regenerate with `python scripts/og/fetch-fonts.py` (needs `fonttools`) after the roster,
the psychube names or the `i18n.json` card labels change — the subset is built from
`ArcanistMap.json`, `psychube_id.json` and the CN strings of `content/i18n.json`
(`og.*`, `card.portrait`, `card.resonance`, `builds.psychubes`, `afflatus.*`, `pattern.*`).
A missing glyph renders as tofu, not as an error.

**Data.** `data/og_index.json` (~130 KB) is generated by `scripts/sync/derive/ogIndex.mjs`
and joins, once, what a card prints: `ArcanistMap` (id + default-skin head icon),
`characters_by_rarity` / `characters_by_afflatus` (buckets), `character_profiles`
(`dmgType`), `character_reso_shape` (board shape), `content/builds.json` (pattern,
portrait, recommended psychubes, and the `resonance` preset **labels** — the codes stay in
`builds.json`) and `psychubes_data` (name + icon). Characters are keyed by **canonical
roster name** — `ArcanistMap` ships the game's own label (`Six`, `Thirty-seven`), which is
resolved through the `character_profiles` id. `sync:verify` asserts the roster/psychube
counts, the head paths, the pattern icons, the resonance preset labels and that every
recommended chube resolves to a key.

**Local development.**

```powershell
python serve.py                       # /sim works through index.html
node scripts/og/render.mjs            # writes .tmp-og/*.png, no server needed
node scripts/og/render.mjs team cn    # one case: <character|team|default|character-…> <lang>
```

`scripts/og/render.mjs` reads art from disk, so it works offline; it is the fastest way to
see a layout change. Its `CASES` use compact links (`c=` / `t=`) plus one `team-legacy`
case, so both parsers stay rendered.

**Deployment.** `vercel.json`:

- `rewrites`: `/sim` → `/api/sim`.
- `functions["api/og.js"].includeFiles`: `data/og_index.json`, `content/i18n.json`,
  `assets/og/**`.
- `functions["api/sim.js"].includeFiles`: `index.html`, `data/og_index.json`,
  `content/i18n.json`, `content/rotations.json` — no fonts, since it no longer renders a card.
- `images/**` is **not** bundled; `/api/og` fetches art over HTTP.

Paths are anchored to the module (`import.meta.url`), not to `process.cwd()`, so the same
code resolves `/var/task/...` in the bundle and the repo checkout in tests.

**Tests.** `editor/_test/og.test.mjs` (wired into `npm test`) covers `parseList`, the
name/psychube resolvers (EN, CN, case-insensitive, bare game id, unknown), `normalizeSim`
in all four modes and every link shape, compact round-tripping, chube alignment,
truncation, name sanitising, `langExplicit`, the canonical image query, the content hash,
the title/description strings and the label fallbacks. It never renders a PNG; satori's
WASM is not a unit-test dependency.

---

## 14. Planner (calculator, event shop and character progression)

The 23rd modal: an InfoBook-shaped window with **three mode tabs, Calculator, Character,
then Event**. Calculator (§15) is a pull ledger: what the reader holds and earns, a balance
curve over the span they pick with a dot per planned banner, a pity counter per pool family, and
the odds of P0…P5 for each banner's typed pull count; Character is a build plan — what each
arcanist still needs, what that costs in stamina once it is farmed, and what the reader
already holds so the route only pays the shortage (§"Warehouse"); Event prices the event
shop the global client is currently running. All three read generated data, so `npm run sync`
moves them to a new patch with no hand edit in `app.js` (the drop table in Character's farm
route is the one table whose numbers come from outside St-Pavlov — see §"The farm route").

```html
<button id="planner-tab-calculator">Calculator</button>
<button id="planner-tab-character">Character</button>
<button id="planner-tab-event">Event</button>
```

`setPlannerTab()` shows one pane and hides the others (`#planner-pane-calculator` /
`#planner-pane-character` / `#planner-pane-event`); the modal opens on whatever
`PLANNER_TABS[0]` is — Calculator — unless the reader left it on another tab (the choice is
remembered under `r1999_planner_tab_v1`, `loadPlannerTab()`). The panes are siblings in the same
`.planner-body`, and the phone header is the InfoBook's (title row 1, tabs row 2). A tab switch
also closes every lightbox it could have left open: the Character sheets (`plannerCloseSheets()`)
and the Calculator's three (`closeCalcPicker()` / `closeCalcInfo()` / `closeCalcHelp()`).

`renderPlanner()` dispatches on the active tab, and `setupPlannerListeners()` binds the tab
row once for all three (the Calculator's own wiring lives in `setupPlannerCalculator()`).

### Event tab

Data is `data/event_shop.json`, generated by
`scripts/sync/derive/eventShop.mjs` — so `npm run sync` moves the tab to a new patch with
no hand edit in `app.js`.

**What the tables say.**

- `activity107` is one row per goods slot: `product` and `cost` are `type#id#qty`
  strings, `maxBuyCount` is the purchase cap (`0` = unlimited), `isOnline` says the slot
  is switched on.
- `activity` is the catalogue row (display name, `isRetroAcitivity`).
- `language_prefab`'s `p_v<major>a<minor>_storeview_txt_title<N>` names the Nth section
  of that patch's shop (3.9: Divine Treasure / Ceremonial Offering / Regular Reserve).
- `type` selects the table (see `TYPE_TABLES`): `1` item, `2` currency, `4` character,
  `5` skin, `9` psychube, **`11` wilderness building (`room_building` → `images/items/building/<id>.webp`)**,
  **`13` wilderness land block (`block_package` → `images/items/block/<id>.webp`)**. `24` /
  `31` are unresolved and ship as `type24 #id` rather than as an invented name.
- **`type 13` is not a currency.** `3902`/`3903` exist in *both* tables; reading them out
  of `currency` labelled a wilderness plot "Tamer Badge" / "Perpetual Clef". The real rows
  are `block_package` `3902 Summer Haven Harbor`, `3903 Evergreen Ground I`, `3202 City of
  Light`, `3203 The Flow of Imagery I`. Per-block art comes from Myssal `propitem/blockpackage/`
  converted to WebP (`images/items/block/<id>.webp`), with `images/items/wilderness_icon.png` as fallback.

**Which shop is "current".** The client never deletes old shops and `activity107` carries
no date, so the patch is read from the activity id: `activityId / 100` is
`100 + major*10 + minor` (3.9 → `139xx`; a `1385xx` sub-batch is ignored). The newest such
patch that still has an online shop wins. Activity windows themselves are server-side, so
no open/close dates exist in client data. `13903 Hedone's Hoard` (Confetti Strip) is the
3.9 current shop; `13915 Musae's Store` (Marvelous Marble) and retro `13923 Glittering
Parlor` (Shard of Prophecy) ship beside it and are reachable through the modal's picker.

**Identity is the goods slot, not the product.** `uid` is the `activity107` row id,
because the same product can sit in two sections at different prices (Old Ticket 230 vs
750) and each carries its own cap.

**State.** `r1999_planner_v1` holds `{ patch, shop, limits, owned }`, where `limits` maps
`"<shopId>|<goodsUid>"` → quantity and `owned` maps `shopId` → the currency the reader says
they already hold (the Owned field). On load, a blob whose `patch` differs from
`data/event_shop.json`'s patch is **removed entirely** (the goods slots are activity rows,
so old picks cannot mean anything on a new shop); uids the shipped data no longer names
are dropped even within one patch. This is a planner, so an untouched capped row starts
at its **cap** (`maxBuy`) and an unlimited row (`maxBuy: 0`) starts at 0; an explicit `0`
is stored rather than deleted so it differs from the default. Reset deletes the shop's
entries, so every row falls back to its default.

**UI.** Cards, not rows: the grid is `repeat(auto-fill, minmax(112px, 1fr))` and each card
is art / clamped name / price / `[−][n/max][+]`. Conventions the owner pinned:

- The item art draws **no frame of its own** (no background, no border) and is 76px, since
  the game's item art already carries its border. `data/event_shop.json` emits the art path,
  so a psychube is `images/psychube_icon/<rarity>/<id>.png` like every other surface.
- The quantity box reads **`n/max`** (`1/1`, then `0/1`), `n/∞` when the slot has no cap;
  `data-max` carries the numeric cap for tests.
- A card planned at **zero reads as sold out**: `.is-soldout` greys the art and prints
  `Sold Out` / `售罄` / `Hết hàng` across it, and `plannerCards()` stable-sorts those to the
  end of their section. Stepping back up returns the card to its shop position. An
  *unlimited* row (`maxBuy: 0`, Regular Reserve's currency sink) starts at 0 and is never
  sold out — it has no cap to default to.
- A card's price carries the shop's currency icon on **its left** (`<icon> 1000`), and the
  toolbar total reads label → currency icon → number, with the reset button to the **right**
  of the number. Every figure goes through `plannerNumber()`, which adds thousands
  separators for the current language (`plannerLocale()`: en-US / vi-VN / zh-CN).
- A picked card is **not** tinted: `.planner-card.is-picked` does nothing on purpose, the
  `n/max` box already says what is planned.
- The name box is always two lines tall and `.planner-stepper` is `margin-top: auto`, so
  every card in a grid row lines its stepper up whatever the name wrapped to.
- Section bars are the Appearance modal's `.archetype-section-header` /
  `.archetype-section-title`, so "Divine Treasure" is the same object as "DISPLAY FILTERS".
- The shop picker is a native `<select>` with `appearance: none` and an inline SVG caret,
  so it matches the modal instead of showing the OS arrow.
- **The card is also a button.** A press on the art, the name or the price opens the
  quantity popup (`#planner-slider-modal`, `openPlannerSlider()`), which is the fast way to
  set a quantity against a big cap; the `−`/`+` buttons step by one and stop propagation, so
  a stepper press never opens the popup. The popup's art is `item.icon` at 54x64 for a
  psychube, 54x54 otherwise, behind the rarity plate.

**The Owned field.** `#planner-owned-input` sits in the Event tab's toolbar
(`.planner-toolbar-tail`) and says how much of the shop currency the reader already holds
per shop (`plannerOwned`, `shopId → number`, saved in `r1999_planner_v1`). The field reads
`OWNED [icon] [n]`: the shop's own currency art is drawn **inside the input's left edge**
(`.planner-owned-field` / `.planner-owned-icon`, 16px, absolutely placed at `left: 6px`,
`pointer-events: none`) so it sits immediately left of the figure, and `.has-icon` reserves
its room (`padding-left: 28px`, `text-align: left`). That keeps the number and its unit one
control, the same order every tooltip line below prints. The icon is `hidden` (and the
padding dropped) when the palette row resolves to nothing.

Its tooltip is the character card's **`.char-tooltip`** surface with one difference: it is
`position: fixed` and placed by `setupPlannerOwnedTooltip()` **under the cursor**
(`pointerenter` / `pointermove`), flipping to the left/up edge so it never covers the field;
`.is-visible` is the switch, exactly like `setupPatternTooltip()`. Focus anchors it under
the field for a keyboard reader. The head prints the currency name (`#planner-tooltip-currency`,
hidden with `:not(.has-head) .ct-head` when there is none). Each body line is the same three
parts — **label → art → figure** — so the icon always sits immediately left of the number it
counts:

| Line | Label | Art | Figure |
|---|---|---|---|
| still need | `#planner-tooltip-need-label` | `#planner-tooltip-need-icon` (the shop currency) | `#planner-tooltip-need` |
| stamina | `#planner-tooltip-stamina-label` | `images/random_icon/Stamina.webp` | `#planner-tooltip-stamina` |

`setPlannerTooltipLine()` splits the translated sentence at its placeholder
(`planner.stillNeed` at `{n}`, `planner.staminaCalcRoaring` at `{stamina}`) so the label
text and the figure can be separate nodes with the art between them, while the translators
still own the whole sentence. The stamina figure is `ceil(need / 15)` stamina followed by
the days at **the Activity settings' rate** (`plannerActivityStamina()`) and at the same
rate with a Roaring Month forced on (`plannerActivityStaminaRoaring()`), both through
`plannerNumber()`. The stamina art is a WebP committed at that path —
`images/random_icon/` is hand-added UI art, not a synced cache.

**The open tab is remembered.** `setPlannerTab()` writes the active tab to
`localStorage["r1999_planner_tab_v1"]` (`"character"` / `"event"`), and `initApp` runs
`loadPlannerTab()` alongside `plannerLoadChars()`, so the modal reopens on the tab the
reader left instead of jumping back to Character. It is a UI preference, not part of either
plan blob, so a patch wipe leaves it alone; a blocked storage simply opens on Character.

**Assets.** `scripts/sync/assets.mjs` `eventShopAssets()` copies the shop's icons into
`images/items/icon/` and `images/psychube_icon/`; `prune-images.mjs` `eventShopNeeded()`
is unioned into both groups, so a slot the data names is never pruned.

**Verify.** `scripts/sync/verify.mjs` asserts the `event_shop` shape (slot uniqueness, real
section names, every icon present) plus the wilderness rules above. `editor/_test/ui.test.mjs`
drives the modal itself: the two tabs and the Character default, the Event panes' section
names, the card layout (76px art with no chrome of its own, the price under the name, the
`[−] n/max [+]` stepper), defaults at cap, unlimited climbing, separate quantities per slot,
sold-out label + reordering, reset, persistence, patch wipe, the toolbar order, the card's
currency icon, the row alignment and the Owned field's icon + tooltip.

### Character tab

The build half of the modal, and its stamina half too: the arcanists still to be built, what
each one costs, and the **farm route** that pays for every enabled one in stamina.

**It is the only plan surface.** The InfoBook's character pane used to carry its own
"Upgrade Materials & Progression" / "Total Required Materials" panel (level + insight pips,
resonance from→to, pattern, euphoria, mastery, then the summed bill); it was removed on
2026-11-15 because the Planner asks the same questions with a goal, a stamina cost and a
route, so the InfoBook now shows the build (hero, skills, notes, charts, psychubes,
resonance codes) and nothing that is a bill.

**Shape.** Six layers over one pane, so a 30-arcanist plan still fits in one window:

| Element | What it is |
|---|---|
| `#planner-char-rail` | the plan as a **grid of head icons**, nothing else |
| `#planner-char-editor` | one arcanist's panel (lightbox): from → to controls, the Euphoria · Mastery group, the Frequency picks, their bill |
| `#planner-goal-sheet` | the whole plan's bill, added up (lightbox) — the bill and nothing else |
| `#planner-activity-sheet` | the stamina budget (lightbox) |
| `#planner-wilderness-sheet` | the Wilderness idle board (lightbox, §"Wilderness") |
| `#planner-warehouse-sheet` | the stock the reader already holds (lightbox, §"Warehouse") |
| `#planner-picker` | Add Character (lightbox) |
| `#planner-farm` | the farm route, under the grid |

**Left press edits, right press leaves out.** A tile's `click` opens the editor
(`openPlannerEditor`); its `contextmenu` flips `plan.enabled`
(`plannerToggleCharacterEnabled`). A disabled arcanist keeps its settings and stays in the
grid — dimmed (`.planner-char-tile.is-disabled`: `opacity: .32` + `filter: grayscale(1)`, and
its rule drops from the site orange to grey) —
but drops out of the Goal bill and out of the farm route, so a reader can build one arcanist
now and file the rest away with one press each.

All six panels are `.planner-sheet` lightboxes over the tab only: `position: absolute;
inset: 0` inside `#planner-pane-character`, so a reader on the Event tab never sees them, and
`position: fixed` on a phone (an absolutely positioned overlay would scroll out from under
the reader). Every closer carries `data-sheet="<id>"`, and a press on the backdrop closes it
too (`plannerOpenSheet()` / `plannerCloseSheets()`).

**No blurred backdrop in the Planner.** `.modal-backdrop` blurs the page behind it
(`blur(3px)`) for the site's own windows, but the Planner's five sheets, the two Reset
confirmations and the Event tab's quantity editor all sit on a surface that is already
dimmed, so `#planner-modal.modal-backdrop, #confirm-modal.modal-backdrop
{ backdrop-filter: none }` leaves a plain scrim and the wallpaper stays legible. The
quantity editor's `.planner-slider-backdrop` is `rgba(0,0,0,.65)` with no filter at all.
A test asserts `none` on all four and `blur(3px)` on `#builds-modal`, so the rule cannot
leak to a window that should keep its blur.

**Every sheet is the Character Setting modal's own card.** `.planner-sheet-card` wears
`#edit-modal`'s frame — `--panel-bg` over `images/background.png`, the `#B55829` border,
`radius 0 20px 0 0`, the orange glow — at **`max-width: 440px`** (the picker is `680px`,
because it is the Manage roster), so a Planner panel and the mainboard's character editor
read as the same object at the same width. The head is `#edit-modal`'s
`.archetype-modal-header` too: `#212121` above a 1px `#D05126` line, the title in the same
26px Georgia. There is **no dark wash** over the wallpaper — an earlier round stacked a
`linear-gradient` scrim on it, which made a sheet look like a different card. The body is
`.archetype-modal-body` (`padding: 16px 22px 20px`, `display: flex; column; gap: 12px`).

The **settings inside a sheet are `#edit-modal`'s own `setting-group`s**. `#edit-modal`
scopes those rules to itself, so a sheet — which is not inside that modal — repeats them in
`.planner-sheet .setting-group` / `.setting-label` / `.setting-val-display` / `.check-text`:
12px bold caps at `#BFBFBF` with 0.5px spacing, the value in 13px gg sans `#E5E7EB`, every
group ruled off with `padding-bottom: 10px` + a 1px `rgba(255,255,255,.06)` line. A test
asserts the computed values match the real modal's, so the two cannot drift.

- The **editor** goes further and prints `#edit-modal`'s header markup:
  `modal-char-preview` + `#planner-editor-portrait` + `modal-char-title`, with the Remove
  button (`#planner-editor-remove`, a real `btn` reading `planner.remove` / "Remove" /
  "Xoá" / "移除") in the name row and the close button at the end of the header.
  `renderPlannerCharacter()` fills the portrait and the name only: the rarity plate and the
  old `#planner-editor-sub` status line (`0 Lv.1 → III Lv.30`) were removed on 2026-11-14 —
  the plan's own numbers are the settings under the head, so repeating the goal there said
  nothing twice. The body carries no head of its own and no second remove button.
  `.planner-editor-header` is the same `#212121` band with the same orange `::after` line
  and the same 26px Georgia title. It is a `display: flex; flex-wrap: nowrap` row — portrait
  + name + Remove on the left, the close button at the card's right edge — and at ≤768px it
  overrides the modal head's own `flex-wrap: wrap` + 44px gutter, which had pushed the close
  under the name on a phone. The name row wraps its Remove button only at ~360px.
- Every from → to control is a `setting-group`: label + value on one `setting-label-row`,
  the control under it. The editor is **five groups in one column** — Insight, Level,
  Resonance, `Euphoria · Mastery`, Resonance Pattern — because the card is modal-wide
  (440px), so `.planner-char-controls` is `grid-template-columns: 1fr` (it used to be
  `repeat(auto-fit, minmax(300px, 1fr))` when the card was 860px wide).
- **Insight is four tier pips and every bounded number is a slider — the InfoBook's own
  controls.** Both ends of each are drawn, because a step is a range:
  - `plannerInsightPicksHtml()` emits `.planner-insight-picks` → two `.planner-insight-row`s,
    each a `.planner-field-mini` label (From / To) over a `.char-mats-ins-boxes` run of
    `.char-mats-ins-btn` buttons, with `images/insight_icon/I<n>.png` art — the same tier
    art the rest of the app uses. A pip carries `data-set` (= the field) and `data-value`
    (= the tier), draws
    `.is-active` on the current one and `aria-pressed`. The current row runs I0…cap and the
    goal row I<cur>…cap, so a tier the plan cannot step back to is not offered.
  - `plannerLevelSlidersHtml()` emits `.planner-level-sliders` → two `.planner-level-row`s,
    each a `input[type=range].custom-slider` (`data-slider` = the field, min/max from
    `getMaxLevelForInsight`) with the figure in `.psychube-level-number` (`data-number`).
    That is the InfoBook's level row: a 5★ arcanist has 180 levels, which no select can
    offer. A drag is painted by `plannerPreviewField()` on `input` (readouts and thumbs
    only, no rebuild, so the thumb never vanishes under the finger) and committed by
    `plannerSetField()` on `change`, which clamps and re-renders. A pip press goes through
    `plannerSetField()` directly. Both hand focus back to the same control afterwards.
  Resonance and Mastery are the same slider pair through the same builder
  (`plannerResoSlidersHtml()`, `plannerMasterySlidersHtml()` → `plannerSliderGroupHtml()`),
  so **the editor carries no native select at all**: Level's ends come from
  `getMaxLevelForInsight`, Resonance's from `plannerResoMax(insight)` (so the pair follows the
  insight step), and Mastery's are a flat 0…4 with both ends `disabled` until a facet is
  ticked. `PLANNER_SLIDER_FIELDS` is the one table that prints each end (`Lv.N` / `RN` /
  plain), so the panel and the drag preview cannot disagree. Mastery passes `wrapper` so it
  opens a `.planner-subsetting` instead of a second `setting-group` — it already lives inside
  the Euphoria · Mastery group.
- **Euphoria and Mastery are one setting, ticked then ranged.** The game only offers a
  mastery tier once a Euphoria facet is on, so `plannerEuphoriaMasteryHtml()` draws the
  facets as the modal's own `.check-container` boxes (`data-euphoria` on the `<input>`, wired
  on the detail pane's `change` not `click`) over a `.planner-subsetting` mastery slider pair that
  is `disabled` — with `planner.masteryNeedsEuphoria` as its hint — until one box is ticked.
  A facet draws the tree's **own Euphoria portrait** (the same 64px thumb the Character
  Setting modal uses) instead of a text label; the name goes in the `title` / `aria-label`,
  and only a tree without art falls back to `.planner-euphoria-label` with the name in text.
  `plannerClampPlan()` enforces the same rule on the data (`masteryCap = plan.euphoria.length
  ? 4 : 0`), applied *after* the euphoria ids are filtered, so unticking the last facet drops
  whatever mastery the plan carried. Euphoria used to be a row of portrait tiles
  (`.planner-euphoria-tile`); those are gone, and none of the ticks are wrapped in a plate
  of their own.

**Every number is already generated.**

- `data/characters_mats_required.json` carries the step costs by canonical name: `insight`
  (tier 1..N), `resonance` (2..N), `euphoria` (one entry per facet, `id` = the E tier),
  `mastery` (level 1..4) and `frequency` (one entry per craftable resonance pattern, in game
  order, `id` = the game's `styleId` 1..5 and `name` = the pattern's own name). Each step is
  `[{ material, quantity }]`, material names as `data/items.json` spells them.
- `data/pattern_costs.json` is the same frequency bill keyed by pattern name, so the Planner's
  frequency picker can price one pattern without walking the roster.
- `data/items.json` supplies the art (`images/items/icon/<id>.png`) and the names.
- **Level EXP comes from `character_cosume`**, which prices every `(rare, level)` pair:
  `data/progression_levels.json` (`{ groups: [{ rarities, insight, levels: { "N": { dust,
  sharpodonty } } }] }`, 10 groups / 410 rows, 5★+6★ share a curve, 2★+3★ another). Its
  `level` column is cumulative over the four insight tiers (a 6★ runs 1..180), so the band
  offset — 0 / 30 / 70 / 120 — is the only translation, and the row for a level is the cost of
  *reaching* it. `app.js` `levelCostGroup()` /
  `levelCostToLevel()` / `levelCostBetween()` / `levelExpBetween()` read it, and the Planner's
  Character tab calls `levelExpBetween(rarity, 0, 1, insight, level)` so a partially levelled
  arcanist is billed the real per-level curve (the InfoBook's own "Upgrade Materials &
  Progression" panel used to ask the same question and prorated the last band linearly
  instead — it was removed on 2026-11-15 because the Planner now owns the whole plan).
  `npm run sync:verify`
  asserts the ten groups, the 2..max level range, positive integer costs, full
  rarity/insight coverage and the band totals (5★/6★ `27700/15080`, `100200/53100`,
  `406700/137200`, `810880/400600`; 4★ `20680/11200`, `75040/39720`, `305020/102780`;
  2★+3★ `16620/8930`, `60120/31860`, `244020/82320`). Those totals are the ones the panel
  had always shown, which is what proved the offset reading of the table.

**Frequency is the resonance-pattern system.** The five tiles are `talent_style`'s craftable
patterns for the arcanist's `talentMould` board (Placidity, `styleId 0`, is already on the
board and is not offered), priced by `talent_style_cost` per hero. A tile draws the pattern's
own glyph (`images/shape_pattern/<shape>/<pattern>.png`) with its name underneath and the bill
in the tooltip. `derive/patterns.mjs` owns the mapping and `sync:verify` asserts that
`frequency[].materials` and `pattern_costs.json` are byte-identical bills, that every pattern
name exists in `shape_patterns.json`, and that all 139 arcanists carry five of them.

**A plan** is one object per arcanist:
`{ name, enabled, curInsight, curLevel, goalInsight, goalLevel, curReso, goalReso, curMastery,
goalMastery, euphoria[], frequency[] }`. The bill is the difference between the two states:
every `insight` tier after `curInsight` up to `goalInsight`, every `resonance` step after
`curReso`, every `mastery` level after `curMastery`, the picked euphoria facets and frequency
nodes, plus `levelExpBetween()` for the levels in between. A plan whose current state equals
its goal therefore bills **nothing** — the costs are steps, not a fixed package.

**Clamps.** Resonance is capped by insight the way the game caps it (R0 at Insight 0, then
R5 / R10 / R15 — `getMaxResonanceForInsight`), **mastery is 0..4 only once a Euphoria facet is
ticked and 0 otherwise** (the `masteryCap` above, so unticking the last facet zeroes it), the
current state never sits above the goal, and a level is capped by its insight (30/40/50/60).
`plannerClampPlan()` applies all of it on load and after every change, so a hand-edited
localStorage blob cannot produce an impossible plan.

**The defaults** of a freshly added arcanist are level 1 / Insight 0 / R0 / mastery 0, with
the goal at the arcanist's own cap (Insight III Lv.60 for 5★/6★, Insight II Lv.50 below
that) and the goal resonance at R10 (a full board). **Quick goal** is the usual "can fight
now" breakpoint: 5★/6★ → Insight III Lv.30, everything else → Insight II Lv.50, both at R10.
`enabled` starts `true`; anything but an explicit `false` counts as enabled
(`plannerEnabledChars()`), so a blob written before the flag existed keeps every arcanist.

**State.** `r1999_planner_characters_v1` holds `{ chars, selected }`. Unlike the Event tab's
picks it is **not patch-stamped**: a build plan spans patches, so an update must not wipe it.
Unknown arcanist names (no `characters_mats_required` row) are dropped, duplicates collapse,
and every number is clamped on load, so a stale blob still opens.

**Data sources the tab needs in order.** `getCharacterMats(name)` (from
`charactersMatsData`, filled by `buildInfoBookData`), `characterDb[name]` for the head icon
(filled by `buildArcanistMap`), `charactersMatsData` keys for the picker roster (highest
rarity first, minus what is already in), `levelCostGroups` (filled by
`buildLevelCostData`), and `plannerFarmData` (filled by `buildPlannerFarmData` from
`data/stages/farm.json`). `initApp` therefore runs, in this order:

```js
buildEventShopData(await readJson(eventShopRes));
buildLevelCostData(await readJson(levelCostsRes));
buildPlannerFarmData(await readJson(farmStagesRes));
plannerLoadActivity();
plannerLoadWilderness();
plannerLoadWarehouse();
plannerLoadChars();
loadPlannerTab();
```

— a missing fetch just leaves that layer empty (no farm table = the route says it could not
be worked out; no level table = the goal stays at level 1) instead of crashing the page.

**UI conventions** (they mirror the Event tab on purpose, so the two panes read as one
modal):

- The toolbar is `#planner-char-count` (`{n} in the plan`) + the Activity button
  (`#planner-activity-btn`: a normal `btn btn-secondary` like Goal, carrying the label and the
  stamina a day is worth — **no gear icon**) on the lead side, and Add Character
  (`#planner-char-add`) / Goal (`#planner-goal-btn`) / Reset (`#planner-char-clear`,
  icon-only) on the tail. The figure reads **`240/day`**: `#planner-activity-value` is the
  number and `.planner-activity-unit` the `planner.perDay` unit beside it (`/day`, `/ngày`,
  `/天`), so the button says what it counts. `.planner-char-scroll` is the **one** scroller of
  the tab and holds `#planner-char-rail` → `#planner-rail-hint` → `#planner-farm`.
- **A tile is a head icon and nothing else** — no name, no rarity plate, no selection frame
  of its own. It is **square** (`border-radius: 0`) and its rule says whether the arcanist
  counts: **`#D05126` (the site's orange) while `enabled`**, `#504F4D` once filed away
  (`.is-disabled`, hover `#7A7876`), and `#ED7D31` on hover of a live one — so "in the plan"
  reads off the border instead of only off the dimming. `.planner-char-rail` is
  `grid-template-columns: repeat(auto-fill, minmax(64px, 1fr))` with a 1:1 aspect ratio, so
  the grid is 69px tiles on a desktop and 54px on a phone. `title` / `aria-label` carry the
  name, `aria-pressed` carries `enabled`. Eight roster heads have no art; the tile then draws
  an empty `<span>` in the same box instead of a broken image. A tile emits **no `is-selected`
  class at all** (removed 2026-11-14): the border belongs to `enabled`, not to whichever
  arcanist happens to be open, and the rail paints nothing per-selection.
- A lightbox head is `.planner-sheet-head` + `.archetype-section-title`, and its body is
  `.planner-sheet-body` (`flex: 1; min-height: 0; overflow-y: auto`), so the picker's roster
  scrolls inside a fixed card instead of pushing the modal taller.
- **The empty plan is one sentence across the pane, not a grid cell.** `plannerCharRailHtml()`
  emits `.planner-rail-empty`, and because the rail *is* the grid that paragraph would otherwise
  take the first 64px column and wrap itself into the top-left corner. It spans every column
  (`grid-column: 1 / -1`) with `text-align: center` and `34px` of vertical padding, so it reads in
  the middle of the tab — the same place the farm route's "Nothing left to farm." sits.
- Empty panes print `.guide-empty`; material lists use `.planner-mat-grid`
  (`repeat(auto-fill, minmax(64px, 1fr))`).
- **A material card is only the item sticker, and it is `64px`.** `plannerMatCardHtml()` emits
  `.item-sticker` (the game's art over its rarity frame from
  `images/items/border/<rarity>.webp`, art from `images/items/icon/<id>.png`) at **64×64**
  with `.item-sticker-qty` printing the quantity bottom-right — **no name under it and no card
  box around it**, because the art already carries its border and the bill is meant to read as
  a wall of art. The frame, the art and the badge scale together as one object: the badge is
  `10px` at that size. It is the size the game's own material list reads at, so a bill is a
  wall of the same art everywhere (an earlier round drew them at 96px, which read as
  oversized). The name lives in the `title` and the tests
  never need it. The quantity in the badge is the compact form `formatMaterialQuantity()`
  prints (`894k`, `1.3m`); the exact figure is on `data-qty` and in the
  tooltip, and the tests read `data-qty`, never the badge. A material with no art falls back to
  `.planner-mat-art-empty` (a dashed box). The farm route's drops (`plannerFarmStickerHtml`)
  are the same sticker sized by their grid column, and the shop rows at 48px.
- The section bars are the Appearance modal's `.archetype-section-header` /
  `.archetype-section-title`.
- **Goal** (`#planner-goal-sheet`) is the whole plan's bill added up
  (`plannerGoalMaterials()` → `sortMaterialsByCategory`, so the grid reads in the game's own
  category order) — **and nothing else**. It used to open on a `{n} in the plan` header with
  `×{materials}` beside it and a row of the counted arcanists' head icons under a "Materials
  needed" bar; the owner had all of that removed. `plannerGoalHtml()` now returns
  `plannerMatGridHtml(...)` and no more, so the sheet is its title row over a wall of art. It
  lists enabled arcanists only; an empty plan says so, and a plan where every arcanist is
  filed away says "Nothing left to farm."
- **The picker** (`#planner-picker`, "Add Character") is the **Manage modal's own roster**,
  drawn with the Manage modal's own pieces: a `.roster-toolbar` row holding `.search-input`
  (`#planner-picker-search`) and a `.filter-btn-group` of five rarity chips
  (`#planner-picker-rarity`, `plannerPickerRarities` — press one or more to narrow, press again
  to widen), over a `.roster-grid` of `.roster-char-item` tiles carrying `.roster-avatar-box` +
  `.roster-avatar-img` + `.roster-char-name` (`data-pick` for the press handler; eight roster
  heads have no art, so the box is the requirement, not the image — and it carries no
  `is-owned` class, because the Planner has no ownership state). `plannerPickerNames()` walks
  `characterDb`, which already drops excluded characters and the dummy `9998`, and then guards
  again with `isCharacterExcluded(name)` plus the future-sight flag, so **an excluded character
  (Schneider) can never be added to a plan**; it is sorted with `compareUnownedCharacters` and
  labels rarity with `getCharacterRarity`. `setPlannerTab()` closes it, and so does the
  backdrop, the close button and picking a name.
- **The toolbar is one row for as long as it fits, and stacks once it does not.**
  `.planner-toolbar` wraps, and `#planner-char-count` + the Activity button (`lead`) sit
  opposite Add Character / Goal / Reset (`tail`) with `margin-left: auto`. At ≤768px the
  tail keeps its own width (`margin-left: auto; width: auto; justify-content: flex-end`), so
  a tablet is still a single 51px bar; the tail only takes a full row of its own
  (`margin-left: 0; width: 100%; justify-content: space-between`) below **560px**, where the
  lead and three buttons stop fitting. Pushing the tail to 100% at 768px was the earlier
  behaviour: it spread three buttons across ~450px of empty bar and cost the scroller a whole
  row (91px toolbar instead of 51px). A test drives 768 and 640 and asserts one row, ≤60px of
  toolbar and a ≤14px right inset.
- On a phone (≤768px) the grid keeps its icon layout and the **whole tab scrolls as one
  column** (grid → farm route) with the toolbar on top, so there are never two nested
  scrollers. The bill stickers step down to 56px (52px under 560px, badge `9px`), and a farm
  drop is sized by its grid column, never back to the old 38px thumbnail.
- **The farm grid is never forced to one column.** `.planner-farm-grid` is
  `repeat(auto-fill, minmax(200px, 1fr))` at every width, so it reads 4 cards on a 1024px
  modal, 3 at 900–768, 2 at ~640–500 and 1 on a phone — the shape follows the space instead
  of a breakpoint. (It used to drop straight from 3 to 1 at 768px, which threw away two
  columns of width a tablet clearly had.) `150`-odd px of card, its 3-up drop row
  (`.planner-farm-drops` is a fixed `repeat(3, minmax(0, 1fr))`) and the Wilderness card are
  the floor, which is what `minmax(200px, 1fr)` encodes.

### Activity settings

Kornblume's own modal, reduced to the two things the reader can actually choose. The figure is
what the whole tab divides by, so the route's day count follows it.

```js
let plannerActivity = { roaringMonth: false, weeklyActivity: false };
```

`plannerActivityStamina()` = `240`, `+60` for a Roaring Month, `+floor(240 / 7)` (`= 34`) for a
full weekly bar — 240 by default, 334 at most, `plannerNumber()`-formatted into
`#planner-activity-perday` and the toolbar button. **Lazy mode and the Clear-Drop refills are
gone** (owner's call, this round): they were Kornblume's own scheduling model, and this app has
no warehouse to schedule. `plannerActivityCost()` and `PLANNER_REFILL_COST` went with them.
`plannerActivityStaminaRoaring()` is the same day with a Roaring Month forced on, which is
what the Event tab's Owned tooltip compares against.

**The word for the resource is Activity, and the Vietnamese locale keeps the game's own nouns
in English** (owner's call, 2026-11-14). The game calls the stamina bar *Activity* — currency
`4` is "Cellular Activity" — so `planner.farmTotal` reads **`Total Activity`** in every language
(used to be "Total stamina"), and the three sentences that print a figure say `Activity` too:
`planner.activityPerDay` (`240 Activity / day`), `planner.staminaCalc`, `planner.staminaCalcRoaring`.
In `vi` these five words stay English while the sentence around them stays Vietnamese
(`Cài đặt Activity`, `{n} Activity / ngày`, `Activity {stamina} ({days} ngày)`); likewise
`planner.wilderness` → **Wilderness**, `planner.dustBellTowers` → **Dust Bell Towers**,
`planner.sharpodontyMarkets` → **Sharpodonty Markets** and `planner.vigor` → **Vigor** (they were
`Vùng hoang dã`, `Tháp chuông Bụi`, `Chợ Răng Nhọn`, `Sinh khí`). A reader who plays the game
knows those as the strings the game prints, so translating them only made the Planner disagree
with the client. Do not "fix" them back to Vietnamese. The rest of the tab is still translated —
`Lộ trình farm`, `Mục tiêu`, `Thu nhập mỗi ngày` — and `cn` is left exactly as it was
(`总体力`, `活动设置`); the owner only asked about `vi`, so no Chinese wording was changed.

The panel is **one `setting-group`**: a label + value row (`#planner-activity-perday`, the
whole day, e.g. "240 Activity / day") over a `.planner-check-list` of **two tick boxes**
(`#planner-set-roaring`, `#planner-set-weekly`, each the Character Setting modal's own
`.check-container` + `.check-box` + `.check-text`, wired on `change`), which is how the owner
wants a boolean drawn — the Off / On `toggle-group` pair it used to carry was too heavy for
what is a two-item checklist. `.planner-check-row` is `flex-direction: row-reverse` so both
boxes line up in one column at the card's right edge instead of trailing their own text.

It is saved to `r1999_planner_activity_v1` (`plannerSaveActivity` / `plannerLoadActivity`). It
is a **UI preference, not part of the plan**: the build plan carries no patch stamp and neither
does this, so a patch update leaves both alone.
`plannerSetActivity(patch)` re-renders the readouts and **redraws the cached route** — the
solve does not change, only the day count — and `syncPlannerActivitySheet()` is called from
`renderPlannerCharacter()`, so a language switch re-labels the panel with the rest of the tab.

**The On/Off pair used anywhere in a sheet is `#edit-modal`'s own switch.**
`.planner-sheet .toggle-group` is the `#111111` track over `#676767`, and
`.planner-sheet .btn-toggle.active` is `#D05126` with `#FFFFFF` text — the Wilderness
board's on/off control and any later switch read as the same object as the mainboard's editor.
A test reads the computed pair after the 0.2s transition settles.

### Wilderness

The idle board: three **Dust Bell Towers** and three **Sharpodonty Markets**, each built to a
level 0–6, plus a Vigor bonus. It is Kornblume's `PlannerWilderness.vue` +
`processSharpoAndDust`, and it exists because a reader's board pays Dust and Sharpodonty every
day whether the Planner knows about it or not. **Only Dust and Sharpodonty come out of it**,
and **there is no Lazy mode**: it was a clock assumption (Kornblume collected 20 of the day's
24 cycles if you only log in once), and the owner had it stripped — the board is now just the
buildings, the Vigor, and the two figures.

```js
let plannerWilderness = { enabled: false, dust1..3: 6, gold1..3: 6, vigor: 50 };
const PLANNER_WILDERNESS_DUST = [0, 120, 150, 175, 210, 240, 270];  // per level 0..6
const PLANNER_WILDERNESS_GOLD = [0,  60,  75,  80,  96, 108, 120];
```

`plannerWildernessOutput()` = `ceil(sum(levels) × (1 + vigor/100) × 24)` for Dust and
Sharpodonty separately. A full Lv.6 board at the default Vigor 50 is **29,160 Dust / 12,960
Sharpodonty a day**; at Vigor 0 it is `19,440 / 8,640`. It is off by default, so nothing
changes until the reader turns it on.

**Vigor is a typed figure, not a capped slider.** The board's Vigor bonus is a number input
(`#planner-wilderness-vigor`, `.planner-vigor-row` / `.planner-vigor-input` /
`.planner-vigor-unit`) with the `%` beside it, defaulting to **50** — there is deliberately
**no upper clamp** (the game's own ceiling is not 50; the field accepts 120 and anything
else the reader types). `plannerWildernessVigor()` normalises with
`Math.max(0, Math.round(n))`, and an absent stored value falls back to 50 rather than 0.
`input` only previews the payout; `change` commits and re-solves, so one edit is one solve.

**It is not stamina, and it is not a warehouse.** The solve has no "money already in hand"
concept, so the payout is fed in as a **rate**: every stage's Dust/Sharpodonty coefficient gains
`wildDaily × stageCost / plannerActivityStamina()`, which is what one run's share of a day is
worth. The route therefore needs fewer Dust runs, and the answer still reads in stamina, which
is the only unit the tab reports. Because the rate depends on the day length, the **signature
carries both** (`plannerWildernessSignature()` → `wild=<dust>:<gold>:<staminaPerDay>`), so
changing Activity settings re-solves too.

**Where it lives.** `#planner-wilderness-sheet` is a lightbox opened from a plain **text**
button on the farm route's own title bar — `.planner-farm-actions` at the right end of the
"Farm route" header, where it is the **second** of the bar's two switches: Warehouse
(`#planner-farm-warehouse`) comes first, Wilderness (`.planner-farm-toggle`,
`#planner-farm-wilderness`) to its right. It is the word "Wilderness" in the button's own
10px caps, no icon —
the board's art lives inside the sheet — and it carries `is-active` (brighter border, a
tint and white text) while the board counts. The sheet is the same `setting-group` stack as
Activity: an on/off pair drawn as `#edit-modal`'s own `.btn-toggle` switches
(`#FFFFFF` on `#D05126` for the chosen side), three level selects per building kind, the
Vigor number box, and a `#planner-wilderness-output` readout of the two figures — five
groups, no Lazy switch. State is its own blob, `r1999_planner_wilderness_v1`, loaded by
`plannerLoadWilderness()` — which `initApp` must call **between `plannerLoadActivity()` and
`plannerLoadChars()`**, or the board opens switched off after every reload (it did, until
this was fixed).

### Warehouse

The other half of the same question. Wilderness says what the board *pays*; the Warehouse says
what the reader **already holds**, and the solve only prices the shortage. It is Kornblume's
`PlannerWarehouse.vue` + `composables/warehouse.ts` + the `warehouse.forEach` block in
`glpkSolver.ts`, reduced to what this app needs: no event-shop import (the Planner has no
"materials from this event" action), no `localStorage` snapshot plumbing (this app already has
one blob), and no flex Insight Caskets (this app's bills name their tiers directly).

**It is stock, not a buff.** The solve subtracts it from the bill:

```js
const quantity = (Number(raw) || 0) - plannerWarehouseOnHand(material);
if (!(quantity > 0)) continue;          // fully covered: no constraint, no run
```

and a recipe input that is not itself a bill line gets its balance row lowered instead of
zeroed (`{ material, quantity: -plannerWarehouseOnHand(material) }`), so stock can pay for a
craft rather than a run. A 6★ Resonate Material still collapses into the Crystal Caskets it
costs, and the casket total is reduced by the caskets held — which is why recording one
`Interlaced Shudder` removes the `Crystal Casket 1` line from the Oneiric Shop.

**What it can hold.** `plannerWarehouseRoster()` walks every material a bill can name — the
four steps of `characters_mats_required` (insight, resonance, euphoria, mastery), the five
frequency patterns, plus `Dust`, `Sharpodonty` and `Crystal Casket` — and keeps the ones
`data/items.json` resolves, ordered by `sortMaterialsByCategory`. That is **73 slots** over
five families: Currency, Resonate Materials, Insight Materials, Choice Pack, Euphoria
Materials. It is built from the shipped bills rather than a hand list, so a new material joins
the wall when the patch bills it.

**State.** `r1999_planner_warehouse_v1` is a plain `{ "<material>": qty }` map holding only
non-zero rows, capped at `PLANNER_WAREHOUSE_MAX = 999999`. Like the build plan it is **not
patch-stamped** — stock outlives a patch — but `plannerLoadWarehouse()` normalises each key to
the shipped spelling and drops a material no bill names any more, and `plannerSetWarehouse()`
writes the clamped figure back into the box so a rejected keystroke cannot stay on screen.

**It is part of the solve signature.** `plannerFarmSignature()` returns
`<bill rows>§<wilderness sig>§<plannerWarehouseSignature()>`, because stock changes the answer
the way a Dust Bell Tower does. Recording a figure therefore re-solves; re-typing the same
figure does not.

**The sheet.** `#planner-warehouse-sheet` is the sixth lightbox over the Character tab, opened
from the **first** plain **text** button on the farm route's bar (`#planner-farm-warehouse`, in
`.planner-farm-actions` to the left of `#planner-farm-wilderness`), carrying `is-active` while
anything is recorded. It wears the same `.planner-sheet-card` frame as every other sheet but at
**680px**, the roster picker's width, because it is a wall of slots rather than a stack of
settings — `.planner-sheet .planner-warehouse-card` is scoped so it outranks the 440px base
rule that comes later in the file. A slot is the 64px item sticker (no hover lift, it is not a
button) over a `type=number` box with the spinner hidden; the grid is
`repeat(auto-fill, minmax(64px, 1fr))`, so it reads eight columns on a desktop, eleven at 768px
and five on a phone, where the slots step down to 54px. The chips above it are the Manage
modal's `.filter-btn`s — one or more narrow the wall, pressing the same chip again widens it —
and Reset is `disabled` while nothing is recorded.

**A pressed chip scopes the Reset** the way Kornblume's does: with a partial selection it
clears only those families (`planner.warehouseResetCatsMsg`), and with none or all pressed it
clears everything (`planner.warehouseResetMsg`). Either way it asks first.

`initApp` calls `plannerLoadWarehouse()` **between `plannerLoadWilderness()` and
`plannerLoadChars()`** — after `buildInfoBookData`, or the roster has nothing to normalise
against.

### Every reset asks first

Both Reset buttons (`#planner-char-clear` on Character, `#planner-clear` on Event) go through
`showConfirmModal()` with `planner.resetPlanMsg` / `planner.resetMsg`, so a mispress cannot throw
a plan away. The yes handler closes the modal and then runs the callback, so the flow is
`ask → cancel (nothing moves) → yes (everything resets)`.

### The farm route

The bottom half of the tab answers "how much stamina is this plan, and what do I run?".

**`data/stages/farm.json`** — 105 stages, generated by `scripts/sync/derive/farm.mjs`:

```json
{ "patch": "3.3", "source": "https://github.com/windbow27/kornblume -> public/data/…",
  "stages": [{ "name": "The Poussiere VI", "category": "Resource", "cost": 20,
               "drops": { "Dust": 625, "Sharpodonty": 12.5 } }] }
```

`category` is `Story` / `Hard` / `Resource` / `Insight` and drives the three stage groups;
`cost` is stamina per run; `drops` is the **expected yield of one run**, kept as a ratio
(6 dp) because Kornblume's numbers are sample totals over `count` runs. Resource stages are
in the model like any other, which is how Dust and Sharpodonty get priced: a level's EXP bill
is paid in their coins, and those coins are what `The Poussiere VI` and
`Mintage Aesthetics VI` drop.

**The drop table is the one data source outside St-Pavlov** (§1.3 exception). No game table
carries drop rates, so `maps/kornblume-names.json` renames Kornblume's stale item names onto
`data/items.json` (16 entries: "Rhine Gold" → "Rheingold", "Alopecurus Pratensis" → "Fox
Tail", …) and an unresolvable drop name is a **hard error** — a farm plan that silently
ignores a material is worse than no plan at all. `npm run sync` writes the file when the
`ignore/kornblume-main/` checkout is present and leaves the committed file alone when it is
not (CI, a fresh clone), exactly like `sync:assets` without the Myssal checkout.

**The solver is glpk.js, not a greedy pick.** One variable per stage (runs) and one per
Wishing Spring recipe (crafts); one `GLP_LO` constraint per needed material; the objective is
total stamina; all variables are `generals`. That matters because a material is usually a
*side* drop of a stage farmed for something else — the cheapest set of stages is not the set
of cheapest stages per material, and a recipe is often the cheapest way to make a tier, which
is why crafting is a variable and not a constant. `vendor/glpk.min.js` is glpk.js **4.0.2**
(GPL-3.0) vendored as-is:
250,751 bytes with its wasm inlined as a base64 `Blob`, so `import("./vendor/glpk.min.js")`
works from a static page with no bundler and no server. Its **ESM build returns a promise**
from `solve()` (only the CJS build is synchronous), so `plannerFarmSolve()` is `async` and
`await`s it — reading it synchronously silently yields zero variables and a total of 0.

Solve options are `{ tmlim: 1.2, mipgap: 0.02, msglev: GLPK_MSG_OFF }` — `PLANNER_FARM_SOLVE`.
The budget is a **clock, not a gap**, because the model is a real material balance: status 5
(proven optimum) takes 12–18 s on a one-arcanist bill, and the integrality gap of a bill like
Lucy's is around 2%, wider than any gap worth stopping on. 1.2 s lands within a fifth of a
percent of the best plan an 8 s solve finds (9,617 vs 9,598 stamina), and the route has to
appear. One solve runs at a time: a plan that moves while one is in flight is solved when it
lands (`plannerFarmPending`), instead of queueing a second solve behind the first.

**Every recipe input needs a row of its own.** A craft variable carries `+1` of its output and
`-n` of each input, but the LP only had constraints for the *bill's* materials, so a recipe could
consume its inputs out of nothing: any craftable item cost 0 stamina. The plan for ten
Bifurcated Skeleton was "Wishing Spring ×10, 0 stamina, 0 stages" — the game's answer is 417
stamina of 5-7H / 10-13H / 11-20H fodder. `plannerFarmSolve()` therefore collects `craftInputs`
and adds a `GLP_LO` 0 row for every one that is not already a bill line and that something can
actually supply (`reachable` now only counts **positive** coefficients, so a material a recipe
only ever *spends* — a shop currency — cannot look farmable). A solve whose status is neither 2
nor 5 **throws** rather than returning `vars: {}`, because an empty route at 0 stamina reads as a
free plan.

**What the route cannot buy is not solved.** Two item categories are shop currency, not
farming: `Resonate Materials` → the **Oneiric Shop** and `Euphoria Materials` → **Reveries**.
Both are excluded from the LP and listed as their own panels. **Neither is priced in stamina**
(2026-11-14): a Oneiric Shop item is bought with the shop's own money, not farmed with energy,
so `PLANNER_ONEIRIC_COST` / `plannerOneiricRate()` were deleted outright — a shop row carries
the quantity alone, with no `data-stamina` and no `.planner-farm-stamina`. Reveries behaves the
same way. A 6★ Resonate Material is not bought at all — the game only hands it out through a
crystal casket — so the four of them collapse into the caskets they cost (Kornblume's
`processResonanceMaterials`). Anything else the bill names that neither a stage nor a recipe
can supply goes to `unreachable` rather than being dropped in silence.

**Caching and ordering.** The bill is the sum over `plannerEnabledChars()`, and
`plannerFarmSignature()` (material=quantity, sorted, then `§` + the Wilderness signature, then
`§` + the Warehouse signature) keys
`plannerFarmCache`, so flipping between arcanists or re-opening the editor does not re-solve the
same bill — while turning a Wilderness building up or recording Warehouse stock does, because
each changes the problem (§"Warehouse").
`plannerFarmRefresh()` starts a solve only when the signature moved; a stale promise is
discarded by re-checking the signature on resolve. Runs round the way Kornblume does —
`exact % 1 >= 0.9 ? ceil : floor` — and cards are dropped when nothing survives the rounding.

**Ordering.** The panels read **Reveries → Oneiric Shop → Resources → Insight materials →
Stages → Wishing Spring**: the two shops the route cannot buy with stamina come first (they are
money, not runs, so they answer "what else does this plan cost" before the stages do), then the
stage groups in the game's own order, then the crafts. `plannerFarmPaint()` writes
`${reveriesHtml}${oneiricHtml}${groupsHtml}${empty}`; the stage groups used to come first and
the shops last. The head figure is `Total Activity <coin> 8,013` + `<days> days`, where the days
are `plannerNumber(stamina / plannerActivityStamina())` to one decimal in the UI locale
(`16.6` / `16,6`). With Wilderness on, a `.planner-farm-card.is-wilderness` card sits **first in
Resources**: it states the days and the two figures the board contributed over those days
(`data-days` carries the number), and its own `.planner-farm-drop` stickers are the same art as
any other drop. Both switches ride on the route's title bar, so they are reachable before the
plan says anything — and on an empty plan too.

**Three drops to a line.** `.planner-farm-drops` is `display: grid;
grid-template-columns: repeat(3, minmax(0, 1fr))` — a fixed three-column row rather than
`flex-wrap`, which wrapped at two with the third stranded on its own line and left empty space
beside it. A card is ~200px, so the columns land near 60px and each `.planner-farm-drop` is
`width: 100%; max-width: 72px; aspect-ratio: 1 / 1` — the sticker shrinks to its column instead
of overflowing it.

**Verify.** `editor/_test/ui.test.mjs` drives the tab: the Character default, the empty state
(no tiles, no count, "Nothing left to farm."), the six panels closed by default, the picker
(opens, covers the tab, the whole roster, search, Manage-style tiles, rarity chips narrowing and
widening, **no excluded character and no dummy in the list**, backdrop closes), adding a
character (picker closes, editor opens on the `#edit-modal` card — `rgb(181, 88, 41)` frame,
`20px` radius, the wallpaper with **no `linear-gradient` scrim**, `≤440px` wide, the `#212121`
head over its orange line and the Georgia title, and a header portrait / rarity / `Lv.1 →` line
with the remove button in it), the icon-only **square** tile (`0px` radius, `#D05126` while
in the plan and `#504F4D` once filed away),
Insight as **two rows of tier pips** (`data-set`/`data-value`, `images/insight_icon/I<n>.png`
art that really loads, one `.is-active` per row at I0 and I3, square corners) and Level,
Resonance and Mastery as **three range-slider pairs** (`type=range`, min/max from
`getMaxLevelForInsight` / `plannerResoMax` / a flat 0…4, a `Lv.N` / `RN` / plain figure beside
each, Mastery's pair `disabled` and gated while no facet is ticked) with **no native select
left in the editor**, all five
`setting-group`s (Insight, Level, Resonance, `Euphoria · Mastery`, Resonance Pattern) whose
computed label/value/rule styles are asserted against the real modal's, the five pattern
glyphs, Euphoria drawn as `input[type=checkbox]` boxes (`.planner-euphoria-checks`) with
**Mastery disabled and hinting until a facet is ticked**, the bill as bare 56–72px stickers with
a 9–12px badge, no name and `data-qty` carrying the exact figure, Quick goal, a plan whose
current state is its goal billing nothing and growing again when stepped back down, a picked
Euphoria facet and pattern adding their own bill, the farm route (priced in stamina, runs ≥ 1,
every drop with art, the panel order above, **three drops to a line**, `days ≈ stamina / 240`,
the shop panels), the activity panel (**one `setting-group`**, two ticks and no `toggle-group`
or `btn-toggle` at all, both boxes sharing one right edge, `≤440px` wide — 240 → `300/day` →
`334/day`, **no refills and no lazy switch**, saved with only those two keys), Wilderness (off
by default, three Lv.6 towers and three Lv.6 markets at the default Vigor 50 →
`29,160 / 12,960`, **no Lazy switch**, Vigor a `type=number` box with no `max` that goes past
the old 50% cap to `120` (`810 × 2.2 × 24`), switching it on shortens the route and adds the
`is-wilderness` card with two drop stickers, both saved locally and both restored after a
reload), the Warehouse (its switch to the left of Wilderness on the route bar, the 73-slot wall over a
`type=number` box, the category chips narrowing and widening, a typed figure saved and the bar
saying it counts, a rejected or oversized figure landing on the committed number, stock
subtracted from the bill — a fully covered bill costs nothing, and a held 6★ Resonate Material
or Crystal Casket pays for its shop line — the Reset asking first and scoped to the pressed
chips, and the stock restored after a reload), Goal being
the exact sum of the enabled arcanists **and nothing but the bill** (no head icons, no
`setting-label` count, `≤440px`), a second character joining the grid, right-click dimming a
tile and dropping it from Goal and putting it back, persistence across a reload (plan +
activity + Wilderness, route re-solved without a press), the Chinese labels, the phone layout
(icon grid, one column, one scroller, panels as fixed lightboxes, no sideways scroll, the bill
sticker 52–60px with its badge scaled, the Wilderness selects inside a 390px card, the
Warehouse slots stepping down to 54px in five columns), and **both
Reset buttons asking first** (`ask → cancel keeps everything → yes clears`).

Two of those checks exist because of the 2026-11-14 responsiveness pass: the **tablet row**
(768 and 640: the Character toolbar is still one ≤60px row with the tail at the card's right
edge, and the farm route still has ≥2 cards per row with no sideways scroll) and the **no-blur
check** (`#planner-modal`, `#confirm-modal`, `.planner-slider-backdrop` all report
`backdrop-filter: none` while `#builds-modal` still reports `blur(3px)`), plus the editor head
carrying the Remove button and no rarity plate or status line, the tile emitting no
`is-selected`, the Euphoria ticks drawing portrait art, Vigor as a free number box (no upper
clamp, `120` accepted), the `#D05126` / `#FFFFFF` toggle, and the Oneiric Shop rows carrying
no stamina figure at all.

---

## 15. Planner Calculator (banner odds)

The Planner's **first tab** is a pull ledger. The reader says what they hold, what the patch
pays them and what they spend, adds the banners they care about, and reads one balance curve
over the span they pick (1 / 2 / 3 / 6 months) with a dot per planned banner — its rate-up's
portrait above the point and what it costs below it; each banner card prints the odds of
owning 1…6 copies of its rate-up for the pull count typed into it. It ships no numbers of its
own — every figure is either the reader's input or generated data — and it is **Global only**:
the CN server switch, the `Show N past` toggle and the old Projection pane are gone, and
CN-only banners arrive as *predictions* for Global instead (§below). Every count on the tab is
printed as `132` + the Unilog art, never as the word "pulls".

Three things shape the tab as much as the odds do:

- **Pity is not one counter.** The game keeps a counter per pool *family* — Debut and Rerun
  share one, Ripples on the Water keeps its own, and Limited / Event / Collab / Yearning carry
  none between runs — so the tab takes one counter (and one guarantee box) per track and each
  banner card reads the counter its type implies.
- **Income is split the way the reader earns it** — `Freebies` and `Spenders` groups, so a
  reader who buys nothing is never told they can afford a banner they cannot.
- **The reader can ask what a source is worth.** A `[?]` beside the income bar opens a sheet
  that lists all 19 incomes with what each pays and how often.

### Sources

Banner **dates** are the one thing the client does not ship: `summon_pool` describes what is
on a banner and what it costs, but the windows are server-side. So the community
*Banner History* spreadsheet is the **third data source** (§1.3), and it is read exactly the
way `data/promo_codes.json` reads the Fandom wiki — through a committed snapshot:

```
npm run sync:banners              # scripts/banners/snapshot.mjs -> data/banner_history.json
npm run sync:banners -- --check   # report only, never write
```

`data/banner_history.json` holds `{ source, fetchedAt, global[], cn[] }` and is rewritten
only when the rows changed. `snapshot.mjs` parses the published CSV (RFC 4180, quoted fields,
embedded newlines) and keeps both 6-column blocks (CN at 0…5, GLB at 7…12) **plus** the
shared `Version` column at 6, which the sheet merges across a patch block. The cell labels the
*content*, and it is written three ways — `4.1`, `3.8 (CN) / 3.7 (GLB)`, `AH Collab (CN) / 3.8
(GLB)` — often on several lines, so `parseVersionCell()` flattens it and splits the two
server tags, and `readVersions()` forward-fills the merged cell (rows 0–1 are the two header
lines and are skipped). Each row therefore carries its own `version` (`3.9`, `4.0`,
`AH Collab`, …), which every banner surface prints as a tag.

Nothing repairs the sheet. `-` placeholders, a `Rerun` row with no name, and hand-typed dates
that are plainly wrong (`1/9/23` inside the 12/2023 block) are all left alone: an unreadable
date becomes `null` and the row is kept, exactly like an unreadable promo-code expiry (§12).
A nameless rerun **is** dropped, because a banner with no identity can never be joined to a
pool. `npm run sync` stays offline: `scripts/sync/derive/banners.mjs` only *reads* the
snapshot.

### The join

`banners.json` = sheet row × `summon_pool` × roster. Two joins happen:

1. **Sheet → pool.** The two sides share a banner *name* and nothing else, so the name is
   normalised (NFKD, accents stripped, punctuation / NBSP / tabs collapsed, lowercased) and
   `scripts/sync/maps/banner-aliases.json` covers the handful the sheet spells differently
   (`Into the Mirrors` is `Observation into the Mirrors` in the tables). A rerun answers to
   every name its pools answer to, so it shares its debut's row. CN rows look in the CN pool
   table first and fall back to global.
2. **Pool → rate-up hero.** `upWeight` is `"<6★ ids>|<5★ ids>"`. One 6★ id is a real
   rate-up; several mean a selector. `maps/hero-aliases.json` covers sheet spellings the
   roster does not know.

**The sheet names the run's rate-up; `upWeight` is the fallback.** Two banners rotate through
one pool (`Yearning of the Water`, `Over the New Leaf`), so the pool can only name the
banner's character, not this run's. `ambiguous` is therefore set only when the sheet named
nobody *and* the pool candidates disagreed.

Each row keeps its sheet facts (`name`, `nameZh`, `version`, `type`, `note`, `start`, `end`) and
gains `poolId`, `targets` (the 6★ the odds are for), `fiveStar`, `rule` and `ambiguous`. `id` is
`<server>:<poolId>:<start>`, unique per run. 406 rows ship today (199 global + 199 CN + 8
predictions, see below); `sync:verify` asserts the join drops nothing.

### Predicting a CN banner on Global

Global runs behind CN, and nearly everything CN schedules eventually arrives — the one kind
that is **not** expected is a **Rerun**, because a rerun repeats a banner Global has already
run under its own name. So `derive/banners.mjs` emits a **Global copy** of every CN run of
`PREDICTED_TYPES` (`Debut`, `Limited`, `Event`, `Ripples`, `Collab`, `Yearning`) that Global
has not scheduled yet, marked `predicted: true` with `lagDays`, `cnId`, `cnStart`, `cnEnd` and
its CN run's `version`, and `id = global:pred:<poolId>:<cnStart>`.

"Not scheduled yet" is a **one-to-one pairing**, not a name test and not a window
(`unmatchedCnRuns(rows, lag)`): walking a name's CN runs newest first, each claims the nearest
still-unclaimed Global run of that name within `MATCH_TOLERANCE_DAYS = 21` of
`cnStart + lag`, and may only claim one older than what the *newer* CN run claimed (the
calendar is monotone). Whatever is left unclaimed is a banner Global has not listed yet. A
prediction must also land **after the sheet's newest Global row** (the horizon): an earlier
`cnStart + lag` is history, because the early servers drifted by years and the Global run it
maps to is already on the calendar under a later date.

Both halves of that matter, and each fixed a real miss:

- the name test the first version used ("this name has never run on Global") hid every
  **repeat**, i.e. exactly the newest CN content: Ripples on the Water, From the Lake's Heart,
  Boon of the Water and every rerun of a Limited run on both servers;
- the one-patch-wide window it was replaced with (`COVERED_DAYS = 42`) let a single Global run
  of a recurring banner absorb **two** consecutive CN runs, so `Ripples on the Water` for 4.0
  went missing from the picker. 21 days is half a patch: tolerance for a slip, never enough for
  a second run to hide behind the first.

The lag is measured, not guessed: `globalLag(rows)` takes the newest `LAG_SAMPLE = 20`
CN→Global first-run pairs at the same banner name and returns the **median** of the day gaps
(`LAG_FALLBACK = 84` when there are no pairs). It currently measures **84 days**, which puts
today's eight predictions at The Unswerving Navigator and Ripples on the Water (2026-12-17), On
Fate's Cue (2026-12-18), From the Lake's Heart and To Be and to Burn (2027-01-07), As Red as
Blood and Ripples on the Water (2027-01-28) and Dance, My Clues, Dance (2027-02-18) — a
recurring banner therefore appears once per patch instead of being collapsed into one row. The
sync reports the count and the lag; `sync:verify` re-checks that a prediction is its CN run
shifted by exactly that many days, that it is a scheduled kind Global has nothing scheduled
near, that a name is predicted once per patch, and that it lands after the horizon. `app.js`
draws the card with a `Predicted` pill and a `calcPredictedNote` sentence, so the reader always
knows the date is an estimate.

### The rule table (`maps/gacha.json`)

Who the 6★ *is* varies per banner, and no game table states it — the spreadsheet writes it
into prose ("Pity Explained: …"), which `banner_history` keeps as `note`. `maps/gacha.json`
is the hand-written translation of that prose into numbers: `byBanner` (exact sheet name)
beats `byType` (`Debut`, `Limited`, `Rerun`, `Collab`, `Event`, `Ripples`, `Yearning`).
`derive/banners.mjs` merges them with `makeRule()` — the **type** rule is the base and the
**banner** rule is laid on top — so an outlier keeps everything its type implies (its pity
track, its free pulls, its guarantee) and only overrides what it actually changes.

| Kind | Meaning | Priced as |
|---|---|---|
| `rateUp` | one advertised 6★ | `share` chance per 6★ (default 0.5 = the 50/50); a lost 50/50 **guarantees** the rate-up on the next 6★ |
| `inGroup` | "all 6★ are one of the N" | `share = 1/choose`; no 50/50, so no guarantee either |
| `thread` | a Thread, not a character | one copy ever (`maxCopies: 1`) |
| `none` | nothing to price (Standard, Beginner) | the tab prints a "cannot be priced" note instead of inventing a rate |

Per-banner entries carry the outliers: `Revelation of the Water` is 70/30, `Boon of the
Water` guarantees one of 3, `Abundance of the Water: The First Milestone` one of 4, `Promise
of the Water` discounts the first 10-pull, `The Snow of Dushuo` keeps its own pity and 100
free pulls, `Covenant of the Water` / `Invitation From the Water` are Threads. Ripples and
Yearning default to a 50/50 because the sheet does not explain them.

**Four properties are per *type*, and they are what makes the tab agree with the game:**

| Type | `track` | `freePulls` | `discountFirst10` | `selectFirstSix` |
|---|---|---|---|---|
| `Debut` | `rateUp` | – | – | – |
| `Rerun` | `rateUp` | – | – | – |
| `Ripples` | `ripples` | – | 3 | true |
| `Limited` | `solo` | 10 | – | – |
| `Event` / `Collab` / `Yearning` | `solo` | – | – | – |

- **`track`** is which pity counter the pool spends: `rateUp` (Debut + Rerun, one shared
  counter — both spend it and both bank it), `ripples` (Ripples on the Water alone), or
  `solo` (Limited / Event / Collab / Yearning, which always start from zero). `sync:verify`
  asserts the mapping, so a type landing on the wrong track cannot silently price a plan from
  the wrong starting point.
- **`freePulls`** is the ten free pulls a **Limited** patch always hands out. It is not a
  discount: those pulls are free, so the card carries a `10 free pulls` perk pill and the
  chart dot is charged the *cost*, not the typed count. **One banner overrides it**:
  Beryl's `On Fate's Cue` ships `freePulls: 0` through `maps/gacha.json → byBanner`, so its
  card carries no perk pill at all. `sync:verify` allows that only for a declared `byBanner`
  name — a Limited run that is neither ten free pulls nor an outlier still fails the build.
- **`discountFirst10`** is Ripples' first ten-pull: 10 pulls for the price of 7 (`7` Unilog
  for 10 pulls, the first one each patch), i.e. `−3` on the ten-pull.
- **`selectFirstSix`** is Ripples' opening 6★: the first 6★ of the pool is chosen by the
  reader, so it is folded into the DP as a banked `guaranteed` rather than as a new state.
- **`copyExchange`** is the patch's **first Limited banner** (the one no other Limited run
  opened within a patch before — positional, not a hand list) trading `copies` bonus copies of
  its rate-up for every `pulls` of the run: `maps/gacha.json → patchFirstLimited` is
  `{ pulls: 200, copies: 1 }`, so 200 pulls buys one and **560 buys two**. 18 of the 406 rows
  carry it, one per patch per server, and `sync:verify` asserts both halves — that only a
  Limited banner trades a copy, and that no two exchanging banners sit inside one patch.
  Because the trade is not a roll it lifts every level by the number of copies traded
  (`calcDistribution()` shifts `P5 ← P3` at two copies), which is why Huntsworn Lilya's banner
  reads P5 = 100% at 560 pulls while a plain Limited banner does not.

`guarantee` is inferred — a `rateUp` banner guarantees the 6★ that follows a lost 50/50
unless it opts out — so `sync:verify` also asserts that no `rateUp` row lost it.

`gacha_rules.json` carries the rest: `pull` (1 Unilog, 180 Crystal Drops), `rates`
(`sixStar` 0.015, `softPity` 0.05), `pity` (soft 60, hard 70), `portraitCopies: 6`,
`rateUpShare` and the three `currencies` with their art. Everything except `portraitCopies`,
`dropsPerUnilog`, `rateUpShare` and the rule table is read out of `summon_pool`:
`initWeight` totals 10,000, so the 6★ weight *is* the rate, `changeWeight`'s `5#500` is the
soft-pity rate, and `awardTime`'s `60|70` is the curve.

### The odds

`calcDistribution(rule, pulls, pity, guaranteed)` returns `[P0…P5]`, where **`Pk` is the
chance of owning at least `k+1` copies** — so `P5` is six copies.

It is an **exact dynamic program**, not a binomial. State is `(pity, lost, copies)` — pulls
since the last 6★, whether that 6★ was the rate-up, and copies owned, capped at the portrait
count — i.e. `70 × 2 × 7 = 980` states per pull. Each pull either misses (the counter
advances), hits the rate-up (`share`, or 1 when the previous 6★ was off-banner), or hits an
off-banner 6★ (which banks the guarantee). Pulls 61…69 use the soft-pity rate and pull 70 is a
certainty. The chain is walked pull by pull — more pulls can always add a copy — and the memo
(`calcDistCache`, one entry per rule / plan / pity, cleared past 800) is what keeps the tab's
per-keystroke repaint cheap. 4,000 pulls is the ceiling: that is ~720k drops and puts the last
level within float precision of certainty, while a hand-edited blob claiming a billion pulls
cannot freeze the tab.

`calcPityOf(banner)` picks the track's counter (and `calcTrackOf(banner)` its name), so a
Rerun reads the Rate Up field while a Limited banner always starts at 0. Ripples' selector
arrives as `guaranteed = true` on the first pull.

The DP is what makes the tab agree with the game rather than with Uma's pity-less sheet:

- ten pulls on a 50/50 are **worse** than ten flat 0.75% rolls (~7.3% vs the naive 7.5%),
  because a loss only pays back on the *next* 6★;
- starting one pull from hard pity is worth far more than starting from zero;
- a Thread banner is 100% at P0 and 0% everywhere else;
- a Standard banner is 0% everywhere, and says so.

`npm run sync:verify` re-derives the community 6★ figure (≈43 pulls per 6★) from the shipped
curve, so a game update that moves a weight fails the build instead of skewing every card.

### The ledger (`maps/calc-income.json`)

The balance curve needs to know what the game *pays* — the daily and weekly tasks, Limbo, the
Bass Counter shop, the patch payouts, the Roaring Month pass, the Offer of the Month, the
package Unilogs, the daily purchasing ladder. None of it is in a game table, and it is all
written down in the owner's `calculator.xlsx` (`Pull Calculator` sheet).
`scripts/sync/maps/calc-income.json` is that sheet hand-transcribed once;
`derive/banners.mjs` copies it to `gacha_rules.json → income`, so `app.js` never hand-types a
number.

```
dailyTasks          weekday 90 Clear Drop a day (flat — no Sunday bonus)
weeklyTask          weekday 1, 100 Clear Drop a week
limbo               days [1, 16], 700 each, monthlyDrops 1400 (a tick box, Clear Drop)
                    — the two resets of Limbo (1st) and Lucidscape (16th) of one reward
cumulativeLogin     day 1, 180 Clear Drop a month (a tick box, Clear Drop)
                    — the 7 / 15 / 25-day login track
bassCounter         day 1, 10 Unilogs a month (a tick box, OFF by default)
roaringMonth        instantCrystal 300 up front, then 90 Clear Drop a day for 30 days
                    (a tick box, Spenders)
offerOfTheMonth     day 1, 1800 Clear Drop AND 10 Unilogs (a tick box, Spenders)
patch               every 42 days, anchored 2026-08-13 (the sheet's Jukebox date):
                      jukeboxFreePulls 2, jukeboxCollectorPulls 5
                      maintenanceCompensation 480, warmupLogin 400
                      devBroadcast 120
                      webEventSurvey 120, storyStage 1200, characterStory 480
                      eventShopPulls 2
                      signIn { limited: 20, standard: 14 }
dailyPurchasing     [0, 60, 150, 270, 390, 540, 690, 890, 1090] Crystal Drop a day
```

Four of those rows are worth spelling out, because the sheet's own prose does:

- **Jukebox** pays differently with and without the Collector's Edition: 2 free Unilogs on
  any patch, or 5 Unilogs **plus** the same 2 free with it. The two are separate lines and
  separate tick boxes — `Roar Jukebox` (the free 2, **on** by default because it is free)
  and `Collector's Edition` (the paid 5) — and the `[?]` sheet prints both.
- **Roaring Month** is a pass, not a rate: 300 Crystal Drops the moment it is bought and then
  90 Clear Drops a day for 30 days. `calcIncomeOn()` settles it against `calcToday()` (phase
  0 pays the lump, then the daily until it lapses) and it renews.
- **Offer of the Month** is one Clear Drop lump *and* ten Unilogs. Pricing only the drops
  (3,600) undersold it by half; the tab prints `+20` a month.
- **Sign-in event** pays more on a patch that runs a Limited banner: 20 Unilogs, against 14
  otherwise. `calcPatchLimited(iso)` reads that off the banner schedule (any Global `Limited`
  row starting inside the patch window), so the figure follows the data rather than a guess.

The daily task is a **flat 90**: an earlier draft added a Sunday figure the sheet never had,
so both the ledger and the `[?]` note now say `90 Clear Drops a day` and nothing more.

`sync:verify` asserts every constant above, that the Limbo monthly figure reads as a **whole
number of pulls** (1,400 / 180 = 7.78 → `8`, which is why the yield is not `7.8`), and that
the anchor is on the 42-day lattice.

**Three purses, not one balance.** `calcIncomeOn()` returns `{ unilog, clear, crystal, total }`
because the reader does not pre-convert one currency into another: the tasks, Limbo, Roaring
Month's daily half and most patch payouts pay **Clear Drops**, Roaring Month's lump and the
Offer pay **Crystal Drops**, and the Bass Counter / packages / Roar Jukebox pay **Unilogs**.
`calcSchedule()` walks all three side by side, and `calcPurseAfterPlan()` charges the whole
plan against the window's purses **Unilog first** (they *are* the token), **then Clear Drop,
then Crystal Drop only when `calcUseCrystal` is on** (it is off by default — a reader who never
spends Crystal Drop must not be told they can afford more than they can). `worth()` prices a
purse set in drops (one Unilog is 180), so the curve stays one number while the summary prints
each purse separately.

The plan is priced against **the whole window's** purses, not against what each purse held on
the banner's own release day. The first version paid day by day, inside the walk, and that was
wrong in the summary: a banner already running is charged *today*, when a reader who holds
nothing yet has not been paid the month's Unilogs, so Clear Drops paid for it and the Unilogs
that landed afterwards were never spent — a 100-pull plan read `Unilog 138 · Clear Drop 39,570
· Crystal 100` instead of `Unilog 38 · Clear 41,550 · Crystal 1,000`. The chart's balance is
untouched by this: it still dips on the release day, because *that* is the timing answer (the
banner cannot be pulled on that day), while the summary is the totals answer. Clear Drop and
Crystal Drop are one drop pool (the game converts one to the other 1:1), so a pull is bought
out of what the two hold together and only Crystal pays once Clear cannot; a pull costs a whole
180, so the pool keeps its remainder. A plan the three purses cannot cover leaves them at those
leftovers while the chart's balance goes negative.

`calcSchedule()` walks one day at a time from today for `calcChartDays()` (the picked span ×
`CALC_DAYS_PER_MONTH = 30`) and, on each day, adds `calcIncomeOn(date)` and subtracts
`calcOutcomeOn(date)` plus the pulls of every banner that *spends on that day*. A banner spends
on its release day, or on **today** when it is already running (the reader is pulling now, not
in the past), and a banner that releases past the window is spent on the window's last day so
its dot still lands on the curve. What it spends is `calcBannerCostPulls(banner, pulls)` —
the typed count minus `freePulls` minus `discountFirst10`, clamped at 0 — not the count
itself, so the dots agree with the cards. The walk emits `points` (per-day balance and gross),
`dots` (one per planned banner, with its day index, the balance it lands on, its cost, the
count typed and its slot among the banners spending that day) and `purse` (what each purse
holds at the end, for the summary), and `calcScheduleMemo()` keeps the last result while the
inputs are unchanged — the tab repaints on every keystroke.

`calcPullsLeft()` is the last point's balance over 180 drops: that is the **`Left: N`** figure
on the chart bar, and it goes negative when the plan costs more than the reader earns.

### State

`localStorage["r1999_calculator_v1"]` holds every option on the tab — 26 keys:
`{ crystal, clear, unilog, pityRateUp, guaranteedRateUp, pityRipples, guaranteedRipples,
roaring, limbo, login, jukeboxFree, bass, storyStage, characterStory, webEvent, eventShop,
jukebox, offer, monthly, patchly, daily, other, useCrystal, months, list, plans }`.
`list` is the banners in the reader's plan (by `banners.json` id) and `plans` maps banner
id → pulls.

- The oldest blob shaped this as a single `pity` / `guaranteed` pair; `calcLoadState()`
  migrates both into the `RateUp` pair (that *was* the Debut/Rerun counter) and leaves the
  Ripples pair at 0.
- `bass` is a **boolean** now (it was a Unilog count): a tick box pays the ledger's 10 a month.
  A positive number still reads as "on", and an **absent** key reads **on** like every other
  free source (2026-11-15).
- `jukeboxFree` is the same kind of box for the Jukebox's two free Unilogs, but an **absent**
  key reads **on**: they are free, so the only reason to have it off is that the reader
  turned it off.
- **The whole free half starts ticked.** `limbo`, `login`, `bass`, `storyStage`,
  `characterStory`, `webEvent`, `jukeboxFree` and `eventShop` all default to on, in the
  declarations, on load (an absent key is on) and after Reset — none of them costs anything,
  so the fresh tab is the free set. The paid three (`roaring`, `jukebox`, `offer`) and
  `useCrystal` still start off.
- `months` is one of `CALC_SPANS` (default 6).
- Unlike the Event tab's picks the blob is **not patch-stamped** — a plan spans banners — so a
  load only drops ids the data no longer ships or whose window has closed, and clamps `pity*`
  to `hard - 1` and every other number to `calcFieldCap()` (999,999 for the drop fields, 9,999
  elsewhere).
- A blob with no `list` (the v1 shape) is read through its `plans` keys. The open tab lives in
  `r1999_planner_tab_v1` (§14), so a patch resets neither.

### UI

One scroller, five sections, all of them the modal's own pieces, read top-down as a ledger:

- **Current amounts** — the three purses (Crystal / Clear / Unilog) on one row, then **one row
  per pity track**: the counter and the guarantee box it sets (`pityRateUp` +
  `guaranteedRateUp` = "Rate Up", `pityRipples` + `guaranteedRipples` = "Ripples"). A pair
  row is `.calc-pair-row` (a two-column grid that stacks on a phone), so reading a track is
  one line instead of two cells of a wrapped grid. Each field is drawn with the Event tab's
  Owned field (currency art inside its left edge). The bar's right side is the hold's worth in
  pulls, as `N` + the Unilog art. The tab prints **`✦`** for a 6★ (`Pulls since 6✦ · Rate Up`),
  never `★`.
- **Drop income** — the ledger's sources, each a **tick box drawn as a card** (`.calc-check`,
  the box, the name and what ticking it is worth under it), split into two groups by
  `.calc-group`:
  - **`Freebies`** — `Limbo / Lucidscape` `+1,400 Clear /month`, `Login 7/15/25 days`
    `+180 Clear /month`, `Bass Counter` `+10 Unilog /month`, `Complete Story Stage`
    `+1,200 Clear /patch`, `Complete Character Story` `+480 Clear /patch`, `Web Event &
    Survey` `+120 Clear /patch`, `Roar Jukebox` `+2 Unilog /patch`, `Event shop`
    `+2 Unilog /patch` — **all eight start ticked** (2026-11-15), since none of them costs
    anything; a reader who skips a story stage unticks it.
  - **`Spenders`** — `Roaring Month` `+2,700 Clear /month`, `Collector's Edition` `+5 Unilog
    /patch`, `Offer of the Month` `+3,600 Clear /month`, plus the monthly and patchly package
    Unilog fields, which share one `.calc-pair-row`.

  The cards in a row are **one height** (`.calc-group-grid { align-items: stretch }`, and the
  pair row narrows to the same 140px floor on a phone): bottom alignment made a taller
  two-line card sit beside a short one, which read as a big button next to small ones.

  **A yield prints the purse the source is paid in**, not a pull-equivalent: the Clear-Drop
  sources count Clear Drops and carry `calcCurrencyIcon(1)`, the Unilog sources count Unilogs
  and carry `calcCurrencyIcon(2)` (`.calc-check-yield` prints label → figure → art, the same
  order every other figure on the tab uses). The Offer's badge is the whole offer priced in
  drops (1,800 + 10 × 180 = `+3,600 Clear /month`), not just its Clear half. The balance curve
  is unchanged by this: `calcIncomeOn()` still values every purse at `per` drops a pull, so the
  total and the chart move exactly as they did.

  The bar carries a `[?]` (`#calc-help-open`, `.calc-help-btn`) that opens the income sheet —
  **an outline only**, no fill behind the glyph (`background: none`, a 1px `#ED7D31` ring that
  brightens on hover). The help line that used to sit under the grid and spell Limbo and
  Lucidscape apart (1st / 16th, 700 Clear Drop each) was **removed from the tab** on 2026-11-15
  — the `[?]` sheet still carries the row, and the tick box keeps the sentence as its
  `title` tooltip.
- **Crystal Drop outcome** — the daily purchasing activity as the Event tab's shop picker, an
  `Other outcome` field for anything the ledger cannot know, and **`Use Crystal Drop to pull`**,
  a tick box that is **off by default**: until it is ticked the paid purse is carried and printed
  but never counted toward the pulls.
- **Calculator** — the balance chart over the picked span (`calcChartHtml()`): one polyline, a
  dashed zero line, a grid, and **one dot per planned banner — its rate-up's portrait above the
  point and `−N` below it**, where `N` is the **cost** (the title spells `Pulls 80 → 77 pulls`
  out when the perks changed it). The art is drawn large enough to read (the dot's portrait is
  22px, the `−Pull` label 13px). The section bar carries the `1 / 2 / 3 / 6 months` chips
  (`#calc-span`, `.calc-span-btn`, the active one filled) and `Left: N`. Pressing a dot opens the
  banner-info sheet (`#calc-info`). Under the chart, `#calc-summary` prints the row the reader
  asked for: **`Expected`**, then `Unilog`, `Clear Drop` and `Crystal Drop`, each with its own
  art and what the plan leaves in that purse — paid in the game's order (Unilogs first, then
  Clear Drop, then Crystal Drop), see "Three purses, not one balance" above.
- **Banners** — the plan, ordered by release date. Each card is uma's Carat Calculator layout:
  rate-up heads, the name, then round pills — **`type` first** (the kind, wearing the card's
  rail colour), then **the patch** (`[3.9]` → a `3.9` pill, the sheet's own label,
  untranslated), `Release <date>`, `Ends <date>`, `By end <n>` (the pulls
  the income alone buys by then, again as the Unilog art), plus `Predicted` for a forecast row
  and a `.calc-pill.is-perk` per perk the banner carries (`10 free pulls`,
  `−3 on a ten-pull`, `First 6✦ selected`, `1 copy every 200 pulls`) — then the six odds chips
  and a foot of `Pulls [plain number input]`. The card **no longer repeats the cost in Crystal
  Drops**: the tab is a pull ledger. There is no stepper and no `Upcoming`/`Running` chip: the
  dates are pills and the list only ever holds banners that can still be run.
- The **left rail is the banner's kind** (`data-kind` on the card): `Debut` `#D4EDBC`,
  `Ripples` `#C6DBE1`, `Rerun` `#FFE5A0`, `Limited` `#B10202`, `Event` `#0A53A8`, so a long
  list reads at a glance. A kind with no colour of its own (`Collab`, `Yearning`) keeps the
  tab's orange, so a new sheet kind never draws an invisible rail.
  **The kind tag wears the same colour** (2026-11-15): the rail and `.calc-pill.is-type` both
  read `--calc-kind` / `--calc-kind-ink` off the card, so `Ripples` prints ice blue, `Debut`
  pale green, `Rerun` warm yellow. The two dark kinds lift their text shade (`Limited`
  `#E4695F`, `Event` `#5A9BE2`) because a `#B10202` or `#0A53A8` glyph on the near-black card
  is unreadable; the rail stays the sheet's own colour.

A banner **kind** stays the sheet's English word in `data/banners.json` — it is what the pool
rules and the aliases are keyed by — but every surface prints `calcKindLabel(type)`, which
looks up `planner.kind<Type>` (`Rerun` → `复刻`, `Debut` → `首发`, …) and falls back to the raw
value for a kind with no label. A card's pill and its picker row therefore carry the same label.

On a phone (≤768px) the card head wraps: the rate-up heads and the remove button take the first
line and `.calc-card-title` (name + pills) takes the full width. Without that, a banner with
several rate-up heads left the name a ~90px column and the four pills stacked into a 147px
overflow. The chart bar's span chips take a line of their own and the summary keeps two cells a
row.

**`+ Add banner`** (toolbar) opens a lightbox over the tab (`#calc-picker`) built from the
Manage modal's search box — **one flat list, no type chips** — over one row per banner. The
pool is Global, drops `Standard` and `Beginner` (`CALC_SKIP_TYPES`), drops rows whose window
has closed, and drops what is already planned; the list opens **empty** and only ever grows
through a pick. The rows are in release order, so the earliest banner still running is the
first one offered. Future `Ripples` / `Event` / `Limited` rows are in it: only a **Rerun of a
CN banner** is not expected on Global, so it is the one kind the picker never predicts.

A row is one line high, so it prints the patch as a small tag beside the name (the same label
the card's pill carries) and **at most `CALC_PICK_HEADS = 3` rate-up heads**, with a `…` chip
counting the rest in its `title` — Ripples and Boon of the Water advertise six or seven, which
used to push the name into an unreadable column. The plan's own cards draw every head: they
have the room, and there a missing rate-up is missed information. A banner with no rate-up at
all keeps the `?` box.

**Three sheets, one chrome.** `#calc-picker`, `#calc-info` and `#calc-help` are all
`modal-card archetype-modal-card` with the site's `archetype-modal-header` / `modal-close` —
the same frame the Appearance and Rotation modals wear — inside a `.calc-*-backdrop`
lightbox. The help sheet (`calcHelpHtml()`) is three groups — **`Freebies`**, **`Spenders`**
and **`Always paid`** (the sign-in event, maintenance compensation, the warm-up login and the
dev broadcast, which nobody has to switch on) — over 19 `.calc-help-row`s of name → amount →
cadence → note, so every figure on the tab can be traced to a source. `setPlannerTab()` closes
all three.

**Verify.** `editor/_test/ui.test.mjs` drives the tab: tab order and the Calculator default, the
five sections and their exact fields (`…|Crystal Drop outcome|Calculator|Banners`), the seven
`current` inputs (three purses + two counters + two guarantee boxes), the two groups and their
exact fields, the `[?]` (present, and drawn as an outline with no fill), each pity track and the
two package fields sharing a row, `✦` instead of `★`, the 14 tick boxes as cards with their 11
yields, one shared height per grid row, **the eight free sources ticked by default** and the
three paid ones unticked, the `Roar Jukebox` box on (`+2 /patch`), `Login 7/15/25 days` at
`+180 /month`, Limbo reading
`+1,400 /month` in Clear Drops, the patch yields (`+1,200` / `+480` / `+120` / `+2` / `+2` / `+5`)
and each badge's purse art (Clear for the Clear sources, Unilog for the rest), Crystal Drop off
by default, the `1/2/3/6` span control on six months, the four summary cells with their art —
**paid out Unilogs first, then Clear Drop, then Crystal Drop** (a plan the Unilog purse covers
leaves Clear/Crystal untouched; one it cannot cover dips into Clear, and one Clear cannot cover
reaches Crystal last; a plan no purse can pay stops at the remainders instead of going
negative) — the three currency icons, the empty list and the dotless chart, the shipped pull
constants and every
ledger constant (incl. `limbo.monthlyDrops`, `weeklyTask.drops`, `cumulativeLogin.drops`,
`roaringMonth.instantCrystal`, `offerOfTheMonth.unilog`, `patch.signIn`, the patch payouts incl.
`devBroadcast`), the removal of the Limbo / Lucidscape line (Drop income carries no `.calc-hint`,
the sentence lives on as the tick box's tooltip), and that the removed chrome really is gone
(server switch, past toggle,
projection, steppers). Then the picker (opens, Global only, no Standard/Beginner, no
closed banner, release order, predictions present, **no type filter**, every row tagging its
patch beside a bare name, three heads + `…` on a banner with more, Ripples on the Water for
4.0 present), adding two banners (one
card each, the second additive, the first gone from the picker, release order, five pills with
the kind first and the patch second, a rail colour per kind, six
chips, a `type="number"` field, no cost figure, the Unilog art in the `By end` pill), typing a count
(focus kept, odds move, two dots each labelled `−N` below the point and drawn with a portrait
above it), a dot opening the info sheet (modal chrome, `Pulls/Cost/By end`, the rule, the perk
and pity-track notes, the six odds cards, the close button), the hold reading as pulls only once
Crystal Drop is counted, one more pull never lowering the odds, the DP's own edge cases (a
simulation of the same band, a banked guarantee, hard pity at 70, no-rate-up, one copy for a
Thread, monotonicity), the perks and the three pity tracks (a Limited card's `10 free pulls`, a
Ripples card's `−3 on a ten-pull` + `First 6✦ selected`, a plain Rerun with neither, **Beryl's
`On Fate's Cue` carrying no perk at all**, the dot
charged the cost rather than the typed count, the Rate Up counter moving only the Rerun card and
the Ripples counter only the Ripples card, and the dot art ≥ 20px with a ≥ 12px label), the
portrait exchange (the perk pill, one copy at 200 pulls, the same copy shifting the levels and
nothing before the threshold, and **the trade repeating** — `P`5 = 100% at 560 pulls), the
`[?]` sheet (opens, its three groups, 19 rows split 10 / 5 / 4 with an amount and a cadence, the
Daily Tasks note claiming no Sunday bonus, the modal chrome, its close button), the reload,
Reset, and the Chinese switch (every section, the two groups, both
pity tracks, the summary labels, the tick-box yield, the span chips, the `[?]`
sheet's title/groups/note, the empty note, the `+ Add banner` label and each banner kind come
out Chinese, and switching back restores the English labels). The removal of the Limbo /
Lucidscape help line is asserted at the same time: Drop income carries **no** `.calc-hint`.

---

## 16. UI Design Rules

Owner's call, 2026-12-06: **the site is the last pushed design (`1d89914`) with three exceptions.**
The board restyle tried on 2026-12-05 was dropped; it is kept on the branch
`backup/restore-old-style-2026-12-06`. Do not bring pieces of it back unless asked.

1. **Boards, navbar, Home and Timeline** (card track with Horizontal / Vertical) are exactly
   `1d89914`. Style changes there need an explicit ask.
2. **Modals and Planner sheets** use the original `d72f500` frame: `images/background.png`, a
   1px `#B55829` border, `0 20px 0 0` corners, a soft orange glow, `#212121` header over the
   orange line. The dark modal layer of `1d89914` was deleted, not overridden; what the modals
   need on top of the original rules is the "Modals and Planner sheets" section at the end of
   `styles.css`. Controls inside a modal have the **4px corners** of the buttons outside it (one block
   at the end of `styles.css`); portraits stay square.
3. **Every modal has its title** in the header (`h2.archetype-modal-title`, 26px Georgia),
   Appearance and Manage included: the close button sits in that header, not in the tab row.
4. **Shop efficiency** (InfoBook, Farm & Shop) has **no palette of its own** (owner's call,
   2026-12-06). Rail = Characters rail (`.builds-row`, 1px `#ED7D31` when active); head = Characters
   hero; groups and cards = Stage Efficiency (`.tierlist-section`, `.farmshop-mat-card`). Colours:
   pane `#0F0F0F`, card / section head `#161616`, hairlines `rgba(255,255,255,.08)`, stars
   `rarityColor()`, a section title takes the item rarity's Stage Efficiency colour (6 `#d07b3c`,
   5 `#d4a64a`, 4 `#9a6bc7`, 3 `#5386b9`, 2 `#58a572`; mixed `#ECE5D9`). `.fsx-*` is placement only.
   Scores are bare grey numbers sorted high to low; only a section's highest is `#ED7D31`.
5. **Teams and Statistics open from the Suitcase toolbar**, not the navbar; `BOARD_CONFIG.parent`
   keeps the Suitcase link lit on both, and each has a Back button. Below 1320px the navbar folds
   into the menu.
6. **Home cards never overlap on a small window**: under `HOME_FREE_LAYOUT_WIDTH` (1380px of canvas)
   `applyHomeFlowLayout()` packs them by real height and dragging is off; the saved layout is kept
   for wide windows. In this fixed layout (and on a phone) Timeline is above Codes. Statistics does the same when its saved layout does not fit.
7. Tier list **Rules & Mechanics** is a small button in the patch / mode bar with a slide-down panel.
   The Character and Psychube tier lists are rows (`.tierlist-row`): the tier on the left, its items on the right (owner's call, 2026-12-17).
   A card opens the InfoBook through `openInInfoBook()`, which remembers the board it came from: the InfoBook's Back (`#builds-back`) returns there at the same scroll and makes the opened card glow; any other navigation forgets it.
8. **Tags and chips: colour goes on the border and the text, never the background** (owner's rule):
   a colour-coded tag keeps its neutral background. The rule stops there: switches (Owned / Unowned,
   On / Off), Insight and Portrait pills and filter groups keep their filled selected state.
   The selected colour is `#ED7D31` (Rotations filters, Pull Tracker pools). The navbar selects in `#DFDBD5`; the InfoBook, Tierlist
   and Planner tabs select in `#B5B5B3`. Rotations
   filters are one toolbar dropdown, the Timeline's menu (`renderRotationFilterGroups()`), also in Presets,
   where it wears the modal's frame, section bars and option boxes.
9. **Suitcase, InfoBook and Timeline filters are navbar-style dropdowns** (owner's call, 2026-12-07):
   `filters.js` `FILTER_DROPDOWNS` builds one per button group, and its rows press the group's own buttons.
   A new filter group there gets an entry. On a phone Suitcase and InfoBook keep the groups behind Filters.
   Elsewhere `.filter-btn-group` keeps the old joined look and colours. The Event stepper is one thin frame with bare
   `−` / `+`, its numbers in the item-name colour.
10. **Appearance > Tiers** is a list on the left and one tier on the right (stacked on a phone);
   rows drag by their grip, conditions read as if / and / or.
11. `editor/_test/ui.test.mjs` predates the boards (it expects the Suitcase as the landing page)
   and fails; that failure is older than this revert.
12. **Themes: Dark (default), Gray, Blue** (owner's rule, 2026-12-07: **every new function, board or
   modal must be themed too**). White was tried and rejected. `themes.css` is generated; never edit it.
   - Write plain colours in `styles.css`, then run `npm run theme`: it turns the dark surfaces and
     muted text into variables and fills in every theme. Dark (2026-12-08) maps them onto a slightly lifted neutral black.
   - **Dark's look** (owner's call, 2026-12-08): neutral black, no blue tint, over the uncovered old wallpaper
     (`--wall: transparent`). A uma.moe-like blue slate was rejected; the old black was too dark. Change lightness only.
     Layers go lighter step by step: panel `#1A1A1A` (written `#111111`), card `#212121` (written `#161616`),
     raised / modal header `#2B2B2B` (written `#212121`), strong border `#3C3C3C` and up (written `#323232` and up).
     Write the old colour; the Dark ramp in `scripts/theme/build.mjs` lifts it. Text that the script themes (oranges aside)
     gets at least 4.6:1 contrast on a card (`floor`).
   - Inline colours in `app.js` / `tracker.js` / `index.html` templates are not converted: use a class,
     or `rgb(var(--t-8f8a83))`.
   - A modal frame uses `rgb(var(--frame))`, its header line `rgb(var(--frame-line))`, its glow
     `rgba(var(--glow), a)`, its wallpaper `linear-gradient(var(--wall-modal), var(--wall-modal))` first.
     Only Dark has the orange frame; orange buttons stay orange everywhere.
   - Look at the new part in all three themes, desktop and phone, before committing.
   - Exported PNGs are always Dark: every html2canvas call removes `data-theme` in `onclone`.
   - The choice is in `localStorage["r1999_theme_v1"]`; the button is left of the language button.
13. **Timeline has two styles** (`timeline.js`): the card track, and Events / Banners History.
   - Game reset is 10:00 UTC: a run ending on a date ends at that reset, and the next starts then.
   - **Server picker** (toolbar, 2026-12-17): Global (default), TW (shown as just "TW", owner 2026-12-17; id `cn-tw-hk`), JP · KR (`TIMELINE_SERVERS` in `timeline.js`,
     choice in `r1999_timeline_server_v1`). The data stays Global; the other servers are the same dates at their own update hour
     (owner's call: CN / TW / HK 13 hours before Global, JP / KR 14 hours before, i.e. 05:00 / 04:00 UTC+8 on the same date), a fixed shift, no DST. Do not copy events per server.
     In a patch file an event or banner can carry `servers: ["global", "jp-kr"]` (where it runs) and
     `overrides: { "<server>": { "start", "end" } }` (that server's own dates); the derive scripts pass both through.
     Filters > Server time (`r1999_timeline_server_time_v1`) shows the server's clock instead of the visitor's; the pop-up names the zone.
   - Banner art has a clear background: in an Events bar it stands out over the top edge
     (`timelineSeatArt()`), in the pop-up it keeps its own size. Event art is a wide strip and stays inside.
   - Done events are in `localStorage["r1999_timeline_done_v1"]`, keyed by name, kind and patch
     (an event `id` moves with a sync); they are hidden unless Filters > Show done events is on.
   - Events / Banners History is the default style. A bar takes its colour from its own art (`timelineTint()`),
     not from its kind, and avoids the hues of the bars around it.
14. **Afflatus colours** (owner's rule, 2026-12-09). These are the canonical colours of the six
   afflatus types. New UI that colours by type uses them; do not invent other shades.

   | Afflatus | Colour |
   |---|---|
   | Mineral | `#5E4524` |
   | Spirit | `#6D3C71` |
   | Plant | `#286638` |
   | Beast | `#823838` |
   | Star | `#29415A` |
   | Intellect | `#86783C` |

   They are dark tones (rails, bars, gradients); a tag still follows rule 8. Older code has its own bright text shades:
   the DMG Calc formula tokens (`.dmc-tok-aff-*` in `styles.css`) predate this rule and were left as they are.
15. **Rotation builder** (`rotation-builder.js`, 2026-12-10, first version for the owner to test). Visitors make
   their own rotations in the Rotations board: `+ New`, or `Copy & edit` on a preset. A custom rotation is a
   `{ uid, custom }` entry in `localStorage["r1999_rotation_list_v1"]`, next to the `{ uid, presetId }` presets, and
   is saved on every change. Building is tap-only (tap a card in the tray, then a slot or `+`), so it works on a
   phone; Undo / Redo (Ctrl+Z / Ctrl+Y) last for the visit. Rounds are drawn by the plan's own `rotationSlotHtml`.
   Rotations travel as the editor's `.rotation.json` (Export file / Import); an import is cleaned against our data
   (unknown characters dropped, art paths must be `images/...`). Custom rotations share through the `#rc=` code below. Slot tags: AP Free, Precast, Custom (with text); card: Ultimate, Ramona surface; the tray's
   Other tab has the editor's action cards (Any, Move, Generate, Remove, Refresh, Merge) and 15 Energy cards.
   Card callouts (`round.annotations`, bracket / box / fork) are edited in the builder (✎ on a round, tap the
   first and last card) and drawn by the plan's own `drawRotationConnectors`. Title colour: the Editor's six afflatus swatches (`RB_TITLE_COLORS`, saved as `plaqueColor`; unsaved
   = the team type's default, a non-six colour shows as "Old colour"). Not edited yet: round notes. Hover / selection use the team colour (`--rot-tag-color`) and never move a card.
   `images/card_modulo/Move.png` is the owner's Figma Move card (node 939:20131), scaled to 164×217;
   `Any.png` is drawn from it (same frame, "Any" + dashed ring). Both are redrawn under old paths, so
   `ROT_ART_VERSION` in app.js adds `?v=` to their src: bump it when you redraw one of them.
   Wide screens (≥1200px) get a "Card panel" toggle by the size slider: the tray moves into a sticky 340px
   side panel (`.rb.is-panel`, height from `rbFitPanel`); the choice is kept in `r1999_rotation_builder_panel_v1`.
   Empty slots and the builder's + are exactly a card's box (84px × 288/376, same `.rot-slot.is-empty` markup), so
   they share the cards' top and bottom; only Ultimate cards stand taller. `guideSkillsFor` falls back to
   `data/character_skills.json` for a character `content/guide_skills.json` does not list yet.
   **`rotation-tools.js`** (loaded after rotation-builder.js, same globals) adds, for presets and custom rotations:
   - Share link: `/sim?lang=xx#rc=<code>`, code = `z` + base64url(deflate-raw JSON) or `j` + base64url(JSON), no
     server. The sim page shows "Save to my rotations"; the saved copy opens through
     `sessionStorage["r1999_rotation_open_v1"]`. `isSimPage` also accepts a `#rc=` hash.
   - Extra filter rows in the Filters menu (no sort menu: the owner removed it): my
     characters (`o:owned`), Afflatus = title colour (`h:#HEX`); plain values stay team types. (The characters row was removed.)
   - Pins (`r1999_rotation_marks_v1` = `{pin:[]}`, keys `p:<presetId>` / `u:<uid>`); pinned rotations come first. No favourites (owner removed them).
   - PNG export (`rtExportPng`): an offscreen 1100px plan drawn by html2canvas, always in the Gray theme (set on the
     cloned document only).
   - Owned characters: from the Suitcase (`userRoster[name].owned`); missing members are greyed with a "missing N" tag.
   - Compare: the plan pane splits into two read-only plans (stacked under 900px).

---

## 17. Event info and pictures come from Bluepoch

Owner's rule, 2026-12-07: **event info and event pictures come only from the official Bluepoch
preview post of the patch. An event that is not in the preview does not exist.** This is one more
allowed source next to the list in §1.3. **Summon banners are the exception**: the preview only
checks their names, dates and characters; they keep our own pictures and data.

- API: `POST https://re1999.bluepoch.com/activity/official/websites/information/query`, JSON body
  `{"gameId":60001,"id":"","informationType":"","current":1,"pageSize":50,"isTop":""}` (60001 English,
  70001 Japanese). A browser on another site gets 403, so only a script can call it.
- `npm run events:bluepoch -- --patch 4.0 --dry-run` shows the changes; without `--dry-run` it writes
  `content/patch_overviews/<patch>.json` and `images/events/v<patch>_bp_*`. Then run `npm run sync`.
  It adds missing events, **removes events the post does not have** (`--keep-extra` keeps them),
  and replaces dates and pictures. `--list` prints all posts; `--post <id>` picks one.
- An entry that stands for several sections of the post, or has another title, names them in its
  `bluepoch` list. The first one with a picture gives the banner.
- `meta.bluepoch_post` marks a patch as synced: `derive/events.mjs` then drops the Global events of
  that patch that the file does not list.
- Every event has one of **ten tags** (`scripts/events/tags.mjs`: Event Story, Character Story, Anecdote, Warm Up, Freebies,
  Mini-Game, Content, Bonus, Shop, Event Rerun). A `tag` in the patch file wins over the guess; `category` stays for the done ticks.
- `group: "<title>"` in the patch file makes an event a part of another one (`foldGroups()` in `derive/events.mjs`);
  delete it to split them again.
- The script reads **prices, limits and contents** of packs and garments into `packs`; the pop-up lists them. Do not
  summarise them away.
- A summon banner in the post is **confirmed**: the script writes its dates and characters to `banners` in the patch file, and
  `derive/banners.mjs` puts them in `data/banners.json` and drops `predicted`. Banner pictures stay ours.
  The post's "`<date>` Update: A, B, C" lines become `reruns` (the 5-star characters of a rerun banner).
- **Reward pictures come from the local Myssal checkout** (`scripts/events/icons.mjs`): portraits, buildings
  (`room_building` → `images/items/building/<id>.webp`, all 294 converted), blocks (`block_package` → `images/items/block/<id>.webp`),
  collectibles (`antique` → `images/items/collectible/<id>.webp`, all 18 converted), and the
  tickets of one banner (`Unitone · X`, `Decatone · X`), which must never show the plain Unilog icon.
  `icons.mjs` converts copied building, block and collectible art to WebP (`scripts/images/webp.mjs`); those three folders are
  `PROTECTED` in `scripts/sync/tools/prune-images.mjs`. It writes `icon` and `rarity` on the reward row
  and prints "Rewards without a picture". A name the global client does not have yet goes in `scripts/sync/maps/event-rewards.json`.
  Plural/shorthand item names (`Old Tickets` → `Old Ticket`, `Vision Blocks` → `Delicate Vision Blocks`) live in `pluralAliases` in `app.js`.
- A garment that is free through another event belongs to that event, not to the shop. A garment on sale is listed once, in Prices.
- **Timeline pictures are WebP** (`scripts/images/webp.mjs`, quality 86, same size in pixels; needs Python with Pillow). The scripts
  that download them write WebP. Pool banner art is `images/banners/pool/<key>.webp`. The old PNG / JPG files are unused and not deployed (`.assetsignore`).
- The pictures are 1202x210 strips. `timelineMarkStrip()` shows them whole, title below.

**A new patch, step by step:** `npm run events:bluepoch -- --patch <ver> --dry-run`, read the list, run it without `--dry-run`,
check `tag` and `group` in the patch file, `npm run sync`, `npm run sync:verify`, then look at the pop-ups in three themes and on a phone.

**Recurring modes: the one exception to this section** (owner's call, 2026-12-17). Limbo and Lucidscape (Artificial
Somnambulism) are in no preview post: they repeat every month, so `timeline.js` makes their runs (`TIMELINE_RECURRING`,
`timelineRecurringEvents()`, added to `timelineEventsData` in `buildTimelineEvents()`), not the data. Lucidscape resets on the 1st,
Limbo on the 16th, at the server's update (the server picker moves them like any event); a run lasts until the next reset.
Each clear pays 700 Clear Drops (1,400 a month); the Calculator counts the same from `data/gacha_rules.json` `income.limbo`, so
change both together. Their tag is **Recurring** (its own filter box), their rows sit under Shop, they are not on the Home card,
and the pop-up text is `timelineRecurringDetail()` + `timeline.recurring.*` (Shyn's template). Do not add other events this way without the owner's say.

**Tags** (colours: `[data-kind="..."]` in `styles.css`): Event Story = main event; Character Story; Anecdote = a "New Anecdote" section;
Warm Up = the short event before the next patch (A Glimpse of the Legend, Silhouettes Along the Thames); Freebies = log-in and free
gifts; Mini-Game; Content = combat modes (Mane's Bulletin, Focused Flashback, A Series of Dusks); Bonus = double drops, extra Decibels;
Shop (shown as Shop & Pass) = packs, garments, Roar Jukebox; Event Rerun.

**The Timeline shows all summon banners on top and all events under them by default** (bars and cards), with an **Events on top** toggle in Filters (`r1999_timeline_events_first_v1`).

**The Timeline card on Home** (`homeTimelineHtml()` in `timeline.js`) shows **events only: no summon banners, no Shop** (owner's rule). The Event Story is a
picture, the other events are bars in the Timeline's order with softer see-through colours, then up to three that start within 7 days. **No icons on event tags**, here or on the Timeline. Every row opens its pop-up; done events are hidden like on the Timeline.

**Summon banner rows**, from the top: Debut / Limited / Collab; Rerun; Ripples; then Event and Yearning together. Banners of one block
that do not overlap share a row. The last block is packed into as few rows as possible, newest on top, and also takes the ended
banners that find no free row above.

**Event row order on the Timeline** (same in every patch; `EVENT_GROUP_ORDER` and `timelineShopRank()` in `timeline.js`): Event Story; Freebies;
Character Story, Anecdote and Warm Up together; Mini-Game; Content; Bonus; Event Rerun; Shop; Recurring. **Inside Shop: garments first, Roar Jukebox
second, New Packs last**, each in its own rows. Inside the other groups: start date, then `priority`, then the longer run, then the title.
Ended events with no free row in their group go to the bottom.

**Groups:** sections under one picture, the Jukebox with Roaring Revelry, everything the shop sells except New Packs, and small log-in
gifts under the sign-in.

**The pop-up** (owner's choices):
- It stays 480px wide with the old list of contents. A bigger one was rejected.
- Header "B", for events and summon banners: tags and title over the blurred picture, the picture itself below them. Not an edge-to-edge strip.
- Visual order in rewards (both `Included` sub-events and `Rewards & Items`): **Garments first** (no extra "Garments" sub-heading), then Psychubes (regular, then Gluttony, then Greed; no quantity on them), then item tiles.
- An item tile shows its quantity only when it is more than 1.
- **Included sub-events own their rewards:** when an event has `sub_events` (Included), any reward belonging to a sub-event goes on that sub-event's `rewards` (including its `Decatone · ...` / garment / items) and is **not** repeated in the parent's `Rewards & Items` section (`timelineExtractEventVisuals(ev, { includeSubEvents: false })` skips `subEvents[].details`, deduplicates against `subEvents[].rewards`, and suppresses `generic:decatone`/`generic:unitone` when a sub-event already holds a named ticket). For two-part Sign-in events (Part I & Part II), put each part's Unilogs on its own `sub_event` (e.g. `Unilog x10` on Part I and `Unilog x10` on Part II for a 20-pull patch; `Unilog x7` each for a 14-pull patch).
