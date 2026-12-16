import React from 'react';
import { Img } from 'remotion';
import { Env, Overlay, Scene, abs } from '../scene';
import { textWidth, textInk, metrics } from '../fonts';

const pop = (t: number, s: number, sec: number) => Math.min(1, 0.7 + 0.3 * Math.max(0, t - s) / sec);
const popBack = (t: number, s: number, sec: number) => { const u = Math.min(1, Math.max(0, t - s) / sec), c = 2.2; return 0.6 + 0.4 * (1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2)); };

export const tri = (t: number, period: number) => 1 - Math.abs(2 * (((t / period) % 1) + 1) % 1 - 1);

export const ImageView: React.FC<{ o: Extract<Overlay, { type: 'image' }>; scene: Scene; env: Env; t: number }> = ({ o, scene, env, t }) => {
  const w = o.w * (o.pop === false ? 1 : pop(t, o.s, scene.style.image?.popSec ?? 0.14));
  const bob = o.bounce ? o.bounce.amp * tri(t, o.bounce.period) : 0;
  const deg = o.spin && t >= o.spin.s ? (360 * (t - o.spin.s)) / o.spin.period : 0;
  const tl = o.anchor === 'topleft';
  return (
    <Img src={env.url(abs(scene.dir, o.src))}
      style={{ position: 'absolute', width: w, left: tl ? o.x : o.x - w / 2, top: o.y - bob, transform: [tl ? '' : 'translateY(-50%)', deg ? `rotate(${deg.toFixed(1)}deg)` : ''].filter(Boolean).join(' ') || undefined,
               border: o.border ? `${o.border}px solid white` : undefined, boxSizing: 'content-box' }} />
  );
};

export const BubbleView: React.FC<{ o: Extract<Overlay, { type: 'bubble' }>; scene: Scene }> = ({ o, scene }) => {
  const [x1, y1, x2, y2] = o.box, r = o.radius ?? 48;
  const fill = o.fill || '#FDFDFD', st = o.stroke;
  return (
    <svg width={scene.width} height={scene.height} style={{ position: 'absolute', inset: 0 }}>
      {o.tail && <polygon points={o.tail.map((p) => p.join(',')).join(' ')} fill={fill} stroke={st?.color} strokeWidth={st ? 2 * st.width : 0} strokeLinejoin="round" />}
      <rect x={x1} y={y1} width={x2 - x1} height={y2 - y1} rx={r} fill={fill} stroke={st?.color} strokeWidth={st ? 2 * st.width : 0} />
      {o.tail && st && <polygon points={o.tail.map((p) => p.join(',')).join(' ')} fill={fill} />}
    </svg>
  );
};

export const InsertView: React.FC<{ o: Extract<Overlay, { type: 'insert' }>; scene: Scene; env: Env }> = ({ o, scene, env }) => {
  const z = Math.min(o.maxW / o.srcW, o.maxH / o.srcH, o.maxZoom);
  const w = o.srcW * z, h = o.srcH * z, bs = o.background?.scale ?? 1;
  const B = o.area === 'window' ? { x: scene.window.x, y: scene.window.y - 2, w: scene.window.w, h: scene.window.h + 4 } : { x: 0, y: 0, w: scene.width, h: scene.height };
  return (
    <div style={{ position: 'absolute', left: B.x, top: B.y, width: B.w, height: B.h, overflow: 'hidden', background: '#000' }}>
      {o.background && <Img src={env.url(abs(scene.dir, o.background.src))}
        style={{ position: 'absolute', width: B.w * bs, height: B.h * bs, left: -(bs - 1) * B.w / 2, top: -(bs - 1) * B.h / 2, objectFit: 'cover' }} />}
      <Img src={env.url(abs(scene.dir, o.src))} style={{ position: 'absolute', width: w, height: h, left: (B.w - w) / 2, top: (B.h - h) / 2 }} />
    </div>
  );
};

export const ChatView: React.FC<{ o: Extract<Overlay, { type: 'chat' }>; scene: Scene; env: Env; t: number }> = ({ o, scene, env, t }) => {
  const st: any = scene.style;
  const L = (o.kind !== 'donation' && o.look && st.chatLooks?.[o.look]) || st.chat;
  if (!L) return null;
  if (L.stack) return <StackChat o={o} L={L} scene={scene} env={env} t={t} />;
  const f = st.fonts[L.font];
  const size = o.lines.length > 1 ? L.size2 : L.size1;
  const ws = o.lines.map((l) => textWidth(l, f.family, size));
  const tw = Math.max(...ws);
  const W = L.textX + tw + L.padRight;
  const maxW = o.maxW ?? L.maxWidth;
  let k = o.scale ?? L.scale;
  if (W * k > maxW) k = maxW / W;
  k *= L.popSec ? popBack(t, o.s, L.popSec) : pop(t, o.s, st.image?.popSec ?? 0.14);
  const lh = size * (L.lineGap ?? 1.12), ts = L.textStroke, n = o.lines.length;
  let top = L.height / 2 - lh * n / 2 + (L.textDy ?? 0);
  if (L.vAlign === 'ink') {
    const m = metrics(f), ch = size / m.lineToEm, b0 = (lh - ch) / 2 + m.ascent * ch;
    const a = textInk(o.lines[0], f.family, size), z = textInk(o.lines[n - 1], f.family, size);
    top = L.height / 2 - ((b0 - a.up) + ((n - 1) * lh + b0 + z.down)) / 2 + (L.textDy ?? 0);
  }
  const B = L.bg, bk = B ? L.height / B.size[1] : 0, bl = B ? B.slice[0] * bk : 0, br = B ? B.slice[1] * bk : 0, bm = Math.max(0, W - bl - br);
  const bmx = B ? bm * B.size[0] / Math.max(1, B.size[0] - B.slice[0] - B.slice[1]) : 0;
  return (
    <div style={{ position: 'absolute', left: (o.x ?? scene.width / 2) - W / 2, top: (o.y ?? L.y) - L.height / 2, width: W, height: L.height,
                  transform: `scale(${k})`, transformOrigin: '50% 50%' }}>
      {B?.path ? <>
        <div style={{ position: 'absolute', left: bl - 1, top: 0, width: bm + 2, height: L.height, overflow: 'hidden' }}><Img src={env.url(B.path)} style={{ position: 'absolute', left: 1 - B.slice[0] * bmx / B.size[0], top: 0, width: bmx, height: L.height }} /></div>
        <div style={{ position: 'absolute', left: 0, top: 0, width: bl, height: L.height, overflow: 'hidden' }}><Img src={env.url(B.path)} style={{ position: 'absolute', left: 0, top: 0, width: B.size[0] * bk, height: L.height }} /></div>
        <div style={{ position: 'absolute', left: W - br, top: 0, width: br, height: L.height, overflow: 'hidden' }}><Img src={env.url(B.path)} style={{ position: 'absolute', right: 0, top: 0, width: B.size[0] * bk, height: L.height }} /></div>
      </> : <>
        <div style={{ position: 'absolute', inset: 0, background: L.borderColor, borderRadius: L.radius }} />
        <div style={{ position: 'absolute', inset: L.border, background: L.fill, borderRadius: L.innerRadius ?? Math.max(0, L.radius - 14) }} />
      </>}
      {L.icon?.path && <Img src={env.url(L.icon.path)} style={{ position: 'absolute', left: L.icon.box[0], top: L.icon.box[1], width: L.icon.box[2], height: L.icon.box[3] }} />}
      <div style={{ position: 'absolute', left: L.textX, width: tw, top, fontFamily: `"${f.family}"`,
                    fontSize: size, lineHeight: `${lh}px`, color: L.textColor, whiteSpace: 'pre', textAlign: L.textAlign === 'center' ? 'center' : 'left',
                    ...(ts ? { WebkitTextStroke: `${ts.width}px ${ts.color}`, paintOrder: 'stroke fill' } : {}) }}>
        {o.lines.map((l, i) => <div key={i}>{l}</div>)}
      </div>
    </div>
  );
};

const HEADMARK = /«(.+?)\|([A-Za-z]+)»/g;
export const headSpans = (s: string, colors: Record<string, string> = {}) => {
  const out: { t: string; c?: string }[] = [];
  let last = 0;
  for (const m of s.matchAll(HEADMARK)) {
    if (m.index! > last) out.push({ t: s.slice(last, m.index) });
    out.push({ t: m[1], c: colors[m[2]] ?? m[2] });
    last = m.index! + m[0].length;
  }
  if (last < s.length) out.push({ t: s.slice(last) });
  return out;
};

const StackChat: React.FC<{ o: Extract<Overlay, { type: 'chat' }>; L: any; scene: Scene; env: Env; t: number }> = ({ o, L, scene, env, t }) => {
  const st: any = scene.style;
  const f = st.fonts[L.font], size = o.lines.length > 1 ? L.size2 : L.size1, lh = size * (L.lineGap ?? 1.15);
  const H = L.head, hf = H && o.head ? st.fonts[H.font ?? L.font] : null, hs = headSpans(o.head ?? '', H?.colors);
  const hw = hf ? textWidth(hs.map((x) => x.t).join(''), hf.family, H.size) : 0;
  const ic = L.icon?.path ? L.icon : null, iw = ic ? ic.w : 0, ih = ic ? ic.h : 0;
  const tw = Math.max(...o.lines.map((l) => textWidth(l, f.family, size)), hw, iw);
  const sw = (L.textStroke?.width ?? 0) * 2;
  const W = tw + sw, gap = L.gap ?? 20;
  const hh = hf ? H.size * 1.25 : 0;
  const Ht = ih + (ic ? gap : 0) + (hf ? hh + (H.gap ?? 10) : 0) + lh * o.lines.length;
  const maxW = o.maxW ?? L.maxWidth;
  let k = o.scale ?? L.scale ?? 1;
  if (W * k > maxW) k = maxW / W;
  k *= L.popSec ? popBack(t, o.s, L.popSec) : pop(t, o.s, st.image?.popSec ?? 0.14);
  const ts = L.textStroke, stroke = ts ? { WebkitTextStroke: `${ts.width}px ${ts.color}`, paintOrder: 'stroke fill' as any } : {};
  const sh = L.textShadow ? { textShadow: L.textShadow } : {};
  return (
    <div style={{ position: 'absolute', left: (o.x ?? scene.width / 2) - W / 2, top: (o.y ?? L.y) - Ht / 2, width: W, height: Ht,
                  transform: `scale(${k})`, transformOrigin: '50% 50%', textAlign: 'center' }}>
      {ic && <Img src={env.url(ic.path)} style={{ position: 'absolute', left: (W - iw) / 2 + (ic.dx ?? 0), top: 0, width: iw, height: ih }} />}
      {hf && <div style={{ position: 'absolute', left: 0, width: W, top: ih + (ic ? gap : 0), fontFamily: `"${hf.family}"`, fontSize: H.size,
                           lineHeight: `${hh}px`, color: H.color ?? L.textColor, whiteSpace: 'pre', ...stroke, ...sh }}>
        {hs.map((x, i) => <span key={i} style={x.c ? { color: x.c } : undefined}>{x.t}</span>)}
      </div>}
      <div style={{ position: 'absolute', left: 0, width: W, top: ih + (ic ? gap : 0) + (hf ? hh + (H.gap ?? 10) : 0), fontFamily: `"${f.family}"`,
                    fontSize: size, lineHeight: `${lh}px`, color: L.textColor, whiteSpace: 'pre', ...stroke, ...sh }}>
        {o.lines.map((l, i) => <div key={i}>{l}</div>)}
      </div>
    </div>
  );
};
