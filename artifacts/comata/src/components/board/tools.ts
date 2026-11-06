export type Tool = 'select' | 'pen' | 'highlighter' | 'line' | 'arrow' | 'shape' | 'text' | 'sticky' | 'code' | 'math';

export type ToolDefaults = {
  pen: { color: string | null; strokeWidth: number };
  highlighter: { color: string; strokeWidth: number; opacity: number };
  shape: { fill: string; color: string | null; strokeWidth: number; borderAlign: BorderAlign };

  line: { color: string | null; strokeWidth: number };
  text: { color: string | null; fontSize: number; bold: boolean; italic: boolean; align: string };
  sticky: { fill: string; fontSize: number };
};

export const INITIAL_DEFAULTS: ToolDefaults = {
  pen: { color: null, strokeWidth: 4 },
  highlighter: { color: '#f5cf55', strokeWidth: 22, opacity: 0.4 },
  shape: { fill: 'transparent', color: null, strokeWidth: 3, borderAlign: 'middle' },
  line: { color: null, strokeWidth: 3 },
  text: { color: null, fontSize: 28, bold: false, italic: false, align: 'left' },
  sticky: { fill: '#f7d978', fontSize: 22 },
};

export const INK_SWATCHES = ['#1d2638', '#eef0e6', '#ec5a3b', '#1f8a7d', '#2f4b9a', '#c99a06', '#8e4ea0'];
export const FILL_SWATCHES = ['transparent', '#f7d978', '#f6c7b6', '#bfe3dc', '#c9d4f2', '#e7d3ef', '#fffdf7', '#1d2638'];
export const HIGHLIGHT_SWATCHES = ['#f5cf55', '#7fd6c9', '#f59a83', '#a8b8ff', '#c4e38a'];
export const PAGE_SWATCHES = ['#f6f1e6', '#fbfaf5', '#e3edf0', '#f3e3d3', '#18202e', '#1d3b38', '#2a1f33'];

export const TOOL_KEYS: Record<string, Tool | 'rect' | 'ellipse'> = {
  v: 'select', p: 'pen', h: 'highlighter', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', t: 'text', s: 'sticky',
};

export type BorderAlign = 'outer' | 'middle' | 'inner';
/** Offset of the stroke centerline inward from the element edge. Hitbox stays the exact element rect. */
export function borderInset(align: unknown, sw: number): number {
  return align === 'inner' ? sw / 2 : align === 'outer' ? -sw / 2 : 0;
}
