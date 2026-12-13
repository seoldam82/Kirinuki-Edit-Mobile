import React from 'react';
import { Audio, Img, Sequence, Video, useCurrentFrame } from 'remotion';
import { Env, Layer, Scene, abs } from '../scene';
import { hasTone, toneTables } from '../../lib/color.mjs';
import { isSlide, isXf, transIn, transOut } from '../../lib/trans.mjs';

export const fadeAt = (L: Layer, t: number) => {
  const len = L.e - L.s;
  let k = 1;
  const x0 = L.xin && !DIP[L.xin.type] ? L.xin.d / 2 : 0, x1 = L.xout && !DIP[L.xout.type] ? L.xout.d / 2 : 0;
  if (L.xin && L.xin.type === 'dissolve' && t < L.xin.d) k = Math.min(k, Math.max(0, t / L.xin.d));
  if (L.fin && t - x0 < L.fin) k = Math.min(k, Math.max(0, (t - x0) / L.fin));
  if (L.fout && t > len - x1 - L.fout) k = Math.min(k, Math.max(0, (len - x1 - t) / L.fout));
  return k;
};

type Box = { x: number; y: number; w: number; h: number };
export const boxAt = (L: Layer, t: number, b: Box): Box => {
  const K = L.keys;
  if (!K || !K.length) return b;
  if (t <= K[0].t) return K[0];
  if (t >= K[K.length - 1].t) return K[K.length - 1];
  let i = 0;
  while (i + 2 < K.length && t >= K[i + 1].t) i++;
  const a = K[i], c = K[i + 1];
  let p = (t - a.t) / Math.max(1e-6, c.t - a.t);
  if (L.ease) p = p * p * (3 - 2 * p);
  return { x: a.x + (c.x - a.x) * p, y: a.y + (c.y - a.y) * p, w: a.w + (c.w - a.w) * p, h: a.h + (c.h - a.h) * p };
};

const DIP: Record<string, string> = { black: '#000', white: '#fff' };
export const withTrans = (list: Layer[]): Layer[] => {
  const vis = list.filter((L) => L.kind !== 'audio'), out = new Map(list.map((L) => [L, { ...L }] as [Layer, Layer]));
  vis.forEach((B) => {
    if (!B.tin || !(B.tin.d > 0)) return;
    const A = vis.find((A) => A !== B && A.track === B.track && Math.abs(A.at + (A.e - A.s) - B.at) < 0.02);
    if (!A) return;
    const a = out.get(A)!, b = out.get(B)!, ty = B.tin.type || 'dissolve';
    if (DIP[ty]) {
      const h = Math.min(B.tin.d / 2, (A.e - A.s) / 2, (B.e - B.s) / 2);
      if (h >= 0.01) { a.xout = { type: ty, d: h }; b.xin = { type: ty, d: h }; }
      return;
    }
    const hA = A.kind === 'image' ? Infinity : A.dur ? A.dur - A.e : 0, hB = B.kind === 'image' ? Infinity : B.s;
    const h = Math.min(B.tin.d / 2, hA, hB, (A.e - A.s) / 2, (B.e - B.s) / 2);
    if (!(h >= 0.01)) return;
    a.e += h; a.xout = { type: ty, d: 2 * h };
    b.at -= h; b.s -= h; b.xin = { type: ty, d: 2 * h };
    if (b.keys) b.keys = b.keys.map((k) => ({ ...k, t: k.t + h }));
  });
  return list.map((L) => out.get(L)!);
};

export const LayersView: React.FC<{ scene: Scene; env: Env; fps: number }> = ({ scene, env, fps }) => {
  const list = withTrans(scene.layers || []).sort((a, b) => (a.kind === 'audio' ? 1 : 0) - (b.kind === 'audio' ? 1 : 0) || a.track - b.track || a.at - b.at);
  return (
    <>
      {list.map((L, i) => {
        const from = Math.round(L.at * fps), dur = Math.max(1, Math.round((L.e - L.s) * fps));
        const url = env.url(abs(scene.dir, L.src));
        if (L.kind === 'audio') {
          const g = Math.min(1, Math.pow(10, (L.vol || 0) / 20));
          return (
            <Sequence key={L.id || i} from={from} durationInFrames={dur} premountFor={fps}>
              <Audio src={url} startFrom={Math.round(L.s * fps)} volume={(f) => (L.mute ? 0 : g * fadeAt(L, f / fps))} />
            </Sequence>
          );
        }
        const b = L.box || { x: scene.window.x, y: scene.window.y, w: scene.window.w, h: scene.window.h };
        return (
          <Sequence key={L.id || i} from={from} durationInFrames={dur} premountFor={fps}>
            <LayerPic L={L} url={url} b={b} fps={fps} />
          </Sequence>
        );
      })}
    </>
  );
};

const LayerPic: React.FC<{ L: Layer; url: string; b: Box; fps: number }> = ({ L, url, b: b0, fps }) => {
  const t = useCurrentFrame() / fps, len = L.e - L.s;
  const b = boxAt(L, t, b0);
  const pIn = L.xin ? Math.max(0, Math.min(1, t / L.xin.d)) : 1;
  const pOut = L.xout ? Math.max(0, Math.min(1, (t - (len - L.xout.d)) / L.xout.d)) : 0;
  let clip: string | undefined, dx = 0, dy = 0, wash = 0, washC = '#000';
  if (L.xin && isXf(L.xin.type) && pIn < 1) { const q = transIn(L.xin.type, pIn, b.w, b.h); clip = q.clip; dx = q.dx; dy = q.dy; }
  if (L.xout && isSlide(L.xout.type) && pOut > 0) { const q = transOut(L.xout.type, pOut, b.w, b.h); dx = q.dx; dy = q.dy; }
  if (L.xin && DIP[L.xin.type] && pIn < 1) { wash = 1 - pIn; washC = DIP[L.xin.type]; }
  if (L.xout && DIP[L.xout.type] && pOut > 0) { wash = Math.max(wash, pOut); washC = DIP[L.xout.type]; }
  const ck = L.crop && L.w0 && L.h0 ? b.w / L.crop.w : 0;
  const st: React.CSSProperties = ck
    ? { position: 'absolute', left: dx - L.crop!.x * ck, top: dy - L.crop!.y * ck, width: L.w0! * ck, height: L.h0! * (b.h / L.crop!.h), objectFit: 'fill', maxWidth: 'none' }
    : { position: 'absolute', left: dx, top: dy, width: b.w, height: b.h, objectFit: 'fill', maxWidth: 'none' };
  return (
    <div style={{ position: 'absolute', inset: 0, opacity: (L.opacity ?? 1) * fadeAt(L, t) }}>
      <div style={{ position: 'absolute', left: b.x, top: b.y, width: b.w, height: b.h, overflow: 'hidden', clipPath: clip,
                    transform: L.rot ? `rotate(${L.rot}deg)` : undefined }}>
        <ToneDefs c={L.color} />
        <div style={{ position: 'absolute', inset: 0, filter: colorCss(L) }}>
          {L.kind === 'image' ? <Img src={url} style={st} /> : <Video src={url} startFrom={Math.round(L.s * fps)} muted style={st} />}
        </div>
        {wash > 0 ? <div style={{ position: 'absolute', left: dx, top: dy, width: b.w, height: b.h, background: washC, opacity: wash }} /> : null}
      </div>
    </div>
  );
};

const toneId = (c: Layer['color']) => {
  if (!c || !hasTone(c)) return null;
  let h = 0;
  for (const ch of JSON.stringify([c.lift, c.gamma, c.gain, c.curves])) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return 'tone' + (h >>> 0).toString(36);
};
export const ToneDefs: React.FC<{ c: Layer['color'] }> = ({ c }) => {
  const id = toneId(c);
  if (!id || !c) return null;
  const T = toneTables(c);
  return (
    <svg width={0} height={0} style={{ position: 'absolute' }} aria-hidden>
      <filter id={id} colorInterpolationFilters="sRGB">
        <feComponentTransfer>
          <feFuncR type="table" tableValues={T.r.join(' ')} />
          <feFuncG type="table" tableValues={T.g.join(' ')} />
          <feFuncB type="table" tableValues={T.b.join(' ')} />
        </feComponentTransfer>
      </filter>
    </svg>
  );
};
export const colorCss = (L: { color?: Layer['color'] }) => {
  const c = L.color;
  if (!c) return undefined;
  const id = toneId(c);
  return [c.contrast != null && c.contrast !== 1 ? `contrast(${c.contrast})` : '',
          c.saturation != null && c.saturation !== 1 ? `saturate(${c.saturation})` : '',
          c.brightness != null && c.brightness !== 1 ? `brightness(${c.brightness})` : '',
          id ? `url(#${id})` : ''].filter(Boolean).join(' ') || undefined;
};
