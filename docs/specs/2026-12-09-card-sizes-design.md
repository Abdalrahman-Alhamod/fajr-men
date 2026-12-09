# Card sizes: every badge holder, portrait or landscape — design

Status: draft for approval · 2026-12-09

## Why

The owner bought plastic badge holders of about 9 × 11 cm (portrait). They are larger than the biggest card the
app prints (70 × 100 mm). Holders on the market come in many sizes, portrait and landscape, and every
manufacturer differs by a few millimetres. A fixed short list of sizes will keep failing the next mosque that buys
a different holder.

**Goal:** print a card that fits any common holder, in either orientation, and still read well and scan reliably.

**Overriding UX rule:** one recommended size up front, and nothing confusing for a supervisor who does not care.

## Goals

- Built-in sizes for the most common holders, each available **portrait (عمودي) and landscape (أفقي)**.
- A **custom size**: the user measures the holder's inside opening with a ruler and types width × height in mm.
- **One recommended size**, marked «مُوصى به» and shown first. The others sit under «مقاسات أخرى».
- The app works out the rest for every size and orientation: cards per A4 sheet, positions, crop marks, the
  content layout and the QR size.
- Everything that prints or exports a card works for every size and orientation:
  - the printed front;
  - the back side (`cardBack`);
  - single-card print;
  - the PNG/ZIP export;
  - the preview.

## Non-goals

- Paper other than A4.
- Changing sticker sizes.
- Visual redesign of the card. The content stays the same: logo, mosque name, photo, name, halaqa, QR and id.
- The wider UX rethink, which is a separate project.

## Anti-goals (a failure even if it "works")

- A size choice that confuses the everyday user: long lists, jargon, or required measuring.
- A card whose QR no longer scans comfortably, or whose text runs out of its box.
- The two existing badge sizes visibly changing for current users.

## Decisions

### Sizes (paper size of the printed card, mm, given portrait as W × H)

| Key | Label | Size | Note |
|---|---|---|---|
| `std` | «قياسية (بطاقة بنكية)» | 54 × 85.6 | **recommended**. Cheapest and most available holders; 10 per sheet |
| `md` | «متوسطة» | 70 × 100 | today's «كبيرة» |
| `lg` | «كبيرة ٩×١١ سم» | 84 × 104 | **new**. Fits ~90 × 110 holders, which is the owner's |
| `in4x3` | «٤×٣ إنش» | 76 × 102 | **new**. Very common imported holder |
| `wide` | «٦٩×٩٥» | 69 × 95 | today's «٨ بطاقات», landscape by default |

Each size has portrait and landscape. A6 is left out of the presets (2 per sheet at best); «مقاس مخصص» covers it.

**Custom size:**
- The user enters the holder's inside opening, **W 45–190, H 45–270 mm**.
- The printed card is **2 mm smaller in each dimension** (1 mm play per side) so it slides in.
- The orientation follows the numbers, so the user never picks it separately.
- It is refused, with a plain Arabic reason, per «Small or extreme custom sizes» below.

**Stickers («ملصقات»)** stay as they are, as a separate choice.

### Orientation

- **Portrait (عمودي):** today's badge design.
  - the punch band on top;
  - photo beside the brand panel;
  - the name;
  - the QR below;
  - the id at the bottom.
- **Landscape (أفقي):** a landscape badge.
  - the punch band along the top long edge;
  - the QR on one side (the left, in RTL reading the content comes first);
  - logo/mosque name, photo, name and halaqa on the other side;
  - the id under the QR.
- The punch-mark option («علامة ثقب الشريط») applies to both orientations (see Punch band). Today's `card`
  kind (`cr80`, `8`) merges into landscape badges.

### Sheet packing: use all the paper (owner's request, 2026-12-09)

- **Goal:** the most cards per A4 sheet for every size, to save paper and ink.
- **Rotation on the sheet:** a card may be placed rotated 90° on the sheet. Its design and orientation stay the
  same: a portrait badge is still a portrait badge once cut.
- **Mixed packing:** a sheet may hold horizontal strips of upright cards plus strips of rotated cards. The packer
  tries every split and keeps the one with the most cards; on a tie, the fewest strips.
  - Example: 54 × 85.6 portrait gives 10 per sheet (rotated, 2 × 5), against 9 today.
- **Guillotine-friendly:** cards share their edges, with no gaps. Every cut runs straight across a strip, and the
  strips are stacked, so a paper cutter still works.
- **Margins:** at least 5 mm from the paper edge (printer limit), down from 8 mm. Crop marks go in whatever
  margin remains, and are left out at an edge with under 3 mm of room. The shared edges are the cut lines anyway.
- **Back side:** it mirrors the front's exact slots, rotations included, so duplex printing lines up.
- **Shown counts:** the per-page count shown in the picker is the packed count.
- **Tests:** the packed count for every preset × orientation is pinned. No slot overlaps another or leaves the
  printable area. The Firefox print test decodes every QR on a mixed sheet.

### Punch band (decided after the builder check)

- **Punch on:** the 8 mm band and the hole guide sit on top, in both orientations.
- **Punch off:** the band is dropped and the content uses the full card. Punch is therefore a third layout input,
  next to photo and halaqa, and part of the test matrix.
- **Landscape with punch off** uses the new landscape layout without the band. Today's wallet-card look (logo
  header across the top) is not kept. This is the one intended visible change, for `cr80`/`8` users only.
- **Migration:** a stored `cr80` or `8` also sets `cardPunchMark: false` once. Those users then get no band they
  never had.

### Small or extreme custom sizes (decided after the builder check)

- **Degrade before refusing.** When the photo box does not fit beside the brand panel, the engine drops the photo
  box: the same as photos off for cards. Only if even that layout breaks a hard rule is the size refused.
  - Message when the card is too narrow or short: «المقاس صغير جداً على محتوى البطاقة».
  - Message when it does not fit A4: «المقاس أكبر من أن يُطبع على ورقة A4».
  - Message when the QR would be too small: «رمز QR سيكون أصغر من أن يُقرأ».
- **Acceptance.** A custom size is accepted only when all eight punch × photo × halaqa combinations satisfy the
  hard rules, possibly after degrading. Toggling an option later can then never break it.
- **Input ranges:** W 45–190, H 45–270 mm.

### QR size rule (decided after the builder check)

- The QR keeps at least version 4 (33 modules), as today. A size is checked against that module count.
- **New sizes and custom sizes:** symbol ≥ `MIN_QR_MM` (25 mm).
- **Existing portrait sizes** keep their current stricter minimums: 30 mm for 54 × 85.6 and 40 mm for 70 × 100.
  The golden tests and the Firefox print test keep checking those.

### Layout engine

- `js/core/card-layouts.js` gets a **parametric layout**: one function per orientation that computes every content
  box from W × H, plus the photo/halaqa options. It replaces the constants hand-tuned per size.
- Every printing, back-side and PNG path keeps using the shared box functions. The printed card and the PNG must
  stay identical, as today.
- **Hard rules, tested for every size × orientation × punch on/off × photo on/off × halaqa on/off:**
  - all boxes inside the card's safe area;
  - no two content boxes overlap;
  - QR symbol ≥ 25 mm;
  - the name fits at least 2 lines at ≥ the current minimum font size.
- **The existing sizes keep their look.** The engine's boxes for 54 × 85.6 and 70 × 100 portrait match today's
  `badgeBoxes` within 1 mm, checked by golden tests.

### The size picker (Cards screen)

```
مقاس البطاقة
 ● قياسية (بطاقة بنكية) ٥٤×٨٦ — مُوصى به · ٩ في الصفحة
 [ عمودي | أفقي ]
 ▸ مقاسات أخرى        (collapsed: متوسطة · كبيرة ٩×١١ سم · ٤×٣ إنش · ٦٩×٩٥ · ملصقات · مقاس مخصص)
```

- Each choice shows its size in mm and how many fit on a page.
- «مقاس مخصص» opens two number fields, «العرض» and «الارتفاع», with the hint «قِس فتحة الغلاف من الداخل
  بالمسطرة». A live line shows the result: «تُطبع ٨٢×١٠٢ مم · ٤ في الصفحة», or the reason it is refused.

### Setting and compatibility

- `cardLayout` stays device-local: not in backups, not synced. New values:
  - a preset: `std-p`, `std-l`, `md-p`, `md-l`, `lg-p`, `lg-l`, `in4x3-p`, `in4x3-l`, `wide-p`, `wide-l`;
  - a custom size: `custom:<W>x<H>`, the printed size in mm (one decimal);
  - `stickers`.
- Old values map on read: `badge` → `std-p`, `badge-lg` → `md-p`, `cr80` → `std-l`, `8` → `wide-l`. An unknown
  value → `std-p`.

## Testing

- **Unit tests:** the geometry rules above for every preset × orientation, plus a range of custom sizes,
  including the extremes. Also the per-page counts, old-value mapping and refusal reasons.
- **Firefox print test** (extended from `tests/e2e/firefox-print.mjs`): every preset × orientation plus one custom
  size prints the expected page count. Every QR decodes and is unique, with min QR ≥ 25 mm.
- **verify-ui:** the picker (recommended first, «مقاسات أخرى», custom refused and accepted), a print preview per
  orientation, and the back side.
- PNG export matches the print for a portrait and a landscape size.
- Perf: unchanged budget.

## Docs and release

- USER-GUIDE cards section: which size to choose, measuring a holder, orientation.
- CHANGELOG **1.3.0**; version bump in `sw.js`, `js/version.js` and `package.json`.

## Left to the builder

- The exact proportions of the parametric layout, within the hard rules and golden tests.
- The landscape content arrangement details, within the description above.
- Picker markup and styling, within the sketch and existing components.
