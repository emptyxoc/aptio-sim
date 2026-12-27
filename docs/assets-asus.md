# ASUS interface resources

How ASUS stores pictures, colours, fonts, texts and layout, and how to use what `extractAsus` returns.
Facts come from the local images only. "Code" means read in the disassembly of AMITSE; nothing was executed. Code addresses are for Maximus VII Impact 3503 unless noted.

**Proven** = read in the code, or the stored data leaves no other reading, or an exact match with a screenshot. **Inferred** = fits everything seen, not confirmed.

## Verdict on geometry

**Found as data** in every ASUS image from Maximus VII Impact (2014) to Z890 Apex and B850-I Neo (2026).
The interface module AMITSE (`B1DA0ADF-4F77-4070-A88E-BFFE1C60529A`) holds complete page trees: parents, positions, sizes, colours, fonts, picture numbers and string numbers.
Not everything is placed by data: menu rows, tab buttons and hardware monitor values are created by code from style lists without a widget (role `templates`).
P8Z68-V and Rampage IV Extreme do not use this scheme. Their layout has not been searched for yet.

## Pictures

Each pack is a Win32 resource file (`.RES`) in one freeform FFS file: an empty first entry (`00000000 20000000 FFFF0000 FFFF0000` and 16 zero bytes), then per entry `u32 dataSize`, `u32 headerSize`, type, name, 16 bytes of fixed fields, data, padding to 4 bytes. Type and name are `FFFF` plus a 16-bit number, or UTF-16 text.
**The picture number in the layout is the name number**, and `PictureRef.index` keeps it.

| Pack | Module | Images |
|---|---|---|
| `asus-setup` | CC5840D2-D8EA-459E-BAF4-349AC710EBBE | all from Maximus VII on |
| `asus-ez-2011`, `asus-advanced-2011`, `asus-common-2011`, `asus-ezflash-2011` | 3D9D911C, 4B13CE01, 0E0DB566, 3DCE5A33 | P8Z68-V, Rampage IV Extreme |

The names of the four older packs are guesses. Only 3D9D911C (AMITSE) and 3DCE5A33 (EzFlash) have a proven user.

### Pictures that the firmware itself lacks

Some styles name pictures that no pack of that image holds. These are gaps in the firmware, not reading errors: the same record form resolves everywhere else, and one of the numbers exists in later packs. They are reported as warning `layout-picture-missing` and stay empty.

| Image | Number | Where |
|---|---|---|
| Maximus VIII Impact 3801 | A16 | EZ Flash page, style AB811, 18x18. The style also has no pack GUID. A16 exists from Maximus IX on |
| Maximus IX Apex 1301, X Apex 2701 | 951, 96F | styles B806 and B807, which no widget uses. In none of the 10 images checked |

### Number ranges (contact sheet of Maximus XI Gene 1602; hexadecimal)

| Range | Content |
|---|---|
| 4000 | page background, 1024x768 |
| 1, 2, B, C, 300 | frames, lines, separators |
| 4, 5, 723 | logo, title "Advanced Mode", title "EZ Mode" |
| 6-A | info, exit, back; second of a pair is the red variant |
| 100-109 | On/Off switch: 100-104 and 105-109 are the two positions, each in 5 states |
| 10B, 111-114 | drop-down box, check boxes |
| 200-21F | markers, tree and expand arrows |
| 301-317 | tool bar icons in pairs white and red: 305 language, 307 favourites, 30D gear, 30F fan, 313 light, 315 AI |
| 403-40E | fan curve area and handles, gauge |
| 500-514 | button boxes, close, arrows, by state |
| 600 | Quick Note paper |
| 700-708 | EZ Mode frame, fan graph, tuning gauges |
| 70D-722 | boot device rows: device type times state |
| 727-73E | fan animation, one picture per step |
| 800-816 | windows, warning marks, PCIe slots |
| 901-92B | tuning wizard pictures, three each: grey, white, red |
| A00, A01 | mouse pointer: arrow, hand |
| A04-A1F | EZ Flash and network pictures, three each |
| A20-A22 | ASUS logo, two TUF logos |

## Layout: node record, 32 bytes

| Offset | Field | Evidence |
|---|---|---|
| +00 u64 | handler address, 0 if none | proven, code |
| +08 u16 | string number, see "Texts" | proven, code and content |
| +0C u32 | type of the control's value, see "Texts" | inferred |
| +10 u32 | widget class | proven, code |
| +14 u32 | widget number of the parent, 0 = root | proven, code |
| +18 u32 | widget number | proven, code |
| +1C u32 | style number | proven, code |

The loop at 0x3DF7C copies these fields for a fixed count of 18 nodes, which equals the table length found by the reader.

## Layout: style record, 24 bytes

`u32 style, u32 property, 16 bytes value`. A list ends with property 0, a sheet with an all-zero record. The function that applies a sheet (0x4E530) walks the tree and takes the **first** list with the style number of the node.

**The same style number has other values in other sheets.** `layouts` already resolves every page to its own sheet. If the code that loads the table also loads the sheet, the node origin is `extracted`. Otherwise the closest fitting sheet is used and the origin is `inferred`, rule `nearest-style-sheet` (13 of 34 pages on Gene 1602, 9 of 26 on Maximus VII, 31 of 57 on Z890).

**B850-I Neo** has every sheet three times: 1024x768, **1600x1200** and 1920x1080. It also uses property numbers 401 to 442, which no other image here has. Until 25 Dec 2026 the reader stopped at them, so its sheets fell into pieces and its pages got wrong ones. All its sheets are now read whole, apart from two short ones (15BFD8, 15C2D8) and the date page (22E050, 22FCA0). Storage types of the new numbers were not read from the code; every value fits 32 bits.

| Number | Meaning | Status |
|---|---|---|
| 421-425 | arrow picture of a drop-down: normal, focus, hover, both, disabled | inferred: pictures 60E to 61B, the last one differs |
| 1A7 | a tab is as wide as its text plus `contentX` | inferred: only then do eight tabs fit at 1024 and 1920 |
| 409, 40B, 434, 43C, 439, 442 and others | open | the raw value is in `layouts` |

### Coordinates

- x and y are **relative to the parent** (proven on screenshots by pack-asus; 93 % of the children on Gene 1602 also lie fully inside their parent).
- `LayoutPage.native` is the resolution of the values. Maximus VII to Z790 and B550: **1024x768**. Z890 and B850: every page twice, **1920x1080** and **1024x768**.
- Scaling: the code computes screen width / 1024 and screen height / 768 and multiplies every x, y, width, height and font size (0x6FB27, 0x4E1E8). At 1024x768 both are 1.
- How Z890 chooses between its two sets is not proven. pack-asus saw 1920x1080 with "Full HD Setup" = Enabled.

### State slots

A widget keeps five colours, backgrounds, pictures and icons. The paint function (0x5FFC8) reads three fields of the widget and picks one slot. **Proven** by its branches, in this order:

| Field | Condition | Slot | Colour | Background | Picture | Icon |
|---|---|---|---|---|---|---|
| +320 or +32E | set | disabled | 13B | 153 | none | 182 |
| +324 and +32C | both set | focus and hover | 13D | 152 | 178 | 181 |
| +324 | set | hover | 13C | 151 | 177 | 180 |
| +32C or +32D | set | focus | 13A | 150 | 175 | 17F |
| none | | normal | 131 | 132 | 174 | 17E |

- +32C is the focus: its setter (0x65C64) also registers the widget as the single owner in a global object. +324 is the pointer: set and cleared by two functions of their own (0x65AFC, 0x65BB8).
- Screenshots agree: 150 = 66A20000 is the bar of the focused row, and 13C = FF0037 the red text under the mouse. The wizard icons follow it too (grey normal, red focus, white hover).
- There is no slot for "pressed". The disabled picture (176) and disabled picture file (145) are in the data, but the code that applies styles skips both.

### Properties

Numbers are for Maximus VII to Z790 and B550 (numbering `a`). Z890 and B850 use numbering `b`: 153, 155, 15E, 162 and 202 are new there and later numbers move up (174 becomes 178). `LayoutStyle.name` is the same for both, so **use the name, not the number**.
Storage types are proven for all numbers: they were read from the jump tables of the function that applies styles.

| Number | Name | Status | Evidence |
|---|---|---|---|
| 12D, 12E | x, y | proven | scaled by the matching axis; screenshots |
| 12F, 130 | width, height | proven | code; equal to the picture size for 95 of 128 picture widgets on Maximus VII, 150 of 259 on Z890, the others are stretched or tiled |
| 131, 13A-13D | colour, ...Focus, ...Disabled, ...Hover, ...FocusHover | proven | state slots |
| 132, 150-153 | background, ...Focus, ...Hover, ...FocusHover, ...Disabled | proven | state slots; 150 over 181818 gives the colour in the screenshot |
| 135 | font | proven | GUID of a module with a TrueType file |
| 136 | fontSize | inferred | scaled like a height; values 10-50 |
| 138, 148 | align, alignVertical | inferred | 1 = centre, 2 = right or bottom; screenshots |
| 142, 143 | contentX, contentY | inferred | code moves an inner control with them |
| 14A | autoHeight | inferred | set on text without a height |
| 156, 157 | paddingLeft, paddingTop | inferred | screenshots; the axis is proven by the Z890 code |
| 158, 159 | gapX, gapY | inferred | same |
| 15B | childGap | inferred | set on row and column containers |
| 15D | autoWidth | inferred | button width follows the text (screenshot) |
| 15E | iconRoom | inferred | screenshot |
| 15F | maxWidth | inferred | screenshot; scaled by width |
| 160 | iconSide | inferred | 1 = left, 2 = right (screenshot) |
| 16F, 170, 172, 173 | picturePack, ...Focus, ...Hover, ...FocusHover | proven | state slots; always the pack GUID |
| 174, 175, 177, 178 | picture, ...Focus, ...Hover, ...FocusHover | proven | state slots; numbers of the pack |
| 139, 144, 146, 147 | pictureFile, ...Focus, ...Hover, ...FocusHover | proven | state slots; the picture is a file of its own. Used before `picture` when both are set |
| 179-17B, 17D | iconPack, ...Focus, ...Hover, ...Disabled | proven | GUIDs next to 17E-182 |
| 17E-182 | icon, ...Focus, ...Hover, ...FocusHover, ...Disabled | proven | state slots |
| 192 | minHeight | inferred | screenshot; Z890 code scales it by height |
| 197 | barAlign | inferred | 3 = bar on the right (screenshot) |
| 21B-224, 225-22E | switchPack1-10, switchPicture1-10 | inferred | On/Off switch, always pictures 100-109. Odd and even numbers are the two positions; 3 and 4 are the grey, disabled ones |
| 3E8-3EC | fieldBorder, ...Focus, ...Disabled, ...Hover, ...FocusHover | inferred | edit field and drop-down; screenshot. Slot order as for colour |
| 3ED-3F1 | fieldFill, same order | inferred | same; 1 = no fill |
| 3F8-3FD | entryColour, entryBackground, then both ...Focus, both ...Hover | inferred | list entries; screenshot |
| 145, 176 | none | proven | present, but skipped by the code |
| 14D, 14E, 14F, 154, 155, 15A, 15C, 161-169, 16A-16E, 183-191, 193-199, 1F5-21A, 22F-25D, 3F2-3F7, 3FE-400 | none | open | storage type known, meaning not. The raw value is always in `layouts` |

A widget without a property uses the default of its class, which is only in code.

### Widget classes

Inferred from use: 3E9 text, 3EA button, 3EC list, 3ED picture, 3EE number or edit field, 3F0 drop-down, 3F7 clock, 7D1 panel, 7D3 row, 7D4 column, 7DA dialog window, 7DB tab area. Containers are 7D1-7DB.

## Texts: from `stringId` to the text

1. Take the module id of the page: the part of `LayoutPage.id` before `@`.
2. In `FirmwareModel.stringTables`, take the tables with that `moduleId`. **Use the largest one, not the first.** Maximus XI (Gene and Apex) and B550 have a small extra table with 4 texts in front of the real one.
3. Look up `languages[language][stringId]`. If it is missing, use `en-US`: the other languages hold only about 20 to 80 % of the texts.

| Image | String numbers in the layout | Found |
|---|---|---|
| Maximus VII Impact 3503 | 272 | 268 |
| Maximus XI Gene 1602 | 350 | 346 |
| Z890 Apex 3402 | 530 | 522 |
| B850-I Neo 1804 | 563 | 559 |
| B550-Plus 3645 | 448 | 448 |

- **Proven by content:** the numbers resolve on all 13 images tried. On Gene 1602 and Maximus VII the texts were read page by page and fit their widgets ("Enter Password" in the password window, "Ok" and "Cancel" on its buttons). The function that fetches the text was not traced in the code.
- The missing ones are two widgets on the pages with root AB000: AB007 and AB008, on Z890 AB008 and AB009, on B850-I AB00B and AB00D. The table has no text for them: show nothing.
- Images with one setup per CPU family (B550) hold AMITSE twice. Each page belongs to the table of its own copy, `#0` or `#1`.
- Some texts are print formats, such as `Version %x.%02x.%04x`. The numbers come from the running firmware.
- Older images name the languages `chs` instead of `zh-chs`.

The second number of a node (+0C) is **not a string set**. It is the type of the control's value. The function at 0x6EC30 turns a text into a value by the same numbers: 69, 6A and 72 copy UTF-16 text, 65-68 and 6E-71 are numbers, 6B, 6C, 6D and 74 have converters of their own. That node field and this number are the same list is inferred. The meaning of CA is open.

## Fonts

The `font` property is the GUID of the module that holds the file: `FontRef.origin.moduleGuid`.

| GUID | Font |
|---|---|
| 10131007-9EDD-469F-A07A-6D875C1FF85F | main font: Droid Sans. **Segoe UI on B850-I Neo** |
| F1D5B606-ABF8-4DD1-93F3-165EFB07C8A1 | Droid Sans Mono, for tables |
| 5C617E2E-... | Droid Sans Fallback (Asian scripts); no style names it |
| 7EA24745-... | KairosSans Condensed Medium, B850-I Neo only |
| C4D1172F-... | **not found:** 10 font records on B850-I Neo name it, but no extracted font has this GUID |

## Pages

`P` stands for `B1DA0ADF-4F77-4070-A88E-BFFE1C60529A#0`. The numbers are file offsets, so they differ between BIOS versions. To find a page in any image, use the role or the root (widget / style), and the title text where two pages share a root.

| Page | Root | Maximus XI Gene 1602 | Maximus VII Impact 3503 |
|---|---|---|---|
| **Advanced Mode** | 7000 / 7800, role `advanced` | `P@1311B0` | `P@11B250` |
| **EZ Mode** | B000 / B800, role `ez` | `P@1383C0` | `P@115670` |
| OK / Cancel message | 3E / 1000 | `P@147E30` | `P@1053F0` |
| Save and reset | A000 / A00A, 10 nodes | `P@12A450` | `P@12C000` |
| Last modified | A000 / A009, 9 nodes | `P@129A80` | `P@132B50` |
| Boot menu (F8) | A000 / A009, 8 nodes | `P@1266A0` | `P@12F680` |
| Enter / create password | 18 / 2000 | `P@1487D0` | `P@129D40` |
| Date and time | A000 / A01B | `P@1635B0` ~ | `P@12FFA0` |
| Edit box | 9000 / A000 | `P@14AD80` | `P@124BF0` |
| Select a file system | 11 / 4001 | `P@14A050` | `P@123EC0` |
| Select the USB flash drive | A000 / A00A, 8 nodes | `P@1542F0` | `P@1140A0` |
| Q-Fan Control | A000 / A800 | `P@12B0E0` | `P@111680` |
| My Favorite, tree map | 9000 / 9800 | `P@150880` ~ | `P@1218C0` ~ |
| SSD Secure Erase | 8000 / 8800, 18 nodes | `P@152EE0` | `P@102300` |
| EZ Flash | AB000 / AB800, title "ASUS EZ Flash" | `P@144F20` | `P@103740` |
| O.C. / User Profile | AB000 / AB800, 23 nodes | `P@125080` | `P@125840` |
| EZ Tuning Wizard | D000 / D800 | `P@157720` ~ | `P@105D90` ~ |
| Boot order | 32 / 10000 | `P@165DA0` | `P@12AEB0` ~ |
| BBS menu | 39 / 10 | `P@1669A0` | `P@12BAB0` ~ |
| Search | 1 / D | `P@14C590` ~ | none |
| AI Overclocking Guide | 1 / 2D | `P@15FC80` ~ | none |
| Quick Note | 80 / 5000 | none | `P@114C40` |

~ = the style sheet is the closest fitting one, not proven by code.

Style lists for controls made at run time (role `templates`), Gene 1602, matched to screenshots by pack-asus: `P@134590` tab buttons, `P@1318F0` hardware monitor (styles 7828-782F), `P@134AB0` menu rows (42 styles, 10001-10023), `P@138050` breadcrumb line.

## Shared engine or ASUS only

- **Shared with MSI, probably AMI's own engine:** node and style records, property numbers from 12D on, class numbers. `assets-gigabyte` found the same records in MSI X870 and Z890. The decoder is therefore in `src/common/widget-tables` without ASUS parts. Class test, resolution and page names are options.
- **ASUS only so far:** the `.RES` packs, the pack GUID, page roles by root style.

## Dumps

`node packages/interface-assets/tools/contact-sheet-asus.ts asus-m11-gene-1602` writes pictures, `index.html`, `layout.json` and `layout.txt` to `extracted-local/asus/<image>/`.
Present: Gene 1602, Maximus VII Impact 3503, Z890 Apex 3402, B850-I Neo 1804, B550-Plus 3645.
