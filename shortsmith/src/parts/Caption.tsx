import React from 'react';
import { abs as absPath, type Caption, type Ident } from '../scene';
import { lookOf, type TitlePart as TitlePartT, type Accent, type Gradient, type KindDef, type Paint, type Preset } from '../preset';
import { metrics, textInk, textWidth } from '../fonts';

const MARK = /«(.+?)\|([A-Za-z]+)»/g;
export const stripMarks = (t: string) => t.replace(MARK, '$1');

type Span = { t: string; look: Paint[]; scale: number; mark?: boolean; dx?: number };

const hex = (c: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  return m ? parseInt(m[1], 16) : null;
};
const toHex = (n: number) => '#' + n.toString(16).padStart(6, '0').toUpperCase();
export function lighten(c: string, f: number) {
  const n = hex(c);
  if (n === null) return c;
  const m = (v: number) => Math.round(v + (255 - v) * f);
  return toHex((m((n >> 16) & 255) << 16) | (m((n >> 8) & 255) << 8) | m(n & 255));
}
export function darken(c: string, f: number) {
  const n = hex(c);
  if (n === null) return c;
  return toHex((Math.floor(((n >> 16) & 255) * f) << 16) | (Math.floor(((n >> 8) & 255) * f) << 8) | Math.floor((n & 255) * f));
}
export function mix(a: string, b: string, t: number) {
  const x = hex(a), y = hex(b);
  if (x === null || y === null) return a;
  const m = (sh: number) => Math.round(((x >> sh) & 255) * (1 - t) + ((y >> sh) & 255) * t);
  return toHex((m(16) << 16) | (m(8) << 8) | m(0));
}
export function hueShift(c: string, deg: number) {
  const n = hex(c);
  if (n === null) return c;
  let r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let h = 0; const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + deg + 360) % 360;
  const C = (1 - Math.abs(2 * l - 1)) * sat, X = C * (1 - Math.abs(((h / 60) % 2) - 1)), m0 = l - C / 2;
  [r, g, b] = h < 60 ? [C, X, 0] : h < 120 ? [X, C, 0] : h < 180 ? [0, C, X] : h < 240 ? [0, X, C] : h < 300 ? [X, 0, C] : [C, 0, X];
  const q = (v: number) => Math.round((v + m0) * 255);
  return toHex((q(r) << 16) | (q(g) << 8) | q(b));
}
function hsl(c: string) {
  const n = hex(c) ?? 0;
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  return { s: d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1)), l };
}
export function nameEdge(fill: string, point?: string) {
  const { s, l } = hsl(fill);
  const vivid = s > 0.55 && l > 0.3 && l < 0.72;
  if (vivid) return lighten(mix(fill, point || fill, 0.3), 0.62);
  const p = point && hsl(point).s > 0.5 ? point : null;
  return p ? darken(p, 0.85) : darken(hueShift(fill, 0), 0.55);
}
function luminance(c: string) {
  const n = hex(c) ?? 0xffffff;
  const ch = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}

function accentLook(color: string, A: Accent): Paint[] {
  const inner = luminance(color) >= A.inner.threshold ? A.inner.light : A.inner.dark;
  return [
    { z: 2, stroke: { width: A.outer.width, color: darken(color, A.outer.darken) } },
    { z: 3, fill: color },
    { z: 4, stroke: { width: A.inner.width, color: inner } },
    { z: 5, fill: color },
  ];
}

function kindLook(k: KindDef, style: Preset): Paint[] {
  if (k.accentColor && style.captions.accent) return accentLook(k.accentColor, style.captions.accent);
  return lookOf(k);
}

function spans(text: string, k: KindDef, style: Preset): Span[] {
  const C = style.captions, base = kindLook(k, style);
  const out: Span[] = [];
  let last = 0;
  for (const m of text.matchAll(MARK)) {
    if (m.index! > last) out.push({ t: text.slice(last, m.index), look: base, scale: 1 });
    const name = m[2], kindName = C.markKinds?.[name];
    if (kindName && C.kinds[kindName]) {
      out.push({ t: m[1], look: kindLook(C.kinds[kindName], style), scale: 1, mark: true });
    } else {
      const mc = C.markColors?.[name];
      const color = typeof mc === 'string' ? mc : mc?.fill;
      if (!color) out.push({ t: m[1], look: base, scale: 1 });
      else if (C.markStyle === 'accent' && C.accent) out.push({ t: m[1], look: accentLook(color, C.accent), scale: C.accent.sizeScale ?? 1, mark: true });
      else {
        const edge = typeof mc === 'object' ? mc.outline : undefined;
        out.push({ t: m[1], scale: 1, mark: true, look: base.map((p) => {
          if (p.fill && !p.dx && !p.dy && !p.stroke) return { ...p, fill: color };
          if (edge && p.stroke && !p.fill && !p.dx) return { ...p, stroke: { ...p.stroke, color: edge } };
          return p;
        }) });
      }
    }
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ t: text.slice(last), look: base, scale: 1 });
  const gap = C.accent?.gapEm ?? 0;
  if (gap) out.forEach((sp, i) => {
    if (!sp.mark) return;
    if (i > 0) sp.dx = (sp.dx || 0) + gap;
    if (out[i + 1] && !out[i + 1].mark) out[i + 1].dx = (out[i + 1].dx || 0) + gap;
  });
  return out;
}

const clamp01 = (u: number) => Math.max(0, Math.min(1, u));
const passKey = (p: Paint) => `${p.z}|${p.dx || 0}|${p.dy || 0}|${p.blur || 0}`;

function wrapWords(text: string, family: string, css: number, maxW: number, maxLines: number) {
  const words = text.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? cur + ' ' + w : w;
    if (cur && textWidth(stripMarks(next), family, css) > maxW) { lines.push(cur); cur = w; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines.length <= maxLines ? lines : null;
}

export const CaptionView: React.FC<{ c: Caption; t: number; style: Preset; width: number; uid: string }> = ({ c, t, style, width, uid }) => {
  const C = style.captions;
  const k = C.kinds[c.kind || C.defaultKind] || C.kinds[C.defaultKind];
  const f = style.fonts[k.font];
  const { lineToEm, ascent } = metrics(f);
  const raw = k.wrap ? k.wrap[0] + c.text + k.wrap[1] : c.text;
  let size = c.size || k.size;

  let lines = raw.split('\n');
  if (k.lines) {
    for (let s = size; s >= 20; s -= k.lines.shrinkStep || 5) {
      const w = wrapWords(raw, f.family, s * lineToEm, k.lines.maxWidth, k.lines.maxLines);
      if (w) { lines = w; size = s; break; }
    }
  } else {
    const maxW = style.layout.maxTextWidth;
    const w0 = Math.max(...lines.map((l) => textWidth(stripMarks(l), f.family, size * lineToEm)));
    if (w0 > maxW) size = Math.floor(size * maxW / w0);
  }
  const css = size * lineToEm;
  const x = c.x ?? k.x ?? width / 2, y = c.y ?? k.y ?? style.layout.captionY;

  const ms = (t - c.s) * 1000, left = (c.e - t) * 1000;
  let opacity = 1, scale = 1, rot = 0, rise = 0, vblur = 0, shakeX = 0;
  const a = c.anim ?? k.anim;
  if (a.type === 'fade') {
    if (a.inMs) opacity = Math.min(opacity, clamp01(ms / a.inMs));
    if (a.outMs) opacity = Math.min(opacity, clamp01(left / a.outMs));
  } else if (a.type === 'bounce') {
    const p = clamp01(ms / a.ms), env = (1 - p) * (1 - p), w = Math.cos(2 * Math.PI * (a.cycles ?? 1.5) * p);
    rise = a.dy * env * w; scale = 1 + a.scale * env * w;
  } else if (a.type === 'shake') {
    const k = Math.floor((t - c.s) * 30 / (a.hold ?? 2));
    const rnd = (j: number) => { const v = Math.sin((k * 12.9898 + j * 78.233 + c.s * 37.719) * 1.0) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };
    rise = (a.ampY ?? a.amp) * rnd(1); scale = 1 + (a.scale ?? 0) * rnd(2); shakeX = (a.ampX ?? a.amp * 0.3) * rnd(3);
  } else if (a.type === 'slide') {
    const e = 1 - Math.pow(1 - clamp01(ms / a.ms), 3);
    rise = a.dy * (1 - e); vblur = (a.blur ?? 0) * (1 - e); opacity = Math.min(1, 0.35 + e);
  } else {
    const up = a.upMs ?? a.ms * 0.6;
    scale = ms < up ? a.peak * clamp01(ms / up) : ms < a.ms ? a.peak + (1 - a.peak) * clamp01((ms - up) / (a.ms - up)) : 1;
    if (a.wobble) {
      const frz = ms < 120 ? -6 + 11 * ms / 120 : ms < 240 ? 5 - 8 * (ms - 120) / 120 : ms < 360 ? -3 + 3 * (ms - 240) / 120 : 0;
      rot = -frz;
    }
  }

  const base = c.color || (k as { color?: string }).color || (typeof k.fill === 'string' ? k.fill : '#FFFFFF');
  const sub = (col: string) => (col === '$color' ? base : col === '$dark' ? darken(base, 0.6)
    : col === '$light' ? lighten(base, (k as { lightMix?: number }).lightMix ?? 0.55) : col);
  const lineSpans = lines.map((l) => spans(l, k, style));
  const passes = new Map<string, Paint>();
  lineSpans.flat().forEach((sp) => sp.look.forEach((p) => { if (!passes.has(passKey(p))) passes.set(passKey(p), p); }));
  const order = [...passes.values()].sort((p, q) => p.z - q.z);
  const gap = k.lines?.lineGap ?? 1.0;
  const n = lines.length;
  const baseY = (i: number) => size * (ascent - 0.5) + (i - (n - 1) / 2) * size * gap;

  const defs: React.ReactNode[] = [];
  const paintRef = (p: Paint, pi: number, si: string) => {
    if (!p.fill) return 'none';
    if (typeof p.fill === 'string') return sub(p.fill);
    const g = p.fill as Gradient, id = `${uid}-g${pi}-${si}`;
    defs.push(
      <linearGradient key={id} id={id} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={g.y0 * size} y2={g.y1 * size}>
        {g.stops.map(([o, col], j) => <stop key={j} offset={o} stopColor={sub(col)} />)}
      </linearGradient>);
    return `url(#${id})`;
  };
  const blurs = [...new Set(order.map((p) => p.blur || 0).filter(Boolean))];
  blurs.forEach((b) => defs.push(
    <filter key={`b${b}`} id={`${uid}-b${b}`} x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation={b * 0.5} /></filter>));

  const box = k.box && (() => {
    const w = Math.min(Math.max(...lines.map((l) => textWidth(stripMarks(l), f.family, css))), style.layout.maxTextWidth);
    const py = k.box.padY ?? k.box.pad;
    return <rect x={-w / 2 - k.box.pad} y={-size * n / 2 - py} width={w + 2 * k.box.pad} height={size * n + 2 * py} rx={k.box.radius || 0} fill={sub(k.box.color)} />;
  })();

  const body = order.map((p, pi) => (
    <g key={pi} filter={p.blur ? `url(#${uid}-b${p.blur})` : undefined}>
      {lineSpans.map((sps, li) => (
        <text key={li} x={(p.dx || 0) - css * sps.reduce((a, sp) => a + (sp.dx || 0), 0) / 2} y={baseY(li) + (p.dy || 0)} textAnchor="middle" fontFamily={`"${f.family}"`} fontSize={css}
          strokeLinejoin="round" strokeLinecap="round">
          {sps.map((sp, si) => {
            const own = sp.look.find((q) => passKey(q) === passKey(p));
            const fill = own ? paintRef(own, pi, `${li}-${si}`) : 'none';
            return (
              <tspan key={si} fill={fill} dx={sp.dx ? css * sp.dx : undefined} fontSize={sp.scale !== 1 ? css * sp.scale : undefined}
                stroke={own?.stroke ? sub(own.stroke.color) : undefined} strokeWidth={own?.stroke ? 2 * own.stroke.width : undefined}>
                {sp.t}
              </tspan>
            );
          })}
        </text>
      ))}
    </g>
  ));

  if (vblur > 0.05) defs.push(
    <filter key="vb" id={`${uid}-vb`} x="-10%" y="-100%" width="120%" height="300%"><feGaussianBlur stdDeviation={`0 ${vblur.toFixed(2)}`} /></filter>);
  const tag = k.tag && c.spk && (c.kind || C.defaultKind) === C.defaultKind ? (() => {
    const T = k.tag!, tf = style.fonts[T.font], tm = metrics(tf), tcss = T.size * tm.lineToEm;
    const tw = textWidth(c.spk!, tf.family, tcss), bh = T.size + 2 * T.padY, bw = tw + 2 * T.padX;
    const inkTop = y + (c.tf?.y || 0) + rise - (size * n) / 2;
    const by = inkTop - (T.gap ?? 4) - bh;
    return (
      <g opacity={opacity}>
        <rect x={T.x} y={by} width={bw} height={bh} fill={T.box} />
        <text x={T.x + T.padX} y={by + T.padY + T.size * (tm.ascent - 0.5) + T.size / 2} fontFamily={`"${tf.family}"`} fontSize={tcss} fill={T.fill}>{c.spk}</text>
      </g>);
  })() : null;
  return (
    <>{tag}
    <g filter={vblur > 0.05 ? `url(#${uid}-vb)` : undefined} transform={`translate(${x + (c.tf?.x || 0) + shakeX} ${y + (c.tf?.y || 0) + rise}) rotate(${rot + (c.tf?.r || 0)}) scale(${scale * (c.tf?.z ?? 1)})`} opacity={opacity}>
      {defs.length ? <defs>{defs}</defs> : null}
      {box}
      {body}
    </g></>
  );
};

const GroupLine: React.FC<{ text: string; style: Preset; width: number }> = ({ text, style, width }) => {
  const G = style.title?.group;
  if (!G || !text) return null;
  const f = style.fonts[G.font || style.title!.font];
  const { lineToEm, ascent } = metrics(f);
  const w = textWidth(text, f.family, G.size * lineToEm);
  const size = G.maxWidth && w > G.maxWidth ? Math.floor(G.size * G.maxWidth / w) : G.size;
  const base = G.centerY + (size * ascent) / 2;
  const id = 'grp-grad';
  const top = G.centerY - (size * ascent) / 2, bot = G.centerY + (size * ascent) / 2;
  const fill = G.gradient ? `url(#${id})` : (G.fill || '#FFFFFF');
  const t = (paint: { fill: string; stroke?: string; sw?: number }) => (
    <text x={width / 2} y={base} textAnchor="middle" fontFamily={`"${f.family}"`} fontSize={size * lineToEm}
      strokeLinejoin="round" fill={paint.fill} stroke={paint.stroke} strokeWidth={paint.sw || 0}>{text}</text>);
  return (
    <g>
      {G.gradient && <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={top} y2={bot}>
        <stop offset="0" stopColor={G.gradient[0]} /><stop offset="1" stopColor={G.gradient[1]} /></linearGradient></defs>}
      {G.outline && t({ fill: 'none', stroke: G.outline.color, sw: 2 * G.outline.width })}
      {t({ fill })}
    </g>
  );
};

export const TitleView: React.FC<{ text: string; group?: string; accent?: string; point?: string; swap?: boolean; win?: { y: number; h: number }; style: Preset; width: number }> = ({ text, group, accent, point, swap, win, style, width }) => {
  const T0 = style.title;
  const T = T0 && swap && T0.bottomCenterY != null ? { ...T0, centerY: T0.bottomCenterY } : T0;
  if (!T) return null;
  if (group && T.group) return <g><GroupLine text={group} style={style} width={width} /><TitleView text={text} accent={accent} style={style} width={width} /></g>;
  const acc = accent || T.accentDefault || T.keyColor || '#FFD23F';
  const sub = (c?: string) => (c === '$accent' ? acc : c === '$ink' ? (luminance(acc) > 0.35 ? '#0E0E0E' : '#FFFFFF') : c);
  const colors = style.captions.markColors || {};
  const keyOf = (name: string) => {
    if (T.keyColor === '$accent') return acc;
    const mc = colors[name];
    return (typeof mc === 'string' ? mc : mc?.fill) || T.keyColor || '#FFD23F';
  };
  const lines = text.split(/\n| \/ /).map((ln) => {
    const out: { t: string; key?: string }[] = [];
    let last = 0;
    for (const m of ln.matchAll(MARK)) {
      if (m.index! > last) out.push({ t: ln.slice(last, m.index) });
      out.push({ t: m[1], key: keyOf(m[2]) });
      last = m.index! + m[0].length;
    }
    if (last < ln.length) out.push({ t: ln.slice(last) });
    return out;
  });
  const ks = T.keyScale ?? 1.15;
  const partOf = (key: boolean) => {
    const P = (key ? T.key : T.setup) || {};
    const fd = style.fonts[P.font || T.font];
    return { f: fd, m: metrics(fd), size: P.size ?? T.size * (key ? ks : 1), fill: sub(P.fill), outline: P.outline === undefined ? T.outline : P.outline || undefined, tracking: P.tracking || 0 };
  };
  const sized = lines.map((sp) => {
    const isKey = sp.some((x) => x.key);
    const parts = sp.map((x) => partOf(!!x.key));
    const w = sp.reduce((a, x, k) => a + textWidth(x.t, parts[k].f.family, parts[k].size * parts[k].m.lineToEm) + parts[k].tracking * parts[k].size * x.t.length, 0);
    const shrink = w > T.maxWidth ? T.maxWidth / w : 1;
    return { sp, parts, isKey, shrink, w: w * shrink, h: Math.max(...parts.map((p) => p.size)) * shrink };
  });
  const pitch = T.size * (T.lineGap ?? 1.13);
  const multi = sized.length > 1 || T.centerY != null;
  let cy0 = (T.centerY ?? T.top + T.size * metrics(style.fonts[T.font]).ascent / 2) - (pitch * (sized.length - 1)) / 2;
  const cyOf = (i: number) => multi ? cy0 + i * pitch : T.top + T.size * metrics(style.fonts[T.font]).ascent / 2;
  const half = (i: number) => {
    const L = sized[i], B = L.isKey ? T.key?.box : undefined;
    if (!B) return Math.max(...L.parts.map((p) => p.size * p.m.ascent)) * L.shrink / 2;
    const bw = L.w + 2 * B.padX, bh = L.h * 0.78 + 2 * B.padY, r = Math.abs((B.rot || 0) * Math.PI / 180);
    return bh / 2 * Math.cos(r) + bw / 2 * Math.sin(r);
  };
  if (T.gapToWindow != null && win && multi) {
    const n = sized.length - 1;
    cy0 += swap ? win.y + win.h + T.gapToWindow - (cyOf(0) - half(0)) : win.y - T.gapToWindow - (cyOf(n) + half(n));
  }
  const K = T.key;
  const deco = sized.map((L, i) => {
    if (!L.isKey || !K) return null;
    const cy = cyOf(i);
    if (K.box) {
      const B = K.box, bw = L.w + 2 * B.padX, bh = L.h * 0.78 + 2 * B.padY;
      return <rect key={'d' + i} x={width / 2 - bw / 2} y={cy - bh / 2} width={bw} height={bh} rx={B.radius || 0} fill={sub(B.fill)}
        stroke={B.stroke && point ? point : undefined} strokeWidth={B.stroke && point ? B.stroke : 0}
        transform={B.rot ? `rotate(${B.rot} ${width / 2} ${cy})` : undefined} />;
    }
    if (K.bar) {
      const R = K.bar, bw = L.w + 2 * (R.padX || 0);
      return <rect key={'d' + i} x={width / 2 - bw / 2} y={cy + R.dy} width={bw} height={R.h} fill={sub(R.fill)} opacity={R.opacity ?? 1} />;
    }
    return null;
  });
  const rotOf = (i: number) => (sized[i].isKey && K?.box?.rot ? `rotate(${K.box.rot} ${width / 2} ${cyOf(i)})` : undefined);
  const aT = metrics(style.fonts[T.font]).ascent, split = !!(T.key || T.setup);
  const baseOf = (i: number) => {
    const L = sized[i], P = L.parts[0];
    return cyOf(i) + (split ? P.size * L.shrink * P.m.ascent : T.size * L.shrink * aT) / 2;
  };
  const layer = (dx: number, mode: 'shadow' | 'outline' | 'fill') => sized.map(({ sp, parts, shrink }, i) => (
    <text key={i} x={width / 2 + dx} y={baseOf(i) + dx} textAnchor="middle" strokeLinejoin="round" transform={rotOf(i)}>
      {sp.map((x, k) => {
        const P = parts[k], css = P.size * shrink * P.m.lineToEm;
        const o = P.outline, sw = o ? 2 * o.width : 0;
        const fill = mode === 'fill' ? (x.key ? (K?.box?.text ? sub(K.box.text) : P.fill || x.key) : P.fill || T.fill)
          : mode === 'shadow' ? T.shadow!.color : 'none';
        return <tspan key={k} fontFamily={`"${P.f.family}"`} fontSize={css} letterSpacing={P.tracking ? css * P.tracking : undefined}
          fill={fill} stroke={mode === 'fill' ? undefined : o ? (mode === 'shadow' ? T.shadow!.color : o.color) : undefined} strokeWidth={mode === 'fill' ? 0 : sw}>{x.t}</tspan>;
      })}
    </text>
  ));
  return (
    <g>
      {deco}
      {T.shadow && layer(T.shadow.offset, 'shadow')}
      {layer(0, 'outline')}
      {layer(0, 'fill')}
    </g>
  );
};

export const IdentView: React.FC<{ id: Ident; accent?: string; style: Preset; width: number; url: (abs: string) => string; dir?: string; win?: { y: number; h: number } }> = ({ id, accent, style, width, url, dir, win }) => {
  const I = style.ident;
  if (!I) return null;
  const cy = id.swap ? I.topCenterY : I.centerY, swap0 = !!id.swap;
  const part = (P: TitlePartT, def: string) => { const f = style.fonts[P.font || def]; const m = metrics(f); return { f, m, size: P.size ?? 60 }; };
  const gp = part(I.group, style.title?.font || 'body'), np = part(I.name, style.title?.font || 'body');
  const sep = I.sep ?? '  ';
  const nameStr = id.names.map((n) => n.text).join(sep);
  const maxW = style.layout.maxTextWidth;
  const stack = I.stack ?? 0;
  const alone = !id.logo && !id.group && !(id.platform && I.platformMark?.text[id.platform]);
  let gcy = stack && nameStr ? cy - stack / 2 : cy, ncy = stack && !alone ? cy + stack / 2 : cy;
  if (I.gapToWindow != null && win) {
    const pmHas = !id.group && !!(id.platform && I.platformMark?.logoPath?.[id.platform]);
    const textRow = (t: string, P: { f: { family: string }; m: { lineToEm: number; ascent: number }; size: number }, c: number) => {
      const ink = textInk(t, P.f.family, P.size * P.m.lineToEm), base = c + (P.size * P.m.ascent) / 2;
      return { top: base - ink.up, bot: base + ink.down };
    };
    const pmP = I.platformMark ? part(I.platformMark, 'body') : gp;
    const nP = alone && I.soloName ? { ...np, size: I.soloName } : np;
    const gRow = (c: number) => id.logo ? { top: c - (I.logo?.h ?? 110) / 2, bot: c + (I.logo?.h ?? 110) / 2 }
      : pmHas ? { top: c - (I.platformMark!.logoH ?? 110) / 2, bot: c + (I.platformMark!.logoH ?? 110) / 2 }
      : id.group ? textRow(id.group, gp, c) : textRow(I.platformMark?.text[id.platform || ''] || '', pmP, c);
    const nRow = (c: number) => textRow(nameStr, nP, c);
    const hasG = !alone, rows = stack && hasG && nameStr ? [gRow(gcy), nRow(ncy)] : [hasG ? gRow(gcy) : nRow(ncy)];
    const d = swap0 ? (win.y - I.gapToWindow) - rows[rows.length - 1].bot : (win.y + win.h + I.gapToWindow) - rows[0].top;
    gcy += d; ncy += d;
  }
  const acc = accent || '#FFFFFF';
  const grp = id.color || acc;
  const sub = (c: string) => (c === '$accent' ? acc : c === '$group' ? grp : c === '$groupLight' ? lighten(grp, 0.3) : c === '$groupDeep' ? darken(grp, 0.82)
    : c === '$groupShift' ? lighten(hueShift(grp, 28), 0.12) : c === '$groupPale' ? lighten(grp, 0.72) : c);
  const out: React.ReactNode[] = [];
  let gw = 0;
  const PM = I.platformMark, pmText = !id.logo && !id.group && id.platform && PM ? PM.text[id.platform] : null;
  const pmLogo = pmText && PM?.logoPath?.[id.platform!];
  if (pmLogo && PM) {
    const L = I.logo || { h: 110, maxW: 560 }, h = PM.logoH ?? L.h;
    gw = L.maxW;
    out.push(<image key="logo" href={url(pmLogo)} x={stack ? width / 2 - L.maxW / 2 : 0} y={gcy - h / 2} width={L.maxW} height={h} preserveAspectRatio={stack ? 'xMidYMid meet' : 'xMinYMid meet'} />);
  } else if (pmText && PM) {
    const pf = part(PM, 'body'), raw = textWidth(pmText, pf.f.family, pf.size * pf.m.lineToEm) + (PM.tracking || 0) * pf.size * pmText.length;
    const sc = raw > maxW ? maxW / raw : 1, ps = pf.size * sc, col = PM.colors[id.platform!] || acc;
    gw = raw * sc;
    const bot = gcy + (ps * pf.m.ascent) / 2, pid = 'pm-glow';
    out.push(<g key="g">
      {PM.glow && <defs><filter id={pid} x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation={PM.glow.blur} /></filter></defs>}
      {PM.glow && <text x={0} y={bot} textAnchor="middle" fontFamily={`"${pf.f.family}"`} fontSize={ps * pf.m.lineToEm} fill={col} opacity={PM.glow.opacity}
        letterSpacing={PM.tracking ? ps * pf.m.lineToEm * PM.tracking : undefined} filter={`url(#${pid})`}>{pmText}</text>}
      <text x={0} y={bot} textAnchor="middle" fontFamily={`"${pf.f.family}"`} fontSize={ps * pf.m.lineToEm} fill={col}
        letterSpacing={PM.tracking ? ps * pf.m.lineToEm * PM.tracking : undefined}>{pmText}</text>
    </g>);
  }
  const solo = !id.logo && !id.group && !pmText;
  if (solo && I.soloName) { np.size = I.soloName; }
  if (pmText) {} else if (id.logo) {
    const L = I.logo || { h: 110, maxW: 600 };
    const src = absPath(dir, id.logo);
    gw = L.maxW;
    out.push(<image key="logo" href={url(src)} x={stack ? width / 2 - L.maxW / 2 : 0} y={gcy - L.h / 2} width={L.maxW} height={L.h} preserveAspectRatio={stack ? 'xMidYMid meet' : 'xMinYMid meet'} />);
  } else if (id.group) {
    const raw = textWidth(id.group, gp.f.family, gp.size * gp.m.lineToEm) + (I.group.tracking || 0) * gp.size * id.group.length;
    const B = I.group.box, bpx = B ? B.padX : 0;
    const sc = raw + 2 * bpx > maxW ? maxW / (raw + 2 * bpx) : 1, gs = gp.size * sc;
    gw = raw * sc + 2 * bpx * sc;
    const gid = 'ident-grad', top = gcy - (gs * gp.m.ascent) / 2, bot = gcy + (gs * gp.m.ascent) / 2;
    const G = I.group.gradient, glow = I.group.glow;
    out.push(<g key="g" data-gx="1">
      {G && <defs><linearGradient id={gid} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={top} y2={bot}>
        {G.map((c, j) => <stop key={j} offset={j / (G.length - 1)} stopColor={sub(c)} />)}</linearGradient>
        {glow && <filter id={gid + '-glow'} x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation={glow.blur} /></filter>}</defs>}
      {glow && <text x={0} y={bot} textAnchor="middle" fontFamily={`"${gp.f.family}"`} fontSize={gs * gp.m.lineToEm} fill={sub(glow.color)} opacity={glow.opacity}
        filter={`url(#${gid}-glow)`}>{id.group}</text>}
      {B && <rect x={-gw / 2} y={gcy - (gs + 2 * B.padY * sc) / 2} width={gw} height={gs + 2 * B.padY * sc} rx={(B.radius || 0) * sc} fill={B.fill || 'none'} stroke={B.stroke} strokeWidth={B.stroke ? 3 : 0} />}
      {I.group.outline && <text x={0} y={bot} textAnchor="middle" fontFamily={`"${gp.f.family}"`} fontSize={gs * gp.m.lineToEm} fill="none" stroke={I.group.outline.color} strokeWidth={2 * I.group.outline.width} strokeLinejoin="round">{id.group}</text>}
      <text x={0} y={bot} textAnchor="middle" fontFamily={`"${gp.f.family}"`} fontSize={gs * gp.m.lineToEm}
        letterSpacing={I.group.tracking ? gs * gp.m.lineToEm * I.group.tracking : undefined} fill={G ? `url(#${gid})` : sub(I.group.fill || '#BDBDBD')}>{id.group}</text>
    </g>);
  }
  const nw = nameStr ? textWidth(nameStr, np.f.family, np.size * np.m.lineToEm) : 0;
  const names = (x: number, anchor: 'start' | 'middle', y: number, sc: number) => (
    <g key="n">{(I.name.outline ? ['o', 'f'] : ['f']).map((L) => (
      <text key={L} x={x} y={y + (np.size * sc * np.m.ascent) / 2} textAnchor={anchor} fontFamily={`"${np.f.family}"`} fontSize={np.size * sc * np.m.lineToEm} strokeLinejoin="round">
        {id.names.map((n, i) => {
          const fill = I.name.fill === '$accent' || !I.name.fill ? mix(n.color || acc, '#FFFFFF', 0.15) : I.name.fill;
          return <tspan key={i} fill={L === 'o' ? 'none' : fill} stroke={L === 'o' ? nameEdge(n.color || acc, n.point) : undefined}
            strokeWidth={L === 'o' ? 2 * I.name.outline!.width * sc : 0}>{(i ? sep : '') + n.text}</tspan>;
        })}
      </text>))}</g>);
  const dateRow = (above: number) => {
    if (!id.date || !I.date) return null;
    const D = I.date, dp = part(D, 'body'), ink = textInk(id.date, dp.f.family, dp.size * dp.m.lineToEm);
    const y = swap0 ? gcy - 80 - D.gap : above + D.gap + ink.up;
    return <text key="date" x={width / 2} y={y} textAnchor="middle" fontFamily={`"${dp.f.family}"`} fontSize={dp.size * dp.m.lineToEm} fill={D.fill || '#E6E6E6'}>{id.date}</text>;
  };
  if (stack) {
    const node = out.find((o: any) => o?.key === 'g');
    const placed = out.map((o: any) => (o?.key === 'g' ? <g key="gt" transform={`translate(${width / 2} 0)`}>{node}</g> : o));
    const nsc = nw > maxW ? maxW / nw : 1;
    return <g>{placed}{nameStr && names(width / 2, 'middle', ncy, nsc)}{dateRow(nameStr ? ncy + (np.size * nsc * np.m.ascent) / 2 : gcy + 60)}</g>;
  }
  const total = gw + (gw && nw ? I.gap : 0) + nw, sc = total > maxW ? maxW / total : 1;
  const x0 = width / 2 - (total * sc) / 2;
  const placed = out.map((o: any) => (o?.key === 'g' ? <g key="gt" transform={`translate(${x0 + (gw * sc) / 2} 0)`}>{o}</g>
    : o?.key === 'logo' ? <g key="lt" transform={`translate(${x0} 0)`}>{o}</g> : o));
  return <g>{placed}{nameStr && names(x0 + (gw ? gw + I.gap : 0) * sc, 'start', cy, sc)}</g>;
};
