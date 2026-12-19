import React from 'react';
import { AbsoluteFill, Img, OffthreadVideo, Sequence, Video, useCurrentFrame, useVideoConfig } from 'remotion';
import { colorCss, ToneDefs } from './Layers';
import { isSlide, isXf, transIn, transOut } from '../../lib/trans.mjs';
import { Env, Fx, Scene, abs, on } from '../scene';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export const Media: React.FC<{ src: string; env: Env; muted?: boolean; style?: React.CSSProperties; startFrom?: number; loop?: boolean; drift?: number }> =
  ({ src, env, muted, style, startFrom, loop, drift = 0.3 }) => {
    const url = env.url(src);
    if (/\.(png|jpe?g|webp)$/i.test(src)) return <Img src={url} style={style} />;
    return env.preview
      ? <Video src={url} muted={muted} style={style} startFrom={startFrom} loop={loop} acceptableTimeShiftInSeconds={drift} />
      : <OffthreadVideo src={url} muted={muted} style={style} startFrom={startFrom} />;
  };

export const WindowView: React.FC<{ scene: Scene; env: Env; t: number; mute?: boolean }> = ({ scene, env, t, mute }) => {
  const { fps } = useVideoConfig();
  const W = scene.window, fx = (scene.fx || []).filter((f) => on(t, f.s, f.e));
  const face = scene.face || [W.x + W.w / 2, W.y + W.h / 2];
  const fxl = (face[0] - W.x) / W.w, fyl = (face[1] - W.y) / W.h;
  const get = <T extends Fx['type']>(ty: T) => fx.find((f) => f.type === ty) as Extract<Fx, { type: T }> | undefined;

  let transform = '';
  const zoom = get('zoom');
  if (zoom) {
    const cw = W.w / zoom.z, ch = W.h / zoom.z, zf = (zoom as { face?: number[] }).face || face;
    const cx = clamp(zf[0] - W.x - cw / 2, 0, W.w - cw), cy = clamp(zf[1] - W.y - ch / 2, 0, W.h - ch);
    transform = `translate(${-cx * zoom.z}px, ${-cy * zoom.z}px) scale(${zoom.z})`;
  }
  const push = get('push');
  let pushT = '';
  if (push) {
    const u = clamp((t - push.s) / Math.max(0.01, push.e - push.s), 0, 1), z = push.z0 + (push.z1 - push.z0) * u;
    pushT = `translate(${-(z - 1) * W.w * fxl}px, ${-(z - 1) * W.h * fyl}px) scale(${z})`;
  }
  const iz = get('introZoom');
  let izT = '', izB = 0;
  if (iz) {
    const p = clamp((t - iz.s) / Math.max(0.05, iz.d ?? 0.45), 0, 1), z = Math.exp(-Math.log(iz.z ?? 1.3) * Math.pow(1 - p, 5));
    izT = `translate(${(1 - z) * W.w * fxl}px, ${(1 - z) * W.h * fyl}px) scale(${z})`; izB = (iz.blur ?? 12) * (1 - p) * 0.5;
  }
  const shake = get('shake');
  let shakeT = '';
  if (shake) {
    const S = scene.style.effects?.shake ?? { amp: 12, hz: 14, zoom: 1.06 }, amp = shake.amp ?? S.amp, hz = shake.hz ?? S.hz;
    const mx = (W.w * S.zoom - W.w) / 2, my = (W.h * S.zoom - W.h) / 2;
    const dx = mx + Math.min(amp, mx) * Math.sin(2 * Math.PI * hz * t), dy = my + Math.min(amp, my) * Math.cos(2 * Math.PI * hz * t * 1.3);
    shakeT = `translate(${-dx}px, ${-dy}px) scale(${S.zoom})`;
  }
  const mono = get('mono');
  const blur = get('blur');
  const flip = get('hflip'), vig = get('vignette'), flash = get('flash');
  const fl = flash ? Math.max(0, 1 - (t - flash.s) / (flash.d ?? 0.3)) * (flash.k ?? 0.6) : 0;
  const rs = get('rgbSplit');
  let rsB = 0, rsD = 0;
  if (rs) {
    const fr = Math.floor((t - rs.s) / (rs.step ?? 1 / 30) + 1e-6), B = rs.blur ?? 0, k = fr - (B > 0 ? 1 : 0), N = Math.max(1, rs.frames ?? 4);
    if (B > 0 && fr === 0) rsB = B; else if (k >= 0 && k < N) rsD = Math.round((rs.px ?? 9) * (1 - k / N));
  }
  const layer: React.CSSProperties = { position: 'absolute', left: 0, top: 0, width: W.w, height: W.h, transformOrigin: '0 0' };
  const win = scene.body.windowPreview && env.preview ? scene.body.windowPreview : scene.body.window;

  return (
    <div style={{ position: 'absolute', left: W.x, top: W.y, width: W.w, height: W.h, overflow: 'hidden', filter: [mono ? 'grayscale(1)' : '', blur ? `blur(${blur.sigma}px)` : '', fl > 0 ? `brightness(${(1 + 2 * fl).toFixed(3)})` : '',
      rsB > 0 ? `blur(${rsB}px)` : '', rsD > 0 ? `drop-shadow(${rsD}px 0 rgba(255,0,0,0.55)) drop-shadow(${-rsD}px 0 rgba(0,160,255,0.55))` : ''].join(' ').trim() || undefined }}>
      <div style={{ ...layer, transform: (shakeT + ' ' + izT).trim() || undefined, filter: izB > 0.05 ? `blur(${izB.toFixed(2)}px)` : undefined }}>
        <div style={{ ...layer, transform: pushT || undefined }}>
          <div style={{ ...layer, transform: transform || undefined }}>
            <div style={{ ...layer, transformOrigin: '50% 50%', transform: flip ? 'scaleX(-1)' : undefined }}>
              {env.preview && scene.plan
                ? <PlanWindow scene={scene} env={env} fps={fps} mute={mute} />
                : <Media src={abs(scene.dir, win)} env={env} muted={mute} style={{ width: W.w, height: W.h, display: 'block' }} />}
            </div>
          </div>
        </div>
      </div>
      {vig ? <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: 'radial-gradient(ellipse at center, rgba(0,0,0,0) 45%, rgba(0,0,0,0.65) 100%)' }} /> : null}
    </div>
  );
};

const PlanWindow: React.FC<{ scene: Scene; env: Env; fps: number; mute?: boolean }> = ({ scene, env, fps, mute }) => {
  const W = scene.window, P = scene.plan!, R = P.ranges;
  const h = Math.round(((P.xf ?? 0) / 2) * fps);
  const cutAt = (i: number) => i > 0 && i < R.length
    && (Math.abs(R[i - 1].e - R[i].s) > 0.01 || Math.abs(R[i - 1].at + (R[i - 1].e - R[i - 1].s) - R[i].at) > 0.01);
  const half = (i: number) => {
    const t = i > 0 && i < R.length && cutAt(i) ? R[i].tin : null;
    if (!t || !t.d) return 0;
    const A = R[i - 1], B = R[i];
    return Math.max(0, Math.round(Math.min(t.d / 2, B.s, (A.e - A.s) / 2, (B.e - B.s) / 2) * fps));
  };
  return (
    <>
      <div style={{ position: 'absolute', left: 0, top: 0, width: W.w, height: W.h, background: '#000' }} />
      {R.map((r, i) => (r.tin && r.tin.type === 'white' && half(i)
        ? <Sequence key={'wt' + i} from={Math.round(r.at * fps) - half(i)} durationInFrames={2 * half(i)}>
            <div style={{ position: 'absolute', left: 0, top: 0, width: W.w, height: W.h, background: '#fff' }} />
          </Sequence> : null))}
      {R.map((r, i) => {
        const from = Math.round(r.at * fps), len = Math.max(1, Math.round((r.e - r.s) * fps));
        const t0 = Math.min(half(i), from), t1 = half(i + 1);
        const a0 = cutAt(i) ? Math.min(h, from, Math.round(r.s * fps)) : 0, a1 = cutAt(i + 1) ? h : 0;
        const h0 = Math.max(a0, t0), h1 = Math.max(a1, t1);
        return (
          <Sequence key={i + ':' + r.s} from={from - h0} durationInFrames={len + h0 + h1} premountFor={Math.round(fps * 0.6)}>
            <PlanRange scene={scene} env={env} fps={fps} r={r} len={len} h0={h0} h1={h1} a0={a0} a1={a1} t0={t0} t1={t1}
              tin={t0 ? r.tin!.type : null} tout={t1 ? R[i + 1].tin!.type : null} z={i} mute={mute} />
          </Sequence>
        );
      })}
    </>
  );
};

type PlanR = NonNullable<Scene['plan']>['ranges'][number];
const tfCrop = (c: { x: number; y: number; w: number; h: number }, tf: { x: number; y: number; z: number }, WW: number, WH: number) => {
  if (!tf.x && !tf.y && Math.abs(tf.z - 1) < 1e-4) return c;
  const A = WW / WH;
  const V = c.w / c.h > A ? { w: c.h * A, h: c.h } : { w: c.w, h: c.w / A };
  const vx = c.x + (c.w - V.w) / 2, vy = c.y + (c.h - V.h) / 2, s = V.w / WW, z = Math.max(0.05, tf.z);
  const w = V.w / z, h = V.h / z;
  return { x: vx + V.w / 2 - tf.x * s / z - w / 2, y: vy + V.h / 2 - tf.y * s / z - h / 2, w, h };
};
type CamK = NonNullable<NonNullable<Scene['plan']>['camera']>[number];
const camBox = (K: CamK[], t: number, aspect: number, SW: number, SH: number) => {
  let lo = 0, hi = K.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (K[m].t <= t + 1e-6) lo = m; else hi = m - 1; }
  const a = K[lo], b = K[lo + 1];
  let x = a.x, y = a.y, h = a.h;
  if (t >= a.t - 1e-6 && b && b.in === 'linear') {
    const u = (t - a.t) / Math.max(1e-6, b.t - a.t);
    x += (b.x - a.x) * u; y += (b.y - a.y) * u; h += (b.h - a.h) * u;
  }
  h = Math.min(SH, h);
  const w = Math.min(SW, h * aspect);
  return { x: clamp(x, 0, SW - w), y: clamp(y, 0, SH - h), w, h };
};
type Tr = string | null;
const PlanRange: React.FC<{ scene: Scene; env: Env; fps: number; r: PlanR; len: number; h0: number; h1: number;
                            a0: number; a1: number; t0: number; t1: number; tin: Tr; tout: Tr; z: number; mute?: boolean }> =
  ({ scene, env, fps, r, len, h0, h1, a0, a1, t0, t1, tin, tout, mute }) => {
    const W = scene.window, P = scene.plan!, f = useCurrentFrame();
    const crop0 = P.camera && P.camera.length ? camBox(P.camera, r.s + (f - h0) / fps, W.w / W.h, P.srcW, P.srcH) : r.crop;
    const tf = { x: 0, y: 0, z: 1, r: 0, ...(r.tf || {}) };
    const crop = tfCrop(crop0, tf, W.w, W.h);
    const k = W.w / crop.w, v = mute ? 0 : r.vol ?? 1;
    const vol = (x: number) => {
      if (x < h0 - a0) return 0;
      if (a0 && x < h0 + a0) return v * clamp((x - (h0 - a0)) / (2 * a0), 0, 1);
      if (x >= h0 + len + a1) return 0;
      if (a1 && x > h0 + len - a1) return v * clamp((h0 + len + a1 - x) / (2 * a1), 0, 1);
      return v;
    };
    let op = f >= h0 && f < h0 + len ? 1 : 0, clip: string | undefined, dx = 0, dy = 0;
    if (tin && f >= h0 - t0 && f < h0 + t0) {
      const p = (f - (h0 - t0)) / (2 * t0);
      if (tin === 'dissolve') op = p;
      else if (tin === 'black' || tin === 'white') op = f < h0 ? 0 : (f - h0) / t0;
      else if (isXf(tin)) { op = 1; const q = transIn(tin, p, W.w, W.h); clip = q.clip; dx = q.dx; dy = q.dy; }
    }
    if (tout && f >= h0 + len - t1 && f < h0 + len + t1) {
      if (tout === 'black' || tout === 'white') op = f >= h0 + len ? 0 : 1 - (f - (h0 + len - t1)) / t1;
      else if (isSlide(tout)) { op = 1; const q = transOut(tout, (f - (h0 + len - t1)) / (2 * t1), W.w, W.h); dx = q.dx; dy = q.dy; }
      else op = 1;
    }
    return (
      <div style={{ position: 'absolute', left: dx, top: dy, width: W.w, height: W.h, overflow: 'hidden', opacity: op, clipPath: clip }}>   {}
        <ToneDefs c={r.color} />
        <div style={{ position: 'absolute', inset: 0, transform: tf.r ? `rotate(${tf.r}deg)` : undefined, opacity: r.vhide ? 0 : 1 }}>
          <Video src={env.url(abs(scene.dir, P.src))} startFrom={Math.round(r.s * fps) - h0} volume={vol}
            acceptableTimeShiftInSeconds={0.3}
            style={{ position: 'absolute', left: -crop.x * k, top: -crop.y * k, width: P.srcW * k, height: P.srcH * k, maxWidth: 'none',
                     filter: colorCss({ color: r.color }) }} />
        </div>
      </div>
    );
  };

export const Background: React.FC<{ scene: Scene; env: Env }> = ({ scene, env }) => {
  const { fps } = useVideoConfig();
  const bg = scene.body.bgPreview && env.preview ? scene.body.bgPreview : scene.body.bg;
  if (!bg) return <AbsoluteFill style={{ background: '#000' }} />;
  return (
    <AbsoluteFill>
      <Media src={abs(scene.dir, bg)} env={env} muted loop drift={10}
        style={{ width: scene.width, height: scene.height }} />
    </AbsoluteFill>
  );
};
