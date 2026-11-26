# SERPENT LAB — Project Rules & Architecture

Standalone creature biomechanics & photorealism Animation Lab built on TypeScript + Three.js (`0.181`) + WebGL2 + Vite 7 (dev `:5210`, preview `:4210`), targeting 60 fps (< 16 ms at 1080p) on Apple M4 Metal GPU.

Before editing or planning, always read:
1. `docs/art/ART_DIRECTION.md` and `docs/art/frames/board_v0.jpg` (visual target)
2. `TASKS.md` (milestone status and open checks)

## Core Engineering Rules
- **Verify every change:** `npm run typecheck && npm run build`, then headless Metal GPU contact sheets (`node tools/lab_sheet.mjs ...`) and automated physics invariant checks (`node tools/verify.mjs`) against `vite preview --port 4210` (always kill preview after; never touch SLACKWATER `:5200`/`:4200` or CALYX `:4190`).
- **Visually inspect every rendered frame** before declaring work done.
- **Physical invariants (never regress):**
  - Every spine segment stays finite and inextensible (`max(|j[k] - j[k-1]| / SEG_LEN[k-1]) <= 1.04`).
  - Zero arm/body-on-bark, body-on-prey, or coil-on-coil capsule clipping (`maxPen < 0.04 m`).
  - Zero console / WebGL errors (`0` errors in headless Chrome Metal).
- **Asset discipline:** Back up replaced files to `_backups/<date>-<what>/`; reuse SLACKWATER's proven WebGL2 renderer (`AgX` + XeGTAO + contact shadows), triplanar CC0 scans, `WaterWake`, and Lab v2 UI architecture while keeping `serpent-lab` cleanly self-contained.
