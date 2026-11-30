# Waterfall bible: downstream ledge falls

These are the reference frames for the falls below the gorge reach. The waterfall has to read as **the same river**
going over a basalt ledge. It is not a separate prop. Board: `waterfall_board_v1.jpg` (2×2).

| Frame | What it fixes |
|---|---|
| `W1_brink_from_upstream.jpg` | The river shoals over the sill and speeds up. The tongue stays glassy where it is deep, and the water goes white only where it is thin over the lip rock. The far side of the basin is seen *below* the lip line. |
| `W2_fall_face_from_pool.jpg` | One deep tongue and two thin ribbons. The sheet aerates within ~0.4 s of the brink. There is dark columnar basalt behind it, a white boil where it hits, and mist drifting downstream. |
| `W3_lip_macro.jpg` | Lip detail: wet near-black rock, liverwort and moss on the dry shoulders, and a glassy curve at the brink. |
| `W4_descent_path_and_lower_river.jpg` | The gully path down the right bank to a cobble bar on the pool shore. The pool drains into the lower river, which carries foam rafts. Tree ferns stand on the lower banks. |

## Look rules (all inside ART_DIRECTION's palette)
- **Water**
  - The same tannin tea-amber in the shallows and bottle-green in the deep, on both levels.
  - Foam is grey-white (0.42–0.50), never pure white.
  - Mist and spray are normal-blended and premultiplied, never additive or glowing.
- **Sheet**
  - Glassy amber film over the brink.
  - Aeration grows with flight time. Lobes are carried down at the fall speed, and the ribbon edges fray as they fall.
  - The bottom ends under the pool surface.
- **Rock**
  - Columnar basalt: 0.12 m column relief, strata ledges, and joints.
  - An undercut behind the tongue.
  - Wet (near-black) in the spray zone, with moss on the ledges.
  - The corridor walls carry the same strata on stepped ledges, so there are no smooth soil slopes steeper than 45°.
- **Pool**
  - A boil on the impact line, about 1.6 m out from the face, broken into churning cells.
  - Dark churn behind the curtain.
  - Foam rafts carried out along the current, which then settles onto the lower channel.
- **Banks**
  - Horsetails on the shore and the cobble bar.
  - Bank ferns on the lower banks, ferns crowding the rim, and tree ferns below the falls.
  - Talus blocks lodged on the steep walls.

## Geometry (falls_field.ts, mirrored in GLSL)
- **Frame:** lip at (−2.64, 29). `a` = metres downstream of the lip; `c` = across, positive toward the left/east bank.
- **Drop:** FALLS_H = 5.5 m. Upper river level 0, lower river and pool at −5.5.
- **Plunge pool:** horseshoe pool 10.5 × 6.8 m (corner radius 3), bed at −9.0 at the centre (3.5 m deep).
- **Lower river:** follows the original channel centre line (corridor half-width 8.6) and runs on past the map square. The terrain, water and forest have been extended to z ≈ 73 and x ≈ −74, so you never look at a map edge.
- **Lip profile (lipRockY):**
  - chute at c ≈ 0.35, 0.44 m deep;
  - ribbons at c = −3.75 and +3.85;
  - emergent rock (+0.26) elsewhere.
- **Brink:** at d = 1.3 m from the pool wall.
  - The river plane hands over to the sheet at d = 1.9, and the sheet fades in over the plane from d = 2.5.
  - Launch speed is 0.9 + 3√h, with a drawdown of 0.28·h.
- **Gully path:** at c = −10.2, a = −3 … 12.5, half-width 1.35. Maximum slope is ≈ 0.6–0.76; the walker's limit is 0.85.

## Must stay true (tools/verify.mjs `falls/*`)
- The sheet leaves at the river surface (±6 cm) and ends under the pool surface.
- The pool is exactly FALLS_H below the river and more than 1.5 m deep.
- On foot you can walk down the gully (a drop of more than 3.5 m, staying dry), walk back up, and wade into the pool.
- Walk map: no cut-off island larger than 4 m², and 0 console errors.
