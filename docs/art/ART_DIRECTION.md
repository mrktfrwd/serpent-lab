# SERPENT LAB — Art Direction & Visual Bible (v0, 26 Nov 2026)

Every mesh, shader, physics constraint, water pass, and camera angle in **Serpent Lab** is built and judged directly against `docs/art/frames/board_v0.jpg` (`A1`–`F1`). This is a standalone creature biomechanics and realism studio — no game loop required — proving that a procedural real-time reptile in WebGL2 can carry live-action wildlife documentary weight.

## The Pitch in One Line
An interactive Paleocene (~60 Mya) cloud-forest river gorge hosting a physically simulated 11-meter *Titanoboa*: anisotropic-friction slithering, concertina tree-climbing, follow-the-leader branch coiling, river swimming with live wake & refraction, and self-colliding muscular constriction — built to match 35mm natural-light wildlife cinematography at 60 fps on M4 Metal.

## World Bible (Consistency Block)
> Paleocene (~60 Mya) primordial cloud-forest river gorge: an enormous ancient gnarled buttressed bald-cypress (*Metasequoia* / swamp cypress) standing on a wet peat-and-basalt riverbank, its moss-draped overhanging bough spanning a dark tea-amber and bottle-green flowing river. Submerged dark basalt cobbles and sunken roots refracted in shallow clear amber current, glossy near-black wet-line rock band, decaying copper-brown fallen logs crusted with shelf fungi, stands of segmented *Equisetum* horsetails and giant tree ferns. Cool overcast blue-grey mist pierced by one oblique muted warm amber sun-break shaft. An 11-meter giant Paleocene constrictor (*Titanoboa*) with overlapping keeled diamond dorsal scales in dark olive-charcoal, tarnished bronze, and obsidian blotches with subtle wet iridescence, wide cream-ochre ventral belly scutes, sculpted triangular boa skull with labial heat pits, hooded amber slit eye, and dark forked tongue. 35mm documentary wildlife film still, grounded natural light, deep ambient occlusion, zero neon or cartoon greens.

## Palette & Light Rig (Measured Against A1–F1)
- **Light:** Overcast cool mist sky (`~0.52` cool silver-grey fill) paired with **one oblique muted warm sun-break shaft** (`~2.4` warm-amber key piercing the canopy mist) so wet bark, river ripples, and dorsal scales separate cleanly from deep shadow without ever looking studio-flat or sunny-tropical.
- **Materials & Albedo Separation:**
  - **Wet basalt cobbles (`A1`, `F1`):** Near-black below the glossy wet line (`roughness 0.14–0.22`), cool weathered dark slate above (`roughness 0.58–0.72`).
  - **Cypress bark & fallen logs (`A1`, `B1`, `F1`):** Deep furrowed dark umber/charcoal on living wet trunks, warm weathered **copper-brown heartwood** on decaying fallen logs with pale ochre shelf fungi (critical warm accent against olive moss).
  - **Moss & Paleocene flora (`A1`, `F1`):** Muted deep olive-moss (`#2c3a1f`–`#46582a`), dark viridian *Equisetum* horsetails and tree-fern fronds — never oversaturated lime.
  - **River water (`A1`, `D1`, `F1`):** Tannin-rich **tea-amber** in shallow refraction over submerged pebbles (< 0.8 m depth), transitioning smoothly to **dark bottle-green / slate** in the deep channel, carrying crisp silver-grey sky Fresnel reflections and white foam only around emergent roots and wakes.
  - **Titanoboa skin (`B1`, `C1`, `D1`, `E1`):** Overlapping keeled diamond dorsal scales in mottled dark olive-charcoal, muted bronze saddles, and obsidian blotches; subtle oil-slick wet iridescence at grazing Fresnel angles; broad pale cream-ochre transverse ventral belly scutes that visibly grip bark and mud; darker, glossier wet-coat rising seamlessly whenever segments submerge and emerge from the river.

## The Hero Creature: *Titanoboa* (11 m)
- **Proportions:** 11.0 m total length, ~56–64 articulated spine joints (non-uniform spacing: dense in the anterior striking neck and prehensile tail, broad muscular radius ~0.34 m at mid-trunk tapering cleanly to a heavy sculpted triangular skull at `u = 0` and prehensile whip tail at `u = 1`).
- **Blender-Sculpted Skull (`public/models/titanoboa_head.glb`):**
  - Articulated upper skull + independent hinged lower mandible (kinetic jaw gape with recurved teeth), flicking dark forked tongue, hooded supraorbital brow ridges over amber vertical-slit eyes, and sculpted upper labial heat pits (`C1`).
  - Live glTF Shape Keys / rigs: `JawGape`, `JawSpread`, `TongueFlick`, `BrowTense`, `ThroatSwell` (costal inhale / hiss).
- **4 Core Biomechanical Upgrades Over SLACKWATER's Undertow:**
  1. **Anisotropic Directional Friction Locomotion:** Low tangent friction ($\mu_\parallel \approx 0.08$) and high lateral friction ($\mu_\perp \approx 0.92$) against BVH ground, roots, and bark — traveling S-waves physically generate forward thrust against real terrain geometry (lateral undulation on ground, concertina climbing up vertical trunks, anguilliform propulsion in river current).
  2. **Follow-the-Leader Spine Pathing & Branch Wrapping:** Ring-buffered head trajectory spline lets the 11 m trunk smoothly trace up buttress roots and spiral tightly along overhanging branches while the distal tail actively probes and locks a **prehensile counterbalance anchor** before strikes (`B1`).
  3. **Multi-Loop Stacked Self-Colliding Constriction:** Exact 3D segment-vs-segment capsule collision (upgraded from SLACKWATER with higher iteration count for 4+ stacked loops) + radial prey/branch compression + living peristaltic squeeze & costal breathing wave down the anterior third (`E1`).
  4. **Keeled Diamond Scale & Belly-Scute Shader:** Procedural + normal-mapped overlapping diamond scales on dorsal/flank rows transitioning cleanly into broad transverse ventral scutes (`v ≈ 0.5`), curvature-driven outer-bend scale spreading (`aBend`), grazing oil-slick iridescence, and per-joint wetness history (`aWet`) that drips and dries slowly after emerging from the river (`C1`, `D1`).

## Shot List & Round 1 Visual Bible Audit (`frames/board_v0.jpg`)

| Frame | Role | Keep (Target Bar in 3D) | Fix / Watch in 3D |
|---|---|---|---|
| **A1** | Establishing river bend & hero cypress | **Cover composition**: massive buttressed cypress + root knees on left bank, thick moss-draped overhanging bough spanning the river, tea-amber shallow refraction over dark cobbles, *Equisetum* & tree ferns, cool mist + oblique warm sun shaft | Keep the far channel cleanly navigable for river swim cameras without dense clutter blocking sightlines |
| **B1** | Hero bough coil & river ambush | **Signature creature silhouette**: 3 heavy stacked coils hugging wet furrowed bark with zero air gap, tail anchored back on trunk, poised S-neck hanging over reflective river, olive/bronze/obsidian diamond scale read | Ensure underside ventral cream scutes visibly press flush onto bark curvature (zero clipping into moss/wood) |
| **C1** | Macro skull, eyes, scales & bark | **Material & anatomy bar**: sharp keeled overlapping scales with rain beads, cream-ochre transverse ventral scutes flush into damp moss, hooded amber vertical-slit eye, upper labial heat pits, dark forked tongue | Match exact labial pit spacing and subtle wet micro-glint (no glossy plastic clearcoat overload) |
| **D1** | River swim & bank emergence | **Water & wetness bar**: glistening front third hauling over glossy wet-lined mossy boulders & cypress roots, water drips off chin, sharp V-wake ripples, silver sky Fresnel, translucent tea-amber submerged body refraction | Keep posterior submerged body trailing organically in flowing S-curves rather than a closed foreground ring |
| **E1** | Juvenile dyrosaurid constriction | **Stacked coil & contact-shadow bar**: 4 tight muscular coils wrapping armored river croc in glossy dark mud with grounded GTAO contact shadows, scale tension on outer bends, head braced over prey shoulders | Break symmetry slightly in 3D (organic diagonal coil stacking + animated struggle/breathing compression) |
| **F1** | Understory & lighting key | **Environment shader key**: seamless transition from clear tea-amber shallows over dark pebbles → glossy black wet-line basalt → warm copper-brown fallen log with shelf fungi → olive moss, *Equisetum*, ferns, deep root AO | Use copper-brown decaying logs and amber shallows sparingly as the warm tonal counterpoints to cool mist |

## The Realism & Performance Bar
1. **Zero Clipping Under 4-Loop Stacking:** Stacked coils around the cypress bough (`B1`) and juvenile croc (`E1`) must maintain exact inextensible arc length and zero scale-on-scale or scale-on-bark interpenetration.
2. **Real Physical Propulsion:** On riverbanks and boulders, the snake pushes off real BVH geometry via anisotropic friction rather than sliding on an invisible rail.
3. **River Optics Matching SLACKWATER's Bar:** Flowing advected current normals, depth-based tea-amber → bottle-green absorption & underwater refraction, live `WaterWake` V-ripples + `WaterSheets` dripping off emerging coils, and sticky wet-line darkening on stones, roots, and scales.
4. **Grounded Contact Everywhere:** Half-res XeGTAO + bilateral blur + sun contact shadows + 2K triplanar scans (bark, wet basalt, mud, moss) so every belly scute, pebble, and root knee sits heavily in the earth.
5. **Performance:** < 16 ms/frame at 1080p on Apple M4 Metal (`AgX` filmic grade, MSAA 4×), verified headlessly with labeled 12-panel diagnostic contact sheets and automated physics invariants.

## Second Creature: *Phenacodus* (Paleocene condylarth, prey) — added 28 Nov 2026
First mammal in the Lab: fur, hooves, and a gallop driven by physics rather than keyframes. Frame prompts and
generation status: `docs/art/phenacodus/PROMPTS.md` (board `board_phenacodus_v0.jpg` pending, P1–P6).

- **Science (sources: Wikipedia "Phenacodus" summarising Cope / Osborn / Thewissen 1990; Naish, *Tetrapod
  Zoology*, "Phenacodontidae, I feel like I know you"):** ~1.5 m long, up to ~56 kg; long-bodied, long powerful
  tail, arched back with strong lumbar region, comparatively light forequarters; straight limbs, digitigrade,
  five complete toes per foot, weight on the middle three which carried small hooves; semi-cursorial.
  Coat colour is unknown — the pattern below is a design choice.
- **Artistic licence:** *Phenacodus* is North American / European; the Cerrejón fauna that lived with
  *Titanoboa* has few described mammals. The Lab uses a *Phenacodus*-like condylarth as the plausible prey.
- **Lab proportions:** 1.20 m head-body + 0.55 m tail, shoulder 0.52 m, hip 0.57 m, ~45 kg; head 0.24 m.
- **Look:** short coarse coat (shell-rendered fur, ~12 mm on the body, 4 mm on muzzle and legs) in warm
  umber-brown with a darker dorsal stripe, faint pale cream dapples / broken flank stripes (chevrotain-like
  forest camouflage that reads in the canopy gobo), cream throat and belly, dark lower legs, dark keratin hooves,
  pale eye-ring. Wet coat darkens and clumps after river contact. It is the warm accent against cool mist, but
  stays inside the bible palette (no orange, no saturated red).
- **Motion bar:** walk (lateral sequence) → trot (diagonal pairs) → rotary gallop with a gathered suspension
  phase, spine flexion-extension in the lumbar region, head-neck counter-pitch, tail as a balancing rudder. The
  body's vertical and pitch motion is integrated (spring legs in stance, ballistic in flight), feet never slide
  while planted.

## Lower Reach: point bar (frame `frames/G1.jpg`) — added 30 Nov 2026 (pass 2), fauna removed pass 3
The first explorable area past the falls basin: the lower river runs west out of the plunge pool and bends hard;
on the inside of the bend a gravel / sand point bar sits just proud of the water with a shallow slack backwater.
- **Look (G1, landscape only):** grey-ochre sand and gravel with dark rounded basalt cobbles (no moss mat), bedded
  basalt walls with moss ledges and tree ferns across the channel, the same cool mist + one warm sun-break shaft.
  G1 also shows turtles and a basking log: those were removed in pass 3 (procedural turtles / dragonflies read as
  toys; no animal goes in without its own fauna bible, see below).
- **Preset:** `J1_point_bar`.

## Fauna Bible Rule (pass 3) — see also CLAUDE.md
Every animal is built from an image bible first: GenerateImage reference sheets (side, front, top, close-up of the
skin / scale / fur / shell texture, scale against a human) in `docs/art/frames/fauna/<animal>/` with a `BIBLE.md`,
inspected before modelling, built only from those sheets, and compared side by side (render vs bible) before commit.
Status of the animals in the Lab (30 Nov 2026):
| Animal | Bible today | Gap to close under the rule |
|---|---|---|
| *Titanoboa* | `board_v0.jpg` B1–E1 (pose / material frames) | dedicated side / top / scale-vs-human sheets |
| juvenile dyrosaurid (E1 prey) | `board_v0.jpg` E1 only | full fauna sheet set |
| *Phenacodus* | `docs/art/phenacodus/` (board + flow frames, PROMPTS.md) | top + scale-vs-human sheets, move into `fauna/` |
| river bird | none found in docs | full fauna sheet set (or remove) |
| turtles, dragonflies (pass 2) | — | removed in pass 3 (read as toys) |

## Lower valley (pass 3, frames K1/K2)
Past the point bar (a > 54) the corridor widens by 5 m into a valley floor: one wadeable channel that splits round a
tree-fern / fern island (a 62..86) into two braided arms, grey gravel bars, and a fern-lined floodplain at the foot of
the basalt walls. Build target is K2 (`frames/K2_valley_island_overview.jpg`); K1's horsetails are drawn like small
conifers, so K1 is only used for the bar / water relationship. The walk set past a 54 is exactly the shaped valley
floor (`valleyFloor().w > 0.25`), out to x -112. Terrain and river continue (non-walkable, no collider) to x -200 so
no view down the valley runs out of ground. No new animals were added here: none has a bible yet (fauna rule).
