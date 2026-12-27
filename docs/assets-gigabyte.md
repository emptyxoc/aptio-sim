# Gigabyte interface: Advanced Mode page

Source: `CoolGUIDxe` (3B87CD35-0D65-415E-8B35-0DDADA13F30E) and the theme drivers of the X870 AORUS TACHYON ICE F10.
Compared with X870 AORUS ELITE WIFI7 ICE F13g and Z890 AORUS TACHYON ICE F2. Static reading only. There are no
captures, so nothing here has been checked against a real screen.

Evidence: addresses are RVAs in the Tachyon's `CoolGUIDxe`, unless a theme is named (file offset = RVA - 0xC00).
Status: **proven** = read from the code path that draws or creates it. **inferred** = a step is missing, named in the text.
Column E: `yes` = `extractGigabyte()` returns it from the opened image, `-` = only in this document.

## How the values reach a pack

`extractGigabyte()` finds the library by the window ids it holds, its two function tables by their shape and by the
two scale functions, and each drawing function by the ids, messages and table calls it uses. No address is stored.
Records: geometry `page = advancedPage(themeGuid)`, colours `theme = themeGuid` with a widget other than `theme`.
A theme gets the full set or none; then there is a `gigabyte-layout` warning that names the missing parts.

- Picture numbers are resource ids. The picture is `pack.meta['res:' + 4 hex digits]` in the pack whose `meta.theme` is the theme.
- `state:N:part` is what the theme sets for window state N; state 6 means all states and comes first.
- `row.text` and so on come from the library. Theme styles are applied after them (queued message 0x27A), so they win.

Theme looks (`state:N:part`) and the tab bar shift of 12 come from stepping through the theme's own small functions with
given inputs. The owner approved that on 25 Dec 2026 for these functions only (no other firmware code is run). `interpretThemeCode: false`
leaves them out.

## Base

| Value | Meaning | Evidence | Status | E |
|---|---|---|---|---|
| 1920 x 1080 | design size; x = n * width / 1920, y = n * height / 1080 | 2dee0, 2df10 | proven | yes |
| 0x1F | lowest theme record version that uses this page variant; all shipped themes do | 12188 | proven | (used) |
| `page.defaultTheme` | theme started when no other version is stored: 0x22 AorusBR 25, on the Elite 0x21 Aorus 25 | 12144 | proven for the compare; that no version is stored at first start is inferred | yes |

## Areas (x, y, width, height)

| Value | Meaning | Evidence | Status | E |
|---|---|---|---|---|
| picture 1, full screen | background, JPEG 1920 x 1080 | 90e6 | proven | yes |
| picture 9 at 44, 24 | logo, 200 x 40; only when service call 0x84 (9107) returns 0 | 912d | proven; the 0 is inferred | yes |
| 40, 120, 1838 x 88 | tab bar; base rectangle y 108, each theme moves it by 12 (metric 34) | 31811; AorusBR RVA 3f12 | proven | yes |
| 45, 202, metric(13, 1355) x 708 | item list | 34804 | proven | yes |
| 45, 910, 1240 x metric(11, 140) | help | 34804 | proven | yes |
| 1402, 172, 472 x 768 | information panel; only created when a content provider is registered | 34804 | proven; that the provider is present is inferred | yes |
| 1664, 952 and 1456, 952, 200 x 44 | bottom buttons "Q-Flash [F8]" and string 0x9DB + " [F6]" (0x3CF0 on Z890) | 33608, 33360 | proven | rectangle |
| 1355 / 1405 / 1455, 31, 26 x 26 | header icons, pictures 0x120B, 0x1215, 0x121F | 31374 | proven | yes |
| 1505, 16, 103 x 59 | fourth header button, fills 0x1201 to 0x1203, icons 0x1229 to 0x122B | 31374 | proven | - |
| right edge metric(24, 1752), height 52 | clock, centred in theme rectangle 1 (1560, 0, 360 x 88) | 331d0 | proven | yes |

The text "ADVANCED MODE" is not drawn by the header with these themes (flag 7781a, set only for versions below 0x15).

## Tabs

| Value | Meaning | Evidence | Status | E |
|---|---|---|---|---|
| y 2, height 36, gap 12, first x 0 | placement inside the bar | 30da4 | proven | yes (not first x) |
| text width + 40 | width of a tab | 30e68 | proven | yes |
| text and 3 pixel line ff46e6e6 | look per theme; the line belongs to states 3 and 5, drawn at the bottom edge | style 0x1304 in the theme | proven; that 3 and 5 are the selected and focused tab is inferred | yes |

## Item list

| Value | Meaning | Evidence | Status | E |
|---|---|---|---|---|
| 32 | row height; 708 / 32 = 22 rows visible | 48eeb | proven | yes |
| 2 | x of a row; width = list - 4 - scroll bar | 479d4 | proven | yes |
| 12, 36, 720, then 948 + 108 k | marker, label, value and extra columns; unit 12 | 57c2a and the other row builders store the table; 45f4c scales it | proven | yes |
| 5 | text y once an outline font is loaded, else 2 | 707b, 2 is in the data | inferred (`outline-font-loaded`) | yes |
| 30 | height of a cell | 45fef | proven | yes |
| 0x350 | favourites star (20 x 20), only when bit 2 of the row flags is set; right edge 8 before the value column | 467ec | proven; "favourites" is read from the picture | yes |
| 0x73E | triangle (18 x 18), only for rows whose text has a special code | 467ec | proven | yes |
| 0x741 | submenu marker (10 x 10), column 0, centred in the cell | row drawing | proven | - |
| colour 112 / 110 | text normal / selected | 467ec | proven | yes |
| ff808080 | grayed text | 467ec, status from 57adc | proven | yes |
| theme style class 95, state 5 | selected-row fill, alpha blended: 2e000000 light, 2effffff dark | theme | proven | yes |
| colour 48 on ff404040 | edited field | 467ec | proven | yes |
| colour 111, 34 | text rows; third column of a list with a header row | 467ec | proven | yes |
| ffffff00, ffff0000 | value outside its limits, two levels | 467ec | proven; the meaning of the levels is inferred | yes |
| no stripes | metric 18 is absent, default 0 | list drawing | proven | - |
| 12 | scroll bar width, from picture 0x40F | A100CC00 | inferred | - |
| 0x40F, 0x410 | up arrow in two states; the setup makes the down arrows by mirroring them (0xE76, 0xE77) | 5c2d to 5cb9 | proven; that 2e44 mirrors is inferred from its use | - |

## Help, panel, fonts

| Value | Meaning | Evidence | Status | E |
|---|---|---|---|---|
| 22, colour 109 | help font and colour; inset x 12, y 3 | class 38 procedure | proven | font, colour |
| ff71717a, 1 pixel | panel frame | theme style class 37 | proven | yes |
| cards: x 32, width 416 (or 248 + 152 at x 288) | first y 40; step 70 and height 68, or step 36 and height 34 | 341a8 | proven | - |
| 28 / 24 / 36 / 24 / 22 | card title, label, value, unit, small text; colours 34, 35, 36 | 341a8 | proven | - |
| 24, colour 98 | default font | e938 | proven | yes |
| 24 and 48, colours 5 and 6 | clock date and time | 331d0 | proven | sizes |
| Noto Sans 6EE97A9C-AECD-42B0-949B-6608779CE62A, Noto Sans JP B2531C2C-0A9E-4DAB-9704-76571D50C57A | outline fonts that are loaded; the JP font is asked first. Rules for size, baseline and widths: [pack-gigabyte.md](pack-gigabyte.md) | 6f54 | proven | - |

## Comparison of the three images

- The same for every theme they share: all geometry, colours, style values and the picture map used by this page.
- Different: default theme (Elite: Aorus 25; both Tachyons: AorusBR 25). The Z890 has no Aorus 25 theme, uses string
  0x3CF0 for the second bottom button, and its code calls the helpers differently. Addresses differ in all three.

## Missing

- Look of the scroll bar track and thumb: pictures 0xE6E and 0xE6F are in no theme.
- Icons of the two bottom buttons: 0x833 and 0x835 are in no theme. The fallback table is filled at run time (12429).
- Purpose of window A100C101 (627, 25, width 666) and of theme rectangles 2, 3, 5, 7, 8 and 9.
- Names of the window states 1 to 5; card fill (theme style class 36). The content of the information panel is described in pack-gigabyte.md.
- A key legend other than the two bottom buttons was not found on this page.
- Order in which the outline fonts are used, and their line metrics. Text positions depend on both.

## Number tables and older boards
- Item, driver and step tables of the overclocking service: format in the comment of `readNumberTexts` (`setup-data.ts`). Pointers count from the PE image base. When a module has no data section (Z170X), `.text` is searched too.
- Skin files of Z77 and Z97 and the older pictures: docs/pack-gigabyte-old.md.
