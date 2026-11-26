// Downloads 2K CC0 Poly Haven photo scans for Serpent Lab's Paleocene cloud-forest river gorge.
// Reuses wet stone + overcast HDRI if already copied, and fetches mossy furrowed bark + dark wet forest mud.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';

const CANDIDATES = {
  bark: ['bark_brown_02', 'bark_willow', 'tree_bark_02', 'bark_brown_01'],
  mud: ['mud_forest', 'forest_ground_04', 'brown_mud_leaves_01', 'mud_cracked_dry_riverbed_002'],
  stone: ['rock_wall_02', 'rock_3', 'river_small_rocks'],
};
const MAPS = { Diffuse: 'diff', nor_gl: 'nor' };
const res = process.env.RES ?? '2k';

mkdirSync('public/tex', { recursive: true });
mkdirSync('public/hdr', { recursive: true });

const getBuf = async (u) => {
  const r = await fetch(u);
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${u}`);
  return Buffer.from(await r.arrayBuffer());
};

for (const [name, ids] of Object.entries(CANDIDATES)) {
  const need = Object.values(MAPS).some((s) => !existsSync(`public/tex/${name}_${s}.jpg`));
  if (!need) { console.log('cached', name); continue; }
  let done = false;
  for (const id of ids) {
    try {
      const r = await fetch(`https://api.polyhaven.com/files/${id}`);
      if (!r.ok) continue;
      const files = await r.json();
      if (!files.Diffuse?.[res]?.jpg?.url || !files.nor_gl?.[res]?.jpg?.url) continue;
      for (const [k, short] of Object.entries(MAPS)) {
        const out = `public/tex/${name}_${short}.jpg`;
        if (existsSync(out)) continue;
        writeFileSync(out, await getBuf(files[k][res].jpg.url));
        console.log('ok', out, '<-', id);
      }
      done = true;
      break;
    } catch (err) {
      console.warn('skip', id, err.message);
    }
  }
  if (!done) console.warn('WARNING: could not fetch scan set for', name);
}

const hdrOut = 'public/hdr/overcast.hdr';
if (!existsSync(hdrOut)) {
  const f = await (await fetch('https://api.polyhaven.com/files/kloofendal_overcast_puresky')).json();
  writeFileSync(hdrOut, await getBuf(f.hdri['1k'].hdr.url));
  console.log('ok', hdrOut);
}
