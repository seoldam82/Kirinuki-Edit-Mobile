
export type Stroke = { width: number; color: string };
export type Shadow = { offset: number; color: string };
export type Anim =
  | { type: 'fade'; inMs?: number; outMs?: number }
  | { type: 'pop'; ms: number; peak: number; upMs?: number; wobble?: boolean }
  | { type: 'slide'; ms: number; dy: number; blur?: number }
  | { type: 'bounce'; ms: number; dy: number; scale: number; cycles?: number }
  | { type: 'shake'; amp: number; ampX?: number; ampY?: number; scale?: number; hold?: number };

export type Gradient = { y0: number; y1: number; stops: [number, string][] };

export type Paint = {
  z: number;
  dx?: number; dy?: number;
  fill?: string | Gradient;
  stroke?: Stroke;
  blur?: number;
};

export type FontDef = { family: string; file?: string | string[]; path?: string; lineToEm?: number; ascent?: number; get?: string };

export type KindDef = {
  use?: string; font: string; size: number; fill?: string;
  outline?: Stroke; shadow?: Shadow; glow?: Stroke; blur?: number;
  look?: Paint[];
  accentColor?: string;
  box?: { pad: number; padY?: number; radius?: number; color: string }; wrap?: [string, string]; accent?: boolean;
  x?: number; y?: number;
  lines?: { maxWidth: number; maxLines: number; shrinkStep?: number; lineGap?: number };
  anim: Anim;
  tag?: { font: string; size: number; fill: string; box: string; padX: number; padY: number; x: number; gap?: number };
};

export type Accent = {
  inner: { width: number; light: string; dark: string; threshold: number };
  outer: { width: number; darken: number };
  sizeScale?: number;
  gapEm?: number;
};

export type Preset = {
  id: string; name: string; version?: number; renderer?: 'react' | 'legacy-ass';
  canvas: { width: number; height: number; fps: number };
  layout: { window: { x: number; y: number; w: number; h?: number }; face?: [number, number]; captionY: number; maxTextWidth: number; cropAspect?: number };
  brand?: { background?: { file: string; path?: string; offset?: number } | null; hostColor?: string };
  fonts: Record<string, FontDef>;
  captions: {
    defaultKind: string;
    markColors?: Record<string, string | { fill: string; outline?: string }>;
    markStyle?: 'fill' | 'accent';
    accent?: Accent;
    markKinds?: Record<string, string>;
    kinds: Record<string, KindDef>;
    speakers?: Record<string, string | null>; speakerSuffix?: Record<string, string>;
    host?: string; guestKind?: string; guests?: Record<string, { fill: string }>; guestPalette?: string[];
    rules?: Record<string, unknown>;
  };
  inserts?: { background?: string; bgScale?: number; maxW?: number; maxH?: number; maxZoom?: number; hideCaptions?: boolean };
  title?: { font: string; size: number; top: number; fill: string; outline?: Stroke; shadow?: Shadow; maxWidth: number;
            centerY?: number; bottomCenterY?: number; gapToWindow?: number; lineGap?: number; keyScale?: number; keyColor?: string; accentDefault?: string; platformColors?: Record<string, string>;
            setup?: TitlePart; key?: TitlePart & { box?: { fill: string; text?: string; padX: number; padY: number; radius?: number; rot?: number; stroke?: number };
              bar?: { fill: string; h: number; dy: number; padX?: number; opacity?: number } };
            group?: { font?: string; size: number; centerY: number; fill?: string; gradient?: [string, string]; outline?: Stroke; maxWidth?: number } };
  ident?: { centerY: number; topCenterY: number; gap: number; gapToWindow?: number; sep?: string; stack?: number;
    logo?: { h: number; maxW: number };
    platformMark?: TitlePart & { text: Record<string, string>; colors: Record<string, string>; logo?: Record<string, string>; logoPath?: Record<string, string>; logoH?: number; glow?: { blur: number; opacity: number } };
    soloName?: number; date?: TitlePart & { gap: number };
    group: TitlePart & { gradient?: string[]; glow?: { color: string; blur: number; opacity: number }; box?: { stroke?: string; fill?: string; padX: number; padY: number; radius?: number } };
    name: TitlePart };
  chat?: { popSec?: number;
    height: number; border: number; radius: number; borderColor: string; fill: string;
    icon?: { file: string; path?: string; box: [number, number, number, number] };
    textX: number; padRight: number; font: string; size1: number; size2: number; textColor: string;
    scale: number; y: number; maxWidth: number;
  };
  image?: { popSec: number };
  effects?: { shake?: { amp: number; hz: number; zoom: number } };
  guidance?: string[];
};

export type TitlePart = { font?: string; size?: number; fill?: string; outline?: Stroke | null; tracking?: number };

export function lookOf(k: KindDef): Paint[] {
  if (k.look) return k.look;
  const b = k.blur;
  const out: Paint[] = [];
  if (k.shadow) out.push({ z: 0, dx: k.shadow.offset, dy: k.shadow.offset, fill: k.shadow.color, stroke: k.outline ? { width: k.outline.width, color: k.shadow.color } : undefined, blur: b });
  if (k.glow) out.push({ z: 1, fill: k.glow.color, stroke: k.glow });
  if (k.outline) out.push({ z: 2, stroke: k.outline, blur: b });
  out.push({ z: 3, fill: k.fill || '#FFFFFF' });
  return out;
}

export const animLenMs = (a: Anim) => (a.type === 'fade' ? a.inMs || 0 : a.type === 'shake' ? 1e9 : (a as any).wobble ? 360 : (a as any).ms);
