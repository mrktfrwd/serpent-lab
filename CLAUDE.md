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

## Fauna Rule: every animal starts from an image bible (pass 3, 30 Nov 2026)
No animal (creature, prey, ambient life) is modelled, rigged or placed until its bible exists and has been inspected.
1. **Bible first:** reference sheets made with GenerateImage, saved under `docs/art/frames/fauna/<animal>/`:
   `side.jpg`, `front.jpg`, `top.jpg`, `skin_closeup.jpg` (skin / scale / fur / shell texture), `scale_vs_human.jpg`,
   plus `BIBLE.md` (species, sources, proportions in metres, palette, behaviour, prompts used). Keep them inside
   `board_v0.jpg` / `ART_DIRECTION.md` (palette, light, Paleocene plausibility).
2. **Inspect** every sheet before modelling (anatomy, proportions, plausibility); regenerate what is wrong.
3. **Build only from those sheets** (measure proportions off side/top, colours off the close-up).
4. **Compare before committing:** render the animal from the same side / front / top / close-up angles and put each
   render next to its bible sheet with `node tools/bible_compare.mjs docs/art/frames/fauna/<animal>/compare_<date>.jpg <bible> <render> ...`. If it reads as a toy next
   to the bible, it does not ship. Fewer, convincing animals beat many toy-like ones.
