# Card Sizes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** print QR cards that fit any common badge holder, portrait or landscape (five presets plus a custom
measured size, one recommended), packed to use the most of every A4 sheet.

**Architecture:**
- `js/core/card-layouts.js` becomes the single source of geometry:
  - a layout *value* (`std-p`, `custom:82x102`, …) resolves to a spec with the card size;
  - a packer places cards on A4, upright or rotated, in stacked strips;
  - a parametric engine computes every content box for portrait and landscape badges.
- The cards view, the back side and the PNG renderer only read those boxes.

**Tech Stack:** plain ES modules, no build step, IndexedDB settings, `node:test` unit tests, headless
Chromium/Firefox e2e scripts.

**Spec:** docs/specs/2026-12-09-card-sizes-design.md

## Global Constraints

- **A4 only:** `PAGE_MM = {w: 210, h: 297}`. Every card stays ≥ **5 mm** from the paper edge
  (`PAGE_MARGIN_MM = 5`, replacing `MIN_MARGIN_MM = 8`).
- **Presets** (printed size, portrait W × H mm; each one also landscape):

  | Key | Label | Size | Note |
  |---|---|---|---|
  | `std` | «قياسية (بطاقة بنكية)» | 54 × 85.6 | `recommended: true` |
  | `md` | «متوسطة» | 70 × 100 | |
  | `lg` | «كبيرة ٩×١١ سم» | 84 × 104 | |
  | `in4x3` | «٤×٣ إنش» | 76 × 102 | |
  | `wide` | «٦٩×٩٥» | 69 × 95 | |

  Stickers stay `stickers` (48 × 56, 20 per sheet, unchanged).
- **Layout values (the `cardLayout` setting, device-local, never in backups or sync):**
  - presets: `<preset>-p` | `<preset>-l`;
  - custom: `custom:<W>x<H>`, the printed size in mm with ≤ 1 decimal;
  - `stickers`.
  - Legacy values: `badge` → `std-p`, `badge-lg` → `md-p`, `cr80` → `std-l`, `8` → `wide-l`. Anything unknown →
    `std-p`. A stored `cr80` or `8` also sets `cardPunchMark: false`, once.
- **Custom input:** the holder's inside opening, W 45–190 and H 45–270 mm. Printed = inside − 2 mm in each
  dimension. The orientation follows the numbers (W > H → landscape).
- **Custom refusal texts, verbatim:**
  - «المقاس صغير جداً على محتوى البطاقة»
  - «المقاس أكبر من أن يُطبع على ورقة A4»
  - «رمز QR سيكون أصغر من أن يُقرأ»
- **QR rules:**
  - at least version 4 (33 modules), with the 4-module quiet zone;
  - symbol ≥ `MIN_QR_MM` = 25 mm;
  - `std-p` keeps ≥ 30 mm and `md-p` ≥ 40 mm (existing `minSymbolMm`).
- **Packed counts per sheet:**

  | Preset | Portrait | Landscape |
  |---|---|---|
  | `std` | 10 | 10 |
  | `md` | 8 | 8 |
  | `lg` | 4 | 4 |
  | `in4x3` | 5 | 5 |
  | `wide` | 8 | 8 |
  | `stickers` | 20 | — |

- **Hard rules for every layout × punch on/off × photo on/off × halaqa on/off:**
  - boxes inside the card's safe area;
  - no two content boxes overlap;
  - QR rule met;
  - the name box holds ≥ 2 lines at ≥ its minimum font size.
- **Golden geometry:** `std-p` and `md-p` content boxes match today's `badgeBoxes('badge'|'badge-lg')` within
  1 mm (punch on, all photo/halaqa combinations).
- **Punch off** drops the 8 mm band and the hole: the content uses the full card. Punch on: band on top, in both
  orientations.
- **Copy:** all user-facing text is Arabic, short and plain. One recommended choice first («مُوصى به»), the rest
  under «مقاسات أخرى».
- **Repo hygiene:**
  - no mention of AI or assistants in code, docs or commits;
  - plain conventional commit messages, with no trailers.
- **Release:** v1.3.0. Bump `sw.js` `VERSION`, `js/version.js` and `package.json`, and add a CHANGELOG entry.

## Review Focus

1. **An install upgraded from 1.2.x** with `cardLayout` = `badge`, `badge-lg`, `cr80` or `8`. The page opens on
   the equivalent size, with no error, and the old portrait badges look the same.
2. **A custom size accepted, then an option toggled** (photo, halaqa, punch). The card must still respect every
   hard rule, because acceptance checked all eight combinations.
3. **Double-sided printing on a mixed (rotated + upright) sheet.** Each back must sit exactly behind its front,
   rotation included, after a long-edge flip.
4. **A very long student name or mosque name on the smallest landscape card** (`std-l`). It shrinks and wraps
   inside its box and never overflows.
5. **A partly filled last sheet in a mixed packing.** Crop marks only for strips in use, and no marks crossing a
   card.

---

### Task 1: Layout values, presets and the sheet packer

**Files:**
- Modify: `js/core/card-layouts.js` (presets, value resolution, packing, slots, crop marks, page counts)
- Modify: `js/types.js` (`CardLayoutKey` → string value; `CardLayout` fields below; `Slot` gains `rot`)
- Test: `tests/card-layouts.test.js` (rewrite the layout/slot/count tests for the new model)

**Interfaces:**
- Produces:
  - `PRESETS: ReadonlyArray<{key, label, w, h, recommended?}>`, in the order above.
  - `PRESET_VALUES: string[]`: all `<preset>-p|l` values, plus `'stickers'`.
  - `DEFAULT_LAYOUT = 'std-p'`.
  - `PAGE_MARGIN_MM = 5`.
  - `layoutOf(value): CardLayout`, where `CardLayout` is `{key, preset, orient: 'p'|'l', cardW, cardH, kind:
    'badge'|'sticker', label, title, units, qrVersion: 4, minSymbolMm}`. `key` is the normalized value; legacy
    and unknown values resolve as in Global Constraints.
  - `legacyLayoutPatch(value): {cardLayout: string, cardPunchMark?: false} | null`.
  - `parseCustom(insideW, insideH): {ok: true, value: string} | {ok: false, reason: string}`. Task 1 checks the
    range and the A4 fit; Task 2 adds the content checks.
  - `packSheet(cardW, cardH): Slot[]`, where `Slot = {x, y, w, h, rot: 0|90}`. `w`/`h` are the footprint on the
    sheet. RTL reading order within each strip.
  - `perPage(value)`, `sheetCount(n, value, {single})`, `cardSlots(value, {single})`,
    `cropMarks(value, {single, count})`: same meanings as today, over the packed slots.
- Consumes: nothing new.

- [ ] **Step 1: Write the failing tests.** Every test asserts the exact values from Global Constraints.
  - `presets and values`: `PRESETS` keys and order, `std` recommended, sizes; `PRESET_VALUES` has 11 entries.
  - `layoutOf resolves legacy and unknown values`: `badge→std-p`, `badge-lg→md-p`, `cr80→std-l`, `8→wide-l`,
    `nope→std-p`, `custom:82x102` → cardW 82, cardH 102, orient `p`.
  - `legacyLayoutPatch`: `cr80` → `{cardLayout: 'std-l', cardPunchMark: false}`; `badge` → `{cardLayout:
    'std-p'}`; `std-p` → `null`.
  - `packed counts per sheet`: the table above, for every preset × orientation, plus stickers 20.
  - `slots on the page`:
    - every slot is ≥ 5 mm from every page edge;
    - no two slots overlap (area > 0.01 mm²);
    - `rot` is 0 or 90, and for a rotated slot `w`/`h` are the card's `h`/`w`;
    - single mode gives one centred upright slot.
  - `custom range and A4 fit`:
    - inside 46 × 46 is ok in Task 1 (the content refusal comes in Task 2);
    - 44 × 100 → the range is refused;
    - 190 × 270 → ok, 1 per sheet;
    - printed size = inside − 2.
  - `crop marks`:
    - every mark lies in the page margin, outside every slot;
    - marks continue only the cut lines of strips in use (`count`);
    - no mark at an edge with < 3 mm of margin.
- [ ] **Step 2:** Run `npm test`. Expected: the new tests fail.
- [ ] **Step 3: Implement.**
  - Packer: try k = 0…⌊287/H⌋ upright rows of ⌊200/W⌋ cards, then rotated rows of ⌊200/H⌋ in the rest. Keep the
    most cards; on a tie, the fewest strips. Centre the stacked block on the page.
  - Crop marks: shorten to the available margin, with a 1.5 mm gap from the cut.
  - Keep `qrSymbolMm`, `symbolMmInBox` and `MIN_QR_MM`. Remove `LAYOUTS`/`LAYOUT_KEYS` only once nothing in
    `js/` imports them; their consumers change in Tasks 3–5, so keep thin compatibility exports until then.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(cards): card size presets, custom sizes and a sheet packer`

### Task 2: Parametric badge content (portrait and landscape)

**Files:**
- Modify: `js/core/card-layouts.js` (`badgeBoxes`, `badgeBrandBox` become parametric; `checkLayout`; the
  content checks in `parseCustom`)
- Test: `tests/card-layouts.test.js`

**Interfaces:**
- Consumes: `layoutOf` (Task 1).
- Produces:
  - `badgeBoxes(value, {photo, halaqa, punch}): {band: Box|null, hole: Box|null, photo: Box|null, panel, panelMode:
    'column'|'header', name, nameMax, nameMin, halaqa: Box|null, qr, id, degraded: boolean}`.
    - `band`/`hole` are null when punch is off.
    - `photo` is null when photos are off or when it was degraded away (`degraded: true`).
  - `badgeBrandBox(value, opts)`: same shape as today, computed for any size.
  - `checkLayout(value): {ok: true} | {ok: false, reason}`. It runs the hard rules over all 8 combinations and
    returns a refusal text from Global Constraints.
  - `parseCustom` also calls `checkLayout`.

- [ ] **Step 1: Write the failing tests.**
  - `golden: std-p and md-p match the 1.2 boxes within 1 mm`. Paste today's `badgeBoxes('badge'|'badge-lg')`
    outputs as fixtures, generated once from the current code before changing it.
  - `hard rules for every preset × orientation × punch × photo × halaqa`: everything inside the safe area, no
    overlap among photo/panel/name/halaqa/qr/id, QR symbol rule with 33 modules, name ≥ 2 lines.
  - `landscape arrangement`: in an `-l` layout, the QR box and the text column sit side by side, with no
    horizontal overlap and the QR on the left (`qr.x < name.x`).
  - `punch off drops the band`: `band === null`, and content starts above `BADGE_BAND_MM`.
  - `custom sizes`:
    - 50 × 60 inside → «المقاس صغير جداً على محتوى البطاقة»;
    - a size whose QR would be < 25 mm → «رمز QR سيكون أصغر من أن يُقرأ»;
    - 92 × 112 inside (the owner's holders) → ok;
    - a narrow size that only works without a photo → ok with `degraded: true` when photo is on.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The portrait engine scales today's proportions from W × H; landscape puts the QR at the full content height
    on the left, with the text column on the right.
  - Degrade rule: drop the photo box when it would make the name column narrower than 60% of the text column.
    If the layout is still invalid, refuse.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(cards): parametric badge layout for any size and orientation`

### Task 3: Printed sheets, back side and single card for every layout

**Files:**
- Modify: `js/views/cards.js` (`qrCard`, `badgeCard`, `sheet`, `backCard`, `backSheet`, single preview, `fit`)
- Modify: `css/app.css` (badge styles in mm for both orientations, rotated slots, punch-off cards, and removal of
  the old wallet-card styles once unused)
- Test: `tests/browser/cards-sizes.btest.js` (new; the runner picks up `*.btest.js`)

**Interfaces:**
- Consumes: `layoutOf`, `cardSlots`, `cropMarks`, `badgeBoxes`, `badgeBrandBox` (Tasks 1–2).
- Produces:
  - `qrCard(student, mosqueName, logoSrc, value, opts)`: any badge value, or stickers.
  - Sheets place each card at its slot. A `rot: 90` slot rotates the card about its centre, so its footprint is
    the slot.
  - The back sheet mirrors x for a long-edge flip and keeps each slot's rotation.

- [ ] **Step 1: Write failing browser tests.**
  - For `std-p`, `std-l`, `lg-p`, `in4x3-l` and one custom value, render a sheet of 12 students and assert:
    - the number of cards per sheet equals `perPage`;
    - each card's bounding rect (in mm, via `getBoundingClientRect` at a known scale) matches its slot within
      0.5 mm;
    - for duplex, each back card's centre equals the mirrored front centre.
  - Punch off: no `.badge-band` element.
- [ ] **Step 2:** Run `bash tests/run-browser.sh`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Remove the `kind: 'card'` wallet path (`cardHead`, `NAME_FIT` for `8`/`cr80`).
  - Make `SIZE_LABEL` come from the layout spec.
- [ ] **Step 4:** Run `bash tests/run-browser.sh`. Expected: `RESULT:PASS`.
- [ ] **Step 5: Commit:** `feat(cards): print every size and orientation, rotated slots and matching backs`

### Task 4: PNG and ZIP export for every layout

**Files:**
- Modify: `js/ui/board-canvas.js` (`drawBadge` for any value, portrait or landscape, punch off)
- Modify: `js/ui/card-export.js` (`renderStudentCard` uses the badge path for every badge value, with QR
  `minVersion: 4`)
- Test: `tests/browser/cards-sizes.btest.js`

**Interfaces:**
- Consumes: `badgeBoxes`, `badgeBrandBox`, `layoutOf`.
- Produces: `renderStudentCard(student, {layout: value, ...})`, a PNG with the card's exact proportions and
  ≥ 1200 px on its short side.

- [ ] **Step 1: Write failing tests.** For `std-l`, `lg-p` and one custom value:
  - the PNG's width/height ratio equals cardW/cardH within 0.5%;
  - the QR decodes from the PNG (use the repo's QR decoder in browser tests, as the existing export tests do).
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(cards): card images for every size and orientation`

### Task 5: Size picker, custom size and setting migration

**Files:**
- Modify: `js/views/cards.js` (the picker replaces the five-button segmented control)
- Modify: `js/data/repo.js` (apply `legacyLayoutPatch` once when settings are read; save the patch)
- Modify: `css/app.css`
- Test: `tests/browser/cards-sizes.btest.js`; update `tests/e2e/verify-ui.mjs`, which uses `[data-layout]`

**Interfaces:**
- Consumes: `PRESETS`, `layoutOf`, `parseCustom`, `perPage`, `legacyLayoutPatch`.
- Produces these DOM hooks for the e2e scripts:
  - `[data-size="<preset>|stickers|custom"]`;
  - `[data-orient="p"|"l"]`;
  - `[data-custom-w]`, `[data-custom-h]`;
  - `[data-custom-result]`;
  - `[data-sizes-more]`, the «مقاسات أخرى» toggle.

  The current value is mirrored on `.cards-page[data-layout="<value>"]`.

- [ ] **Step 1: Write failing tests.**
  - A fresh install shows «قياسية (بطاقة بنكية)» first, with «مُوصى به» and «١٠ في الصفحة».
  - «مقاسات أخرى» is collapsed.
  - Choosing `lg` then «أفقي» saves `lg-l`.
  - Custom: 50 × 60 shows the "too small" text and keeps the previous layout; 92 × 112 shows «تُطبع ٩٠×١١٠ مم ·
    … في الصفحة» and saves `custom:90x110`.
  - A stored `cr80` opens as `std-l`, with punch off and saved once.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The orientation control is hidden for stickers and for custom sizes, where the numbers decide.
  - The punch, halaqa and back options are shown for every badge value and hidden for stickers.
- [ ] **Step 4:** Run `bash tests/run-browser.sh` and `node tests/e2e/verify-ui.mjs <url> <dir>`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(cards): size picker with a recommended size and a measured custom size`

### Task 6: Print e2e for every size, docs and release 1.3.0

**Files:**
- Modify: `tests/e2e/firefox-print.mjs`. Loop over all preset values plus `custom:90x110`, through the picker
  hooks. For each: expected pages = ⌈25 / perPage⌉, 25 decoded unique QRs, min QR ≥ the layout's `minSymbolMm`.
  Decode rotated slots too (rotate the crop before decoding).
- Modify: `tests/e2e/verify-ui.mjs`. Screenshots of `std-p`, `std-l`, `lg-p` and custom, plus the back side on a
  mixed sheet.
- Modify: `docs/USER-GUIDE.md` (the cards section: the recommended size, «مقاسات أخرى», measuring a holder,
  orientation, «علامة ثقب الشريط»), `docs/ARCHITECTURE.md` (card geometry), `CHANGELOG.md` (1.3.0), `sw.js`
  `VERSION`, `js/version.js`, `package.json`.

- [ ] **Step 1:** Update the e2e scripts. Run `node tests/e2e/firefox-print.mjs <url> <dir>`.
  Expected: `FIREFOX-PRINT:PASS`.
- [ ] **Step 2:** Run the full gate:
  - `npm test`
  - `bash tests/run-browser.sh`
  - `node tests/offline-check.mjs <url>`
  - `node tests/update-check.mjs <url>`
  - `node tests/e2e/verify-ui.mjs <url> <dir>`
  - `node tests/perf/perf.mjs`

  Expected: all PASS.
- [ ] **Step 3:** Write the docs and the version bump. `tests/sw-assets.test.js` must pass.
- [ ] **Step 4: Commit:** `chore: v1.3.0 — card sizes`
