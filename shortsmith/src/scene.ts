

import type { Anim, Preset } from './preset';
import type { ColorTone } from '../lib/color.mjs';
export type Ident = { group: string | null; names: { text: string; color: string | null; point?: string }[]; logo?: string; color?: string; platform?: string; date?: string; swap?: boolean };
export type Tf = { x?: number; y?: number; z?: number; r?: number };

export type Caption = {
  s: number; e: number; text: string;
  kind?: string;
  x?: number; y?: number;
  size?: number;
  color?: string;
  id?: string;
  tf?: Tf;
  spk?: string;
  anim?: Anim;
};

export type Overlay =
  | { type: 'image'; s: number; e: number; src: string; x: number; y: number; w: number; border?: number;
      anchor?: 'center' | 'topleft'; pop?: boolean;
      bounce?: { period: number; amp: number };
      spin?: { period: number; s: number } }
  | { type: 'chat'; s: number; e: number; lines: string[]; x?: number; y?: number; scale?: number; maxW?: number; look?: string; kind?: string; head?: string }
  | { type: 'bubble'; s: number; e: number; box: [number, number, number, number]; radius?: number;
      tail?: [number, number][]; fill?: string; stroke?: { width: number; color: string } }
  | { type: 'insert'; s: number; e: number; src: string; srcW: number; srcH: number; area?: 'canvas' | 'window';
      background?: { src: string; scale?: number }; maxW: number; maxH: number; maxZoom: number };

export type Layer = {
  id?: string; kind: 'video' | 'image' | 'audio'; track: number; src: string; at: number; s: number; e: number;
  box?: { x: number; y: number; w: number; h: number }; opacity?: number; vol?: number; mute?: boolean; fin?: number; fout?: number;
  color?: { brightness?: number; contrast?: number; saturation?: number } & ColorTone;
  rot?: number;
  crop?: { x: number; y: number; w: number; h: number };
  w0?: number; h0?: number;
  keys?: { t: number; x: number; y: number; w: number; h: number }[];
  ease?: boolean;
  tin?: { type: string; d: number };
  dur?: number;
  xin?: { type: string; d: number }; xout?: { type: string; d: number };
};

export type Fx =
  | { type: 'zoom'; s: number; e: number; z: number }
  | { type: 'push'; s: number; e: number; z0: number; z1: number }
  | { type: 'shake'; s: number; e: number; amp?: number; hz?: number }
  | { type: 'mono'; s: number; e: number }
  | { type: 'blur'; s: number; e: number; sigma: number }
  | { type: 'hflip'; s: number; e: number }
  | { type: 'vignette'; s: number; e: number; angle?: number }
  | { type: 'flash'; s: number; e: number; d?: number; k?: number }
  | { type: 'introZoom'; s: number; e: number; z?: number; d?: number; blur?: number }
  | { type: 'rgbSplit'; s: number; e: number; px?: number; frames?: number; blur?: number; step?: number };

export type Scene = {
  fps: number; width: number; height: number; duration: number;
  dir?: string;
  style: Preset;
  body: { window: string; bg?: string; windowPreview?: string; bgPreview?: string };
  window: { x: number; y: number; w: number; h: number; repeat?: { x: number; y: number }[] };
  face?: [number, number];
  ident?: Ident;

  title?: { text: string; group?: string; accent?: string; point?: string; s?: number; e?: number } | null;
  captions: Caption[];
  overlays?: Overlay[];
  fx?: Fx[];
  layers?: Layer[];
  kinds?: Record<string, string>;
  hideCaptions?: [number, number][];
  plan?: { src: string; srcW: number; srcH: number; xf?: number;
           camera?: { t: number; x: number; y: number; h: number; in?: string }[];
           ranges: { at: number; s: number; e: number; crop: { x: number; y: number; w: number; h: number }; vol?: number;
                     color?: Layer['color'];
                     tin?: { type: string; d: number };
                     tf?: Tf;
                     vhide?: boolean }[] };
};

export type Env = {
  url: (abs: string) => string;
  preview?: boolean;
};

export const abs = (dir: string | undefined, p: string) =>
  /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') ? p : (dir ? dir.replace(/[\\/]+$/, '') + '/' + p : p);

export const on = (t: number, s: number, e: number) => t >= s && t < e;
