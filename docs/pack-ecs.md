# ECS

Pack `ecs` in `packages/interface-packs/src/ecs`, 1024x768. Board opened: Z77H2-A2X, BIOS 1.1.01 (`user-1301101`).

- Family: a single background picture `EFCB2FDB` plus tab picture `1EC5681C`. Every picture is a file with its own GUID. AMITSE lists them in
  order: general parts at 5D470h, then a second set for the simple screen at 5E258h.
- From the file: background, header, seven tabs (grey at rest, yellow when open), value fields (grey, blue when selected), link arrow, scroll
  bar, buttons, texts, keys and font.
- Arrangement: photos of a Z77H2-A2X (pcstats.com, article 2663) and a Z77H2-AX (techpowerup.com), both with an earlier skin at 800x600,
  widened to 1024x768. Text colours and the green bar are those of that earlier skin, so they are a guess for this version
  (`ecs-look-from-photos-of-an-earlier-version`).
- Not drawn: the simple screen (picture `2BFC0E15` with time, gauge, voltages, fans, boot icons). Its positions are not known.
