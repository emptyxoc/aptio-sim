# Gigabyte: Smart Fan, SPD Info, Q-Flash

Drawn since 25 Dec 2026 by `packages/interface-packs/src/gigabyte-windows`. Keys: F6, Ctrl+S, F8. None of these windows was compared pixel by pixel with a real screen.

| Boards | Smart Fan | SPD Info | Q-Flash | Code |
|---|---|---|---|---|
| Z390, Z490 | Smart Fan 5 | yes | Task, File, Run, Done | `classic.ts` |
| Z170X-SOC Force | Smart Fan 5 | not in the setup | the same, own picture sheet 5F9BEDF1 | `classic.ts`, `edge.ts` |
| Z790 | Smart Fan 6 | yes | the same | `modern.ts`, `uc-look.ts` |
| X870 (2), Z890 (2) | Smart Fan 6 | yes | the same | `modern.ts`, `gigabyte/look.ts` |
| Z77X-UP7, Z97X-SOC Force | only in the 3D BIOS | not in the setup | menu "Q-Flash Utility v1.05" | `gigabyte-skin/flash.ts` |

## Where things come from

- Pictures, colours, texts and fan names: the image. The fans and their settings are the rows of the hidden fan forms, so a change here changes the same setting as on the page.
- Places: read from the code of the module that draws them. Z170X: 318d8, 31c54, 33d1c and table 8b0 of its `CoolGUIDxe`.
- Z77, Z97: module QFlash (132EC73B-3025-4FBF-B193-8ACB50EFBD89) holds the words and the order. It asks AMITSE for the windows, so they use the skin's own pieces. Their size is inferred (`gigabyte-skin-dialog-size-not-read`). The menu has further text lines on the real board; what they say was not read, so they are left out.

## Simulated or inferred

- **Q-Flash never reads or writes a file.** The stick, the file on it and the progress are simulated and named so. "Reboot" ends in the app's restart screen.
- Fan curves of the presets, readings, SPD contents: virtual hardware. A hand-made curve is kept until the simulator is restarted.
- Flash chip names are plausible, not read.
- Z890 AORUS MASTER AI TOP: which theme it starts with is decided by another driver at run time. Used is the only theme in the file that fits this layout (`gigabyte-only-theme-for-this-layout`). Two older themes (278F2742, B242FB4E) are not drawn.

## Missing

"TUNE ALL", "EZ Tuning", loading and saving fan profiles: the app says that it cannot draw them.

## Pictures looked at, not stored in `packages/`

- https://3dnews.ru/982213/ (Z390)
- https://www.techpowerup.com/review/gigabyte-z490-aorus-master/5.html
- https://www.thefpsreview.com/2026/11/09/gigabyte-z890-aorus-elite-x-ice-motherboard-review/2/
- https://www.techpowerup.com/review/gigabyte-x870-aorus-elite-wifi-7/6.html
