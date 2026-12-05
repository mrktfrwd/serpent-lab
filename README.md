# SERPENT LAB — Paleocene *Titanoboa* Biomechanics & Photorealism Studio

A standalone real-time WebGL2 creature biomechanics & wildlife cinematography studio featuring a physically simulated 13-meter Paleocene (*~60 Mya*) *Titanoboa* constrictor, an articulated dyrosaurid river crocodile, and a furred *Phenacodus*-like mammal inside a cloud-forest river gorge.

Built with **TypeScript + Three.js (`0.181`) + WebGL2 + Vite 7 + Blender 4.2** — targeting `< 16 ms/frame` at 1080p on Apple M4 Metal with zero game loop attached.

![Serpent Lab current diagnostic sheet](artifacts/lab/m6_phen_review.jpg)

---

## Core Biomechanics & Rendering Systems

### 1. 60-Joint Constrictor Physics ([src/sim/serpent.ts](src/sim/serpent.ts))
- **Exact Inextensible XPBD/Verlet Spine**: 60 non-uniform spine joints swept into 178 smooth Catmull-Rom rings (`~19k` visible tris) with anatomical dorsal vertebral crest, muscular flanks, costal lung breathing, and contact-flattened ventral belly scutes (`maxSegRatio <= 1.04`). The neck shares the sculpted skull's 56-segment rim and blends into the bending body.
- **Anisotropic Directional Friction ($\mu_\parallel = 0.08$, $\mu_\perp = 0.92$)**: Traveling sinusoidal lateral undulation pushes against real `MeshBVH` terrain, boulders, logs, and river current to generate genuine physical forward propulsion (plus persistent glossy mud slither tracks in [src/sim/mud_trail.ts](src/sim/mud_trail.ts)).
- **Follow-the-Leader Concertina Tree Climbing & Bough Wrapping**: Continuous 3D spline pathing lets the *Titanoboa* spiral up the fluted cypress trunk, bridge onto the overhanging river bough, lock a prehensile tail counterbalance anchor, and launch kinetic ambush strike lunges.
- **Geodesic-Guarded 3D Capsule Self-Collision & Reactive Constriction**: 8-pass interleaved XPBD solver combining exact 3D segment-vs-segment capsule self-collision, analytic cypress trunk/bough core push-out, `MeshBVH` boulder/log/terrain collision, and reactive peristaltic squeezing against the struggling dyrosaurid crocodile (`maxSelfPen < 0.04 m`, `maxBarkPen < 0.04 m`, `maxPreyPen < 0.04 m`).

### 2. Blender-Sculpted Hero Assets (`tools/blender/`)
- **Titanoboa Skull (`public/models/titanoboa_head.glb`)**: Sculpted triangular boa cranium with anatomical dorsal cranial shields, hooded supraorbital brows, scaly eyelid rims, recessed nostrils, 6 upper labial heat pits per flank, golden-amber vertical-slit eyes, independent hinged `LowerJaw` + recurved ivory teeth tucked inside the closed lip margin, flicking bifurcated `ForkedTongue`, and glTF Shape Keys (`BrowTense`, `SnoutFlare`, `ThroatSwell`, `JawSpread`, `TongueCurl`).
- **Juvenile Dyrosaurid Crocodile (`public/models/dyrosaurid.glb`)**: Articulated 2.75 m Paleocene river crocodile (`CrocTorso` w/ 4 armored osteoderm rows & `RibCompress`, narrow snout + hinged jaw + interlocking conical teeth, serrated swimming tail w/ `TailWhipL`/`TailWhipR`, 4 sprawling clawed limbs).
- **Paleocene River Gorge (`public/models/cypress.glb`, `fallen_log.glb`, `cypress_path.json`)**: Fluted buttressed bald-cypress with emergent root knees, overhanging climbable bough + exported parametric spine, splintered decaying copper log encrusted with 68 shelf-fungi fans, epiphytic bromeliads, *Cyathea* tree ferns, clumped *Equisetum* horsetails, fractured volcanic basalt boulders/cobbles, and backlit mist motes.

### 3. WebGL2 Filmic Pipeline & Shaders ([src/core/render.ts](src/core/render.ts), [src/sim/serpent_mat.ts](src/sim/serpent_mat.ts), [src/water/river.ts](src/water/river.ts))
- MSAA 4× HDR → half-res XeGTAO + sun contact shadows + 5×5 bilateral blur → dual-phase flow-advected river refraction (`tea-amber` shallow pebbles → `bottle-green` channel) + 256×256 GPU `WaterWake` → 4-level bloom + oblique amber sun-break shafts → CAS sharpening & AgX filmic tone-mapping.
- Analytical staggered smooth boid scale shader with rounded overlapping scales, broad cream-ochre transverse ventral belly scutes, outer-bend scale spread (`aBend`), live per-joint wetness history (`aWet`), micro raindrop beads, rainbow-boa Fresnel iridescence, dripping silver `WaterDrips`, and ballistic water/mud `SplashSystem`. The skull sleeve transitions into the same scale coordinates, pigment, wetness and roughness as the body.

---

## Live Scenarios & Studio Controls

| Scenario | Highlights |
|---|---|
| **Bough Coil (`B1`)** | 2.75 heavy coils hugging the mossy cypress bough, prehensile tail anchor, hanging S-neck ambush & kinetic strike (`F`) |
| **Ambush Hunt ★** | Continuous 4-stage live hunt: `Stalk` → `Strike` + splash burst → `Dynamic Coil Wrap` → `Reactive Squeeze` |
| **Tree Climb** | Autonomous concertina spiral climb from mossy riverbank up the vertical cypress trunk onto the overhanging bough |
| **River Swim (`D1`)** | Anguilliform swimming, live GPU V-wake ripples, tea-amber submerged tail refraction, boulder haul-out & chin drips |
| **Constriction (`E1`)** | 3.25 stacked muscular coils wrapping the armored dyrosaurid crocodile with reactive squeeze on struggle bursts (`S`) |
| **Root Slalom** | Anisotropic directional friction ground slithering with persistent wet mud trails & `Shift+Click` interactive scent lure |
| **Macro Skull (`C1`)** | Studio macro inspection of cranial shields, labial heat pits, amber slit eye, flicking tongue & `Kinetic Jaw Gape` |
| **Phenacodus Run** | Drink → alert → turn → gallop → return, with planted hooves, articulated limbs, ballistic suspension and shell fur |

### Walk Mode (street view, human scale)
Open **Menu → Gorge Explorer** or visit `/explorer.html` for standalone third-person exploration. The colosseum character starts on the riverbank with wildlife roaming. Move with WASD, drag to look, hold Shift to run, hold C to crouch, and press Space to jump. The explorer wades in the shallows, treads water at rest, and swims when moving in deeper water. Hold Shift for a faster stroke or Q to dive, then release Q to surface. On touchscreens, drag on the left to move and on the right to look, tap the right side to jump, and hold Dive to submerge.

Choose **Menu → Walk / Explore → Start walking**, press **V**, or open `http://localhost:5210/?walk` to enter the gorge at eye level. In **Walk / Explore**, choose a starting location or enable **Free roam** to see the animals move and react to each other.

- **Click** to capture the mouse (or just drag) · **`WASD` / arrows** move · **`Shift`** run · **`Space`** jump · **`C`** crouch (creature eye level) · **`Q`** duck / dive · **Scroll** lens 20–75° · **`M`** sound · **`F`** strike · **`Esc`** open menu · **`V`** back to the orbit camera
- **Gamepad**: left stick move, right stick look, L3 run, B crouch / dive, A jump, LB / RB lens, Start opens or closes the pause menu · **Touch**: left of the screen is a stick, drag the right to look, tap the right to jump
- A game trail is worn into the ground from the bank spawn through the E1 clearing, downstream past the cypress, across the shoal ford and up the right bank. Plants part around you, the shallows ring and splash, and under the surface you see the submerged coils through tannin murk and Snell's window
- Sound is procedural (WebAudio): the river near you, canopy wind, insects, drips, footsteps by surface, muffled under water; it starts on your first click
- The body collides with the cypress, logs, boulders, trunks and the live creatures. Jump onto or over deadfall, wade the shallows, and swim across the deep channel to the far bank. Footfalls disturb the water and leave fading prints on mud; the lens autofocuses on what you look at.
- **Settings** adjusts look sensitivity, head bob, lens and inverted look. These settings persist between visits. The walking field of view applies when you enter the gorge, and the scroll wheel zooms during a walk.

![Walk mode](artifacts/lab/walk_v1.jpg)

### Controls

Open the pause menu with **Esc**, **P**, or the **Menu** button. The **backquote** key opens **Lab tools** for shading, optics, playback, telemetry, and capture.

- **Orbit / Pan / Zoom**: Left-Drag / Right-Drag / Scroll (zoom smoothly from macro `0.65 m` out to `240 m` to inspect the full self-contained floating Paleocene mini-world island, or choose **W1 Mini World** in **Menu → Scenarios → Bible views**)
- **`Shift + Left-Click`**: Place interactive scent lure anywhere on mud, rock, log, or river
- **`Space`**: Play / Pause · **`[` / `]`**: Rewind `-1f` / Advance `+1f` · **`0.25× / 0.5× / 1×`**: Slow-motion inspection
- **`F`**: Ambush Strike / Hiss · **`S`**: Trigger Crocodile Struggle Burst
- **`G`**: 3D Biomechanics Gizmos (climb spines, contact normals, anisotropic grip vectors) · **`W`**: River toggle · **`L`**: Forest / Studio light · **`H`**: Hide HUD

---

## Running & Verification

Open the local server at `http://localhost:5210/` for the animation lab or `http://localhost:5210/explorer.html` for Gorge Explorer. Both modes require WebGL2. Gorge mist starts at zero and can be adjusted in Optics.

```bash
# Install the locked dependencies using Node 24.22 or newer in the 24.x line (supported by the Cloudflare CLI)
npm ci

# Development server (port 5210)
npm run dev

# Production build & typecheck
npm run typecheck && npm run build

# Package and validate the Cloudflare Workers static assets locally
npm run cf:dry-run

# The tools drive a preview on :4210 — start it first, stop it after
npx vite preview --port 4210 --strictPort &

# Automated Metal GPU physics invariant & performance suite (incl. walk-mode collision / eye height / frame time)
npm run verify

# Render 12-panel diagnostic contact sheet & 60 fps highlight reel
node tools/lab_sheet.mjs m5_hyper
node tools/capture_reel.mjs artifacts/serpent_showcase.mp4

# Crocodile feet: walk / constriction close-ups in PBR and clay
node tools/probe_croc_feet.mjs

# Phenacodus trunk / limb junctions (drink, alert, gallop) in PBR and clay
node tools/probe_phen_body.mjs artifacts/lab/phen_body_v1.jpg

# Current head / scale review in PBR and clay
node tools/probe_phen_head.mjs artifacts/lab/phen_head_v2.jpg
node tools/probe_snake_join.mjs artifacts/lab/snake_join_v2.jpg

# Walk mode: scripted street-view frames + numbers, and the real key / mouse path
node tools/probe_walk.mjs artifacts/probe/walk
node tools/probe_walk_input.mjs

pkill -f "vite preview --port 4210"
```

30 Nov verification after the Phenacodus head pass: typecheck and production build pass; the final Metal suite passes all checks in 81 s with zero console / WebGL errors and 1.92–6.95 ms across six 1080p views. The head now has recessed nostrils, a lip groove, embedded eyes / lid margins, a closed muzzle tip and a rounded cheek-to-throat transition. New checks confirm the closed tip and sample 1.36 million cheek / throat triangles through the full run without an inward fold. The snake collar regression still follows 57 boundary vertices through 174 poses with matching positions and normals. The live input probe also checks walking, mouse-look, zoom, returning to orbit and saved settings. [Current visual review](artifacts/lab/m6_phen_review.jpg), [Phenacodus head](artifacts/lab/phen_head_v2.jpg), [additional head angles](artifacts/lab/phen_head_angles_v2.jpg), and [Titanoboa close-ups](artifacts/lab/snake_join_v2.jpg) accompany [M6 in TASKS.md](TASKS.md).

Visual bible reference board: [docs/art/frames/board_v0.jpg](docs/art/frames/board_v0.jpg) · Art direction: [docs/art/ART_DIRECTION.md](docs/art/ART_DIRECTION.md)
