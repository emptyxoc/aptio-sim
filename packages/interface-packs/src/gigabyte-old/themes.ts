/**
 * Between the 700 and 800 series Gigabyte moved the pictures of "UC BIOS" from one sheet file into theme drivers
 * (B850 AORUS ELITE WIFI7: ThemeAorus2023, ThemeAorusBR, ThemeColorblind). The drivers count them 1, 2, 3 ..., in the order the
 * sheet has them, and leave a few out. This is the sheet's list on the Z790 AORUS ELITE, "number:width x height" in that order.
 */
export const SHEET_ORDER = `900:173x41 a00:400x54 b00:400x69 c00:400x54 1400:400x54 1500:400x69 1600:400x54 6500:1920x116 6600:1920x82 801:111x1 901:22x9 a01:567x2 b01:2x567 1401:18x18 1501:26x25 1601:26x25 1f01:14x14 2001:14x14 2101:14x14 2801:16x33 2901:16x33 2a01:16x33 2b01:16x33 3201:22x22 3301:22x22 3401:22x22 3c01:16x16 3d01:16x16 3e01:16x16 4601:18x18 4701:18x18 5001:17x17 5101:28x25 5201:26x26 5301:26x26 102:51x51 202:115x32 302:115x32 402:115x33 502:115x33 b02:128x23 c02:128x23 d02:128x23 f02:11x12 1002:11x12 1102:18x18 1202:18x18 1902:34x34 1a02:34x34 1b02:20x4 1c02:20x4 1d02:20x4 1e02:280x46 1f02:280x46 2902:25x25 2a02:25x25 2b02:25x25 2c02:40x40 2d02:40x40 2e02:40x40 3202:24x24 3c02:29x34 3d02:29x34 4802:100x33 5002:400x60 5102:400x60 5a02:66x32 5b02:66x32 103:53x61 203:53x61 303:53x61 503:443x48 b03:20x15 c03:20x15 1503:6x31 1603:6x31 1703:6x31 1f03:24x20 2103:24x20 2803:48x31 3203:510x344 3303:235x16 3403:235x16 3503:108x106 3603:2x165 104:35x45 204:43x43 304:35x45 404:43x43 504:43x43 604:43x43 804:43x43 904:43x43 a05:25x25 b05:25x25 c05:25x25 d05:25x25 1405:11x11 1505:11x11 1605:11x11 1705:11x11 1805:8x8 1905:8x8 1a05:8x8 1b05:27x4 1c05:13x4 2905:24x24 2a05:24x24 2b05:24x24 2c05:24x24 2d05:24x24 2e05:24x24 2f05:24x24 3005:24x24 3105:24x24 3905:24x48 3a05:24x48 3b05:24x48 3c05:193x31 3d05:18x18 3e05:18x18 3f05:16x16 4005:16x16 4105:10x10 106:438x260 606:436x60 b06:40x40 1506:3x23 1606:3x23 1706:3x23 1e06:36x41 1f06:125x98 2006:125x98 2106:125x98 2506:3x3 2606:3x3 2806:172x16 2906:172x16 3206:26x26 3306:26x26 3406:26x26 3506:26x26 3606:26x26 3706:26x26 3806:26x26 3906:26x26 3a06:26x26 3b06:26x26 3c06:26x26 3d06:26x26 3e06:26x26 9606:26x26 9706:26x26 9806:26x26 9906:26x26 9a06:26x26 9b06:26x26 9c06:26x26 9d06:26x26 9e06:26x26 9f06:26x26 a006:26x26 a106:26x26 a206:26x26 207:35x10 a07:61x56 b07:61x56 1407:61x53 1507:61x53 1e07:61x50 1f07:61x50 2807:65x57 2907:65x57 3207:61x53 3307:61x53 3c07:61x49 3d07:61x49 4607:61x48 4707:61x48 508:20x20 a08:40x38 b08:25x40 c08:26x26 1e08:26x26 1f08:31x31 3208:29x29 3308:26x26 4608:27x26 209:20x21 309:20x21 409:20x21 a09:182x134 c09:27x27 d09:27x27 1409:15x15 1509:15x15 2209:27x27 2309:27x27 2409:27x27 2809:11x11 2909:11x11 2a09:11x11 2b09:11x11 2c09:11x11 2d09:11x11 3209:58x58 3309:58x58 3409:58x58 3509:58x58 3609:58x58 3709:58x58 3809:58x58 10a:173x173 30a:380x161 70a:323x70 b0a:215x176 c0a:215x175 140a:26x26 150a:26x26 160a:26x26 170a:26x26 180a:26x26 190a:26x26 1f0a:200x200 200a:200x200 a0b:23x21 b0b:23x21 c0b:23x21 d0b:23x21 e0b:23x23 f0b:23x23 100b:23x23 110b:23x23 120b:23x23 130b:23x23 140b:10x45 150b:10x45 160b:10x45 170b:10x45 180b:10x45 190b:10x45`;

/** The resource number a theme driver gives the picture with this sheet number: 0x1e02 is 0x41e, 0x6500 is 0x65. */
export const themeNumber = (sheet: number): number => (sheet >> 8) | ((sheet & 255) === 0 ? 0 : ((sheet & 255) + 2) << 8);
export const sheetNumber = (theme: number): number => ((theme & 255) << 8) | (theme >> 8 === 0 ? 0 : (theme >> 8) - 2);

/** Sheet number for each picture of a theme driver: the longest common sequence of the two lists of sizes. */
export function numbersOfTheme(pictures: readonly { index: number; width: number; height: number }[]): Map<number, number> {
  const sheet = SHEET_ORDER.split(' ').map((x) => { const [n, size] = x.split(':'); return { number: Number.parseInt(n!, 16), size: size! }; });
  const own = [...pictures].sort((a, b) => a.index - b.index).slice(0, 600).map((p) => ({ index: p.index, size: `${p.width}x${p.height}` }));
  const [h, w] = [sheet.length, own.length];
  const best = Array.from({ length: h + 1 }, () => new Uint16Array(w + 1));
  for (let i = h - 1; i >= 0; i--) for (let j = w - 1; j >= 0; j--) {
    best[i]![j] = sheet[i]!.size === own[j]!.size ? best[i + 1]![j + 1]! + 1 : Math.max(best[i + 1]![j]!, best[i]![j + 1]!);
  }
  const out = new Map<number, number>();
  // Another design shares only a few sizes by chance.
  if (best[0]![0]! < h * 0.7) return out;
  for (let i = 0, j = 0; i < h && j < w;) {
    if (sheet[i]!.size === own[j]!.size) out.set(own[j++]!.index, sheet[i++]!.number);
    else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++;
    else j++;
  }
  return out;
}
