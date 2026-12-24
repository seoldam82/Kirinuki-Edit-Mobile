#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { analyze, planCuts } from '../lib/cuts.mjs';
import { buildBody, estimateBody } from '../lib/body.mjs';
import { buildScene } from '../lib/scene.mjs';
const renderer = () => import('../lib/render.mjs');
import { listPresets, loadPreset } from '../lib/preset.mjs';
import { encoder } from '../lib/encoder.mjs';
import { log, readJson, toOutput, writeJson } from '../lib/util.mjs';

const [cmd = 'help', ...args] = process.argv.slice(2);
const flag = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const has = (name) => { const i = args.indexOf('--' + name); if (i >= 0) args.splice(i, 1); return i >= 0; };

function project(dirArg) {
  const dir = path.resolve(dirArg || '.');
  const f = path.join(dir, 'edit.json');
  if (!fs.existsSync(f)) throw new Error(`no edit.json in ${dir} (run: shortsmith init ${dirArg || '.'} --source <video> --preset <id>)`);
  const edit = readJson(f);
  const loaded = loadPreset(edit.preset, dir);
  loaded.preset.cut = { ...loaded.preset.cut, ...(edit.cut || {}) };
  if (edit.canvas && edit.canvas.width && edit.canvas.height) {
    const c = loaded.preset.canvas = { ...loaded.preset.canvas, width: edit.canvas.width, height: edit.canvas.height };
    const L = loaded.preset.layout;
    if (L?.fill) Object.assign(L, { window: { x: 0, y: 0, w: c.width, h: c.height }, cropAspect: c.width / c.height,
      face: [Math.round(c.width / 2), Math.round(c.height * 0.45)], captionY: Math.round(c.height * 0.85), maxTextWidth: Math.round(c.width * 0.92) });
  }
  if (edit.background) {
    const b = edit.background.preset ? loadPreset(edit.background.preset, dir).preset.brand?.background
      : { ...edit.background, path: path.resolve(dir, edit.background.file).split(path.sep).join('/') };
    if (!b?.path || !fs.existsSync(b.path)) throw new Error('edit.json background not found');
    loaded.preset.brand = { ...(loaded.preset.brand || {}), background: b };
  }
  if (loaded.preset.renderer === 'legacy-ass' && ['scene', 'render', 'build', 'still'].includes(cmd)) {
    throw new Error(`preset ${loaded.preset.id} has no React renderer yet (renderer: legacy-ass); cuts and body still work`);
  }

  return { dir, edit, loaded };
}

async function cuts(P) {
  const L = analyze(path.resolve(P.dir, P.edit.levelSource || P.edit.source), P.loaded.preset.cut);
  const pieces = planCuts(L, P.edit.keep);
  const total = pieces.reduce((a, p) => a + p.e - p.s, 0);
  writeJson(path.join(P.dir, 'cuts.json'), { source: P.edit.source, pieces, total: +total.toFixed(3) });
  log(`cuts: ${pieces.length} pieces, ${total.toFixed(2)}s of ${L.dur.toFixed(2)}s`);
  return pieces;
}
const cutsOf = (P) => readJson(path.join(P.dir, 'cuts.json')).pieces;

const COMMANDS = {
  async help() {
    console.log(`shortsmith <command> [project dir]

  doctor [--preset id]      check ffmpeg, GPU encoder, fonts and preset files
  presets                   list presets (project ./presets, SHORTSMITH_PRESETS, bundled)
  init <dir> --source f --preset id
  cuts [dir]                waveform cut points for edit.keep -> cuts.json
  body [dir]                cut + crop + audio -> window.mkv, bg.mp4 (GPU, cached per piece)
  scene [dir]               captions + fx.json + preset -> scene.json
  render [dir] [--out f]    scene.json -> mp4 (only changed 2s chunks re-render)
  build [dir] [--recut] [--draft]  everything that is missing or stale (--draft: 30 fps half size preview)
  preview [dir]             cuts + scene only (no encoding) - for a dashboard preview from the source copy
  still <dir> <sec> <png>   one full frame for checking a design
  map [dir] <sourceSec>     source time -> output time`);
  },

  async doctor() {
    const ff = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' });
    console.log(ff.status === 0 ? 'ffmpeg   ok  ' + ff.stdout.split('\n')[0] : 'ffmpeg   MISSING - install ffmpeg and put it on PATH');
    if (ff.status !== 0) return;
    console.log('encoder  ' + encoder().name);
    const id = flag('preset');
    const ids = id ? [id] : listPresets().map((p) => p.file);
    for (const p of ids) {
      const { preset, missing } = loadPreset(p);
      console.log(`preset   ${preset.id} - ${missing.length ? missing.length + ' missing' : 'ok'}`);
      for (const m of missing) console.log(`         missing ${m.what}${m.get ? '  (get: ' + m.get + ')' : ''}`);
    }
  },

  async presets() {
    for (const p of listPresets()) console.log(`${p.id.padEnd(24)} ${p.visibility.padEnd(8)} ${p.name}  (${p.file})`);
  },

  async init() {
    const dir = path.resolve(args[0] || '.');
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, 'edit.json');
    if (fs.existsSync(f)) throw new Error('edit.json already exists');
    writeJson(f, { preset: flag('preset', 'gibon-shorts-all'), source: flag('source', 'source.mp4'), crop: null, keep: [],
      captions: 'captions.csv', captionClock: 'output', fx: 'fx.json', out: 'out/short.mp4' });
    log('wrote', f);
  },

  async cuts() { await cuts(project(args[0])); },
  async body() { const P = project(args[0]); await buildBody(P.dir, P.edit, P.loaded.preset, cutsOf(P)); },
  async scene() {
    const P = project(args[0]);
    const s = buildScene(P.dir, P.edit, P.loaded, readJson(path.join(P.dir, 'body.json')), cutsOf(P));
    log(`scene: ${s.captions.length} captions, ${s.overlays.length} overlays, ${s.fx.length} effects, ${s.duration}s`);
  },
  async render() {
    const P = project(args[0]);
    await (await renderer()).renderScene(path.join(P.dir, 'scene.json'), path.resolve(P.dir, flag('out', P.edit.out || 'out/short.mp4')));
  },

  async preview() {
    const P = project(args[0]);
    const pieces = await cuts(P);
    let s = buildScene(P.dir, P.edit, P.loaded, estimateBody(P.dir, P.edit, P.loaded.preset, pieces), pieces);
    const bgFile = P.loaded.preset.brand?.background?.path, bgp = path.join(P.dir, 'bg_preview.mp4');
    if (bgFile && fs.existsSync(bgFile)) {
      const have = fs.existsSync(bgp) ? +spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', bgp], { encoding: 'utf8' }).stdout || 0 : 0;
      if (have < s.duration + 0.5) {
        const C = P.loaded.preset.canvas, d = Math.max(60, s.duration + 10);
        const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-stream_loop', '-1', '-ss', String(P.loaded.preset.brand.background.offset || 0), '-i', bgFile,
          '-t', d.toFixed(2), '-vf', `scale=${C.width}:${C.height},fps=30,scale=540:-2`, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26',
          '-pix_fmt', 'yuv420p', '-movflags', '+faststart', bgp], { stdio: 'inherit' });
        if (r.status === 0) { log(`preview background: ${d.toFixed(0)}s`); s = buildScene(P.dir, P.edit, P.loaded, estimateBody(P.dir, P.edit, P.loaded.preset, pieces), pieces); }
      }
    }
    log(`preview scene: ${pieces.length} pieces, ${s.captions.length} captions, ${s.duration}s (not rendered)`);
  },

  async build() {
    const recut = has('recut');
    if (has('draft')) process.env.SHORTSMITH_DRAFT = '1';
    const P = project(args[0]);
    if (process.env.SHORTSMITH_DRAFT) { const c = P.loaded.preset.canvas = { ...P.loaded.preset.canvas }; if (!c.fps || c.fps > 30) c.fps = 30; log('draft: 30 fps, half size, fast encode'); }
    for (const m of P.loaded.missing) console.warn('warning: missing', m.what);
    const pieces = recut || !fs.existsSync(path.join(P.dir, 'cuts.json')) ? await cuts(P) : cutsOf(P);
    const body = await buildBody(P.dir, P.edit, P.loaded.preset, pieces);
    buildScene(P.dir, P.edit, P.loaded, body, pieces);
    await (await renderer()).renderScene(path.join(P.dir, 'scene.json'), path.resolve(P.dir, flag('out', P.edit.out || 'out/short.mp4')));
  },

  async still() {
    const [dir, sec, out] = args;
    await (await renderer()).still(path.join(path.resolve(dir), 'scene.json'), +sec, out);
    log('wrote', out);
  },

  async map() {
    const t = +args[args.length - 1];
    const P = project(args.length > 1 ? args[0] : '.');
    const o = toOutput(cutsOf(P), t, P.edit.speed || 1);
    console.log(o == null ? 'cut away' : o.toFixed(3));
  },
};

(COMMANDS[cmd] || COMMANDS.help)().then(() => process.exit(0)).catch((e) => { console.error('error:', e.message); process.exit(1); });
