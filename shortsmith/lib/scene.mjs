import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { log, md5, readJson, resolveFrom, sig, slash, toOutput, writeJson } from './util.mjs';

const MARK = /«(.+?)\|([A-Za-z]+)»/g;
const plain = (t) => t.replace(MARK, '$1');
const TITLE = new Set(['title', '제목']);

function parseTime(v) {
  if (typeof v === 'number') return v;
  const m = String(v).trim().match(/^(-?\d+):(\d+):(\d+(?:\.\d+)?)$/);
  return Math.max(0, m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : parseFloat(v));
}

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((c) => c.trim()));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

export function readCaptions(file, { clock = 'output', pieces = [], speed = 1, skip = new Set() } = {}) {
  const raw = file.endsWith('.json')
    ? readJson(file).map((c) => ({ start: c.s ?? c.start, end: c.e ?? c.end, speaker: c.speaker || '', text: c.text }))
    : parseCsv(fs.readFileSync(file, 'utf8'));
  let title = null;
  const rows = [], tfByText = {};
  for (const r of raw) {
    const spk = (r.speaker || '').trim();
    if (TITLE.has(spk)) { title = r.text; continue; }
    const tf = (r.tf || '').trim() ? (([x, y, z, rr]) => ({ x: +x || 0, y: +y || 0, z: z === undefined ? 1 : +z, r: +rr || 0 }))(r.tf.trim().split(/\s+/)) : null;
    if (tf) tfByText[plain(r.text)] = tf;
    if (skip.has(spk)) continue;
    let s = parseTime(r.start), e = parseTime(r.end);
    if (clock === 'timeline') { s /= speed; e /= speed; }
    if (clock === 'source') {
      s = toOutput(pieces, s, speed); e = toOutput(pieces, e, speed);
      if (s == null || e == null) continue;
    }
    rows.push({ s: +s.toFixed(3), e: +e.toFixed(3), text: r.text, speaker: spk, kind: (r.kind || '').trim(), ...(tf ? { tf } : {}) });
  }
  return { rows, title, tfByText };
}

export function buildScene(projectDir, edit, loaded, body, cutsList) {
  const { preset } = loaded;
  const fxFile = resolveFrom(projectDir, edit.fx || 'fx.json');
  const fx = fs.existsSync(fxFile) ? readJson(fxFile) : {};
  const capFile = resolveFrom(projectDir, edit.captions);
  const C = preset.captions;
  const speakers = C.speakers || {};
  const skip = new Set(Object.entries(speakers).filter(([, k]) => k === null).map(([n]) => n));
  const { rows, title, tfByText = {} } = capFile && fs.existsSync(capFile)
    ? readCaptions(capFile, { clock: edit.captionClock || 'output', pieces: cutsList, speed: edit.speed || 1, skip })
    : { rows: [], title: null };
  const gapSec = C.rules?.fillGapsSec;
  if (gapSec) {
    const flow = rows.filter((r) => !(C.rules.fillGapsSkip || []).includes(r.speaker));
    for (let i = 0; i < flow.length - 1; i++) {
      const g = flow[i + 1].s - flow[i].e;
      if (g > 0 && g <= gapSec) flow[i].e = flow[i + 1].s;
    }
    if (C.rules.extendLast && flow.length) flow[flow.length - 1].e = Math.max(flow[flow.length - 1].e, body.duration);
  }
  const dur = body.duration;

  const find = (key) => {
    const [name, nth] = String(key).split('#');
    const hit = rows.filter((r) => plain(r.text) === name);
    if (hit.length <= +(nth || 0)) throw new Error(`fx.json: no caption "${key}"`);
    return hit[+(nth || 0)];
  };
  const at = (v) => (v == null ? dur : typeof v === 'number' ? v : find(v).s);

  const kinds = fx.kinds || {};
  Object.keys(kinds).forEach(find);
  const def = C.defaultKind;
  const animOf = (a) => Object.fromEntries(Object.entries(a).filter(([k]) => !['basis', 'use'].includes(k)));
  const guests = { ...(C.guests || {}) }, palette = [...(C.guestPalette || [])];
  const kindOfSpeaker = (spk) => {
    if (speakers[spk]) return { kind: speakers[spk] };
    const suf = Object.entries(C.speakerSuffix || {}).find(([sfx]) => spk.endsWith(sfx));
    if (suf) return { kind: suf[1] };
    if (!spk || !C.guestKind || (C.host && spk.startsWith(C.host))) return { kind: def };
    if (!guests[spk]) guests[spk] = { fill: palette.shift() || '#A987BE' };
    return { kind: C.guestKind, color: guests[spk].fill };
  };
  const captions = rows.map((r, i) => {
    const bySpk = kindOfSpeaker(r.speaker);
    const byKindCol = r.kind ? (C.kindNames?.[r.kind] ?? (C.kinds[r.kind] ? r.kind : null)) : null;
    return { id: `c${i}`, s: r.s, e: r.e, text: r.text, kind: kinds[plain(r.text)] || byKindCol || bySpk.kind, ...(bySpk.color ? { color: bySpk.color } : {}), ...(r.tf ? { tf: r.tf } : {}) };
  });
  captions.forEach((c, i) => { if (C.kinds[c.kind]?.tag && rows[i]?.speaker) c.spk = rows[i].speaker; });
  const SC = { ...(C.speakerColors || {}), ...(fx.speakerColors || {}) };
  captions.forEach((c, i) => { const s = rows[i]?.speaker; if (s && SC[s] && !c.color) c.color = SC[s]; });
  const platform = fx.platform || edit.platform || (typeof edit.source === 'object' ? edit.source?.platform : null);
  const PC = fx.pointColors || {};
  const main = fx.main || Object.keys(fx.speakerColors || {})[0] || rows.map((r) => r.speaker).find((n) => n && !TITLE.has(n)) || null;
  const accent = fx.accent || (main && SC[main]) || (platform && preset.title?.platformColors?.[platform]) || preset.title?.accentDefault || null;
  const point = fx.point || (main && PC[main]) || null;
  const date = fx.date || edit.date || null;
  const dateLabel = (fx.labels || []).find((l) => l.kind === 'credit');
  const identDate = preset.ident ? (date || dateLabel?.text || null) : null;
  if (!preset.ident && date && C.kinds.credit && !dateLabel) captions.push({ id: 'date', s: 0, e: dur + 1, text: date, kind: 'credit' });
  (fx.labels || []).filter((l) => !(identDate && l.kind === 'credit')).forEach((l, i) => captions.push({ id: `l${i}`, s: at(l.from ?? 0), e: at(l.to), text: l.text, kind: l.kind || 'label', ...(accent && C.kinds[l.kind || 'label']?.accent ? { color: accent } : {}), ...(l.y != null ? { y: l.y } : {}), ...(l.x != null ? { x: l.x } : {}),
    ...(tfByText[plain(l.text)] ? { tf: tfByText[plain(l.text)] } : {}) }));

  const overlays = [
    ...(fx.images || []).map((m) => ({ type: 'image', s: Math.max(0, at(m.from) - (m.lead || 0)),
      e: at(m.to) - ((fx.images.find((n) => n !== m && n.from === m.to)?.lead) || 0), src: m.src, x: m.x, y: m.y, w: m.w, ...pick(m, ['border', 'anchor', 'pop', 'bounce']),
      ...(m.spin ? { spin: { period: m.spin.period, s: at(m.spin.from ?? m.from) } } : {}) })),
    ...(fx.chats || []).map((c) => ({ type: 'chat', s: at(c.from), e: at(c.to), lines: c.lines, ...pick(c, ['x', 'y', 'scale', 'look', 'kind']) })),
  ];
  for (const b of fx.bubbles || []) overlays.push({ type: 'bubble', s: at(b.from), e: at(b.to), box: b.box, ...pick(b, ['radius', 'tail', 'fill', 'stroke']) });
  const hideCaptions = [];
  const I = preset.inserts || {};
  for (const n of fx.inserts || []) {
    const src = path.resolve(projectDir, edit.source), [rx, ry, rw, rh] = n.rect;
    const rel = `cache/still_${md5([sig(src), n.grab, n.rect])}.png`;
    if (!fs.existsSync(path.join(projectDir, rel))) {
      fs.mkdirSync(path.join(projectDir, 'cache'), { recursive: true });
      const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(n.grab), '-i', src, '-frames:v', '1', '-vf', `crop=${rw}:${rh}:${rx}:${ry}`, rel], { cwd: projectDir, encoding: 'utf8' });
      if (r.status) throw new Error('insert still failed: ' + r.stderr);
    }
    const s = at(n.from), e = at(n.to);
    const bg = n.background || I.background;
    const area = n.area ?? I.area ?? (bg ? 'canvas' : 'window');
    const box = area === 'window' ? { w: preset.layout.window.w, h: body.windowH } : { w: preset.canvas.width, h: preset.canvas.height };
    overlays.push({ type: 'insert', s, e, src: rel, srcW: rw, srcH: rh, area,
      ...(bg ? { background: { src: bg, scale: n.bgScale ?? I.bgScale ?? 1 } } : {}),
      maxW: n.maxW ?? I.maxW ?? box.w * (area === 'window' ? 0.9 : 0.75), maxH: n.maxH ?? I.maxH ?? box.h * (area === 'window' ? 0.9 : 1),
      maxZoom: n.maxZoom ?? I.maxZoom ?? 6 });
    if (n.hideCaptions ?? I.hideCaptions ?? true) hideCaptions.push([s, e]);
  }
  const effects = [];
  for (const f0 of fx.fx || []) {
    // fx type "shake" is the caption shake; the picture shake (window effect "shake") is written "screenShake"
    const f = f0.type === 'screenShake' ? { ...f0, type: 'shake', screen: true } : f0;
    if (!f.screen && (['slideUp', 'bounce', 'shake', 'anim'].includes(f.type) || C.anims?.[f.type])) {
      const D = { slideUp: { type: 'slide', ms: 150, dy: 50, blur: 6 }, bounce: { type: 'bounce', ms: 200, dy: -28, scale: 0.06, cycles: 1.5 }, shake: { type: 'shake', amp: 16, scale: 0.03, hold: 2 },
        pop: { type: 'pop', peak: 1.12, upMs: 90, ms: 180 }, still: { type: 'fade', inMs: 0 }, fadeIn: { type: 'fade', inMs: 120 } };
      const nm = f.type === 'anim' ? f.name : f.type;
      const A = animOf({ ...(D[nm] || {}), ...(C.anims?.[nm] || {}), ...(f.anim || {}) });
      for (const key of f.at || []) { const r = find(key); const c = captions.find((x) => x.s === r.s && x.text === r.text); if (c) c.anim = A; }
      continue;
    }
    if (f.type === 'introZoom' && f.from == null && !f.at) { effects.push({ type: 'introZoom', s: 0, e: f.d ?? 0.45, ...f }); continue; }
    const extra = Object.fromEntries(Object.entries(f).filter(([k]) => !['type', 'at', 'from', 'to', 'screen'].includes(k)));
    if (f.at) for (const key of f.at) { const r = find(key); effects.push({ type: f.type, s: r.s, e: r.e, ...extra }); }
    else effects.push({ type: f.type, s: at(f.from), e: at(f.to), ...extra });
  }

  const W = preset.layout.window;
  const SND = preset.sounds || {}, sounds = [];
  const sndLen = (p) => { try { return +spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', p], { encoding: 'utf8' }).stdout || 0; } catch { return 0; } };
  const addSound = (name, t, vol) => {
    const S = SND[name]; if (!S?.path) { log(`sound ${name}: no file`); return; }
    const len = S.len ?? (S.len = sndLen(S.path)); if (!(len > 0) || t >= dur) return;
    sounds.push({ kind: 'audio', src: S.path, s: 0, e: +len.toFixed(3), at: +Math.max(0, t).toFixed(3), vol: vol ?? S.vol ?? 0, track: 90 + sounds.length, sfx: name });
  };
  const onChat = Object.keys(SND).find((k) => SND[k].onChat), onImage = Object.keys(SND).find((k) => SND[k].onImage);
  for (const c of fx.chats || []) if (onChat && c.sound !== false) addSound(typeof c.sound === 'string' ? c.sound : onChat, at(c.from));
  for (const m of fx.images || []) if (m.sound) addSound(typeof m.sound === 'string' ? m.sound : onImage, at(m.from) - (m.lead || 0));
  for (const x of fx.sounds || []) addSound(x.sound, typeof x.at === 'number' ? x.at : at(x.at), x.vol);
  const scene = {
    fps: preset.canvas.fps, width: preset.canvas.width, height: preset.canvas.height, duration: dur,
    ...(edit.output && typeof edit.output === 'object' ? { output: edit.output } : {}),
    style: preset,
    body: { window: 'window.mkv', windowPreview: 'window_preview.mp4', bg: 'bg.mp4',
      ...(fs.existsSync(path.join(projectDir, 'bg_preview.mp4')) ? { bgPreview: 'bg_preview.mp4' } : {}),
      crossfadeSec: body.crossfadeSec ?? 0 },
    window: { x: W.x, y: W.y, w: W.w, h: body.windowH, ...(Array.isArray(W.repeat) && W.repeat.length ? { repeat: W.repeat.map((r) => ({ x: r.x, y: r.y ?? W.y })) } : {}) },
    face: fx.face || preset.layout.face || [W.x + W.w / 2, W.y + body.windowH / 2],
    title: (fx.title || title) ? { text: fx.title || title, ...(accent ? { accent } : {}), ...(point ? { point } : {}), ...((fx.group || edit.group) && preset.title?.group && !preset.ident ? { group: fx.group || edit.group } : {}) } : null,
    ...(preset.ident ? (() => {
      const names = (fx.names || [...new Set(rows.map((r) => r.speaker).filter((n) => n && !TITLE.has(n)))]).map((n) => ({ text: n, color: SC[n] || accent || null, ...(PC[n] ? { point: PC[n] } : {}) }));
      const group = fx.group || edit.group || null;
      const logo = fx.groupLogo || edit.groupLogo || null;
      return group || logo || names.length || identDate ? { ident: { group, names, ...(identDate ? { date: identDate } : {}), ...(logo ? { logo } : {}), ...(platform ? { platform } : {}), ...(fx.groupColor ? { color: fx.groupColor } : {}), ...(fx.swap ? { swap: true } : {}) } } : {};
    })() : {}),
    captions, overlays, fx: effects, kinds, hideCaptions,
    ...((() => { const L = [...(Array.isArray(edit.layers) ? edit.layers.filter((L) => L && L.src && L.e > L.s) : []), ...sounds]; return L.length ? { layers: L } : {}; })()),
  };
  writeJson(path.join(projectDir, 'scene.json'), scene);
  return scene;
}

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] != null).map((k) => [k, o[k]]));
export { slash };
