import { Bold, Italic, AlignLeft, AlignCenter, AlignRight, AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, Square, Circle } from 'lucide-react';
import type { ComataElement } from '@/lib/notebook';
import { isLine } from '@/lib/geometry';
import { INK_SWATCHES, FILL_SWATCHES, HIGHLIGHT_SWATCHES, type BorderAlign, type Tool, type ToolDefaults } from './tools';
import { cn } from '@/lib/utils';

type Props = {
  selection: ComataElement[];
  tool: Tool;
  defaults: ToolDefaults;
  setDefaults: (fn: (d: ToolDefaults) => ToolDefaults) => void;
  applyPayload: (fn: (el: ComataElement) => Record<string, unknown> | null) => void;
  defaultInk: string;
};

function Swatches({ colors, value, onPick, label, testId }: { colors: string[]; value: string | null | undefined; onPick: (c: string) => void; label: string; testId: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="mr-0.5 text-[10px] uppercase tracking-[.16em] text-[#1d2638]/50">{label}</span>
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onPick(c)}
          className={cn('h-5 w-5 rounded-full border border-[#1d2638]/15 transition-transform hover:scale-110', value === c && 'ring-2 ring-[#ec5a3b] ring-offset-1 ring-offset-[#fbf6ea]')}
          style={{ background: c === 'transparent' ? 'repeating-conic-gradient(#ddd 0 25%, #fff 0 50%) 50% / 8px 8px' : c }}
          title={c}
          data-testid={`${testId}-${c.replace('#', '')}`}
        />
      ))}
    </div>
  );
}

function Seg({ children }: { children: React.ReactNode }) {
  return <div className="flex items-center gap-0.5 rounded-lg bg-[#1d2638]/[.05] p-0.5">{children}</div>;
}
function SegBtn({ active, onClick, children, testId }: { active?: boolean; onClick: () => void; children: React.ReactNode; testId: string }) {
  return (
    <button type="button" onClick={onClick} className={cn('grid h-6 w-6 place-items-center rounded-md transition-colors', active ? 'bg-[#1d2638] text-[#fbf6ea]' : 'hover:bg-[#1d2638]/10')} data-testid={testId}>
      {children}
    </button>
  );
}

function Width({ value, onChange, max = 24 }: { value: number; onChange: (n: number) => void; max?: number }) {
  return (
    <label className="flex items-center gap-1.5 text-[10px] uppercase tracking-[.16em] text-[#1d2638]/50">
      width
      <input type="range" min={0} max={max} step={1} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-20 accent-[#ec5a3b]" data-testid="slider-stroke-width" />
      <span className="w-5 font-mono normal-case text-[#1d2638]">{value}</span>
    </label>
  );
}

const ALIGN_OPTS: { id: BorderAlign; label: string; title: string }[] = [
  { id: 'inner', label: 'In', title: 'Border inside the edge' },
  { id: 'middle', label: 'Mid', title: 'Border centered on the edge' },
  { id: 'outer', label: 'Out', title: 'Border outside the edge' },
];
function AlignSeg({ value, onPick, prefix }: { value: BorderAlign; onPick: (a: BorderAlign) => void; prefix: string }) {
  return (
    <Seg>
      {ALIGN_OPTS.map((o) => (
        <SegBtn key={o.id} active={value === o.id} onClick={() => onPick(o.id)} testId={`button-${prefix}-border-${o.id}`}>
          <span title={o.title} className="px-0.5 text-[10px] font-semibold uppercase tracking-wide">{o.label}</span>
        </SegBtn>
      ))}
    </Seg>
  );
}

export function PropertiesBar({ selection, tool, defaults, setDefaults, applyPayload, defaultInk }: Props) {
  const has = (pred: (e: ComataElement) => boolean) => selection.some(pred);
  const first = selection[0]?.payload ?? {};

  if (selection.length) {
    const textish = has((e) => e.kind === 'text' || e.kind === 'sticky');
    const strokeish = has((e) => e.kind === 'shape' || e.kind === 'ink');
    const fillish = has((e) => (e.kind === 'shape' && !isLine(e)) || e.kind === 'sticky' || e.kind === 'text');
    const shapes = selection.filter((e) => e.kind === 'shape' && !isLine(e));
    const image = selection.length === 1 && selection[0].kind === 'image' ? selection[0] : null;
    if (!textish && !strokeish && !fillish && !image) return null;
    return (
      <Bar>
        {(strokeish || textish) && (
          <Swatches label="ink" colors={INK_SWATCHES} value={first.color ?? defaultInk} onPick={(c) => applyPayload((e) => (['shape', 'ink', 'text', 'sticky'].includes(e.kind) ? { color: c } : null))} testId="swatch-color" />
        )}
        {fillish && (
          <Swatches label="fill" colors={FILL_SWATCHES} value={first.fill} onPick={(c) => applyPayload((e) => ((e.kind === 'shape' && !isLine(e)) || e.kind === 'sticky' || e.kind === 'text' ? { fill: c } : null))} testId="swatch-fill" />
        )}
        {strokeish && (
          <Width value={Number(first.strokeWidth ?? 3)} max={has((e) => e.kind === 'ink') ? 40 : 24} onChange={(n) => applyPayload((e) => (e.kind === 'shape' || e.kind === 'ink' ? { strokeWidth: n } : null))} />
        )}
        {shapes.length > 0 && (
          <Seg>
            <SegBtn active={shapes[0].payload?.shape === 'rect'} onClick={() => applyPayload((e) => (e.kind === 'shape' && !isLine(e) ? { shape: 'rect' } : null))} testId="button-shape-rect"><Square className="h-3.5 w-3.5" /></SegBtn>
            <SegBtn active={shapes[0].payload?.shape === 'ellipse'} onClick={() => applyPayload((e) => (e.kind === 'shape' && !isLine(e) ? { shape: 'ellipse' } : null))} testId="button-shape-ellipse"><Circle className="h-3.5 w-3.5" /></SegBtn>
          </Seg>
        )}
        {shapes.length > 0 && (
          <AlignSeg value={shapes[0].payload?.borderAlign ?? 'middle'} onPick={(a) => applyPayload((e) => (e.kind === 'shape' && !isLine(e) ? { borderAlign: a } : null))} prefix="sel" />
        )}
        {textish && <TextControls p={first} onPatch={(patch) => applyPayload((e) => (e.kind === 'text' || e.kind === 'sticky' ? patch : null))} />}
        {image && (
          <input
            value={image.payload?.caption ?? ''}
            onChange={(e) => applyPayload(() => ({ caption: e.target.value }))}
            placeholder="Caption"
            className="h-7 w-48 rounded-md border border-[#1d2638]/15 bg-transparent px-2 text-xs outline-none focus:border-[#ec5a3b]"
            data-testid="input-image-caption"
          />
        )}
      </Bar>
    );
  }

  // Tool defaults mode
  if (tool === 'pen') {
    return (
      <Bar label="Pen defaults">
        <Swatches label="ink" colors={INK_SWATCHES} value={defaults.pen.color ?? defaultInk} onPick={(c) => setDefaults((d) => ({ ...d, pen: { ...d.pen, color: c } }))} testId="default-pen-color" />
        <Width value={defaults.pen.strokeWidth} max={30} onChange={(n) => setDefaults((d) => ({ ...d, pen: { ...d.pen, strokeWidth: Math.max(1, n) } }))} />
      </Bar>
    );
  }
  if (tool === 'highlighter') {
    return (
      <Bar label="Highlighter defaults">
        <Swatches label="ink" colors={HIGHLIGHT_SWATCHES} value={defaults.highlighter.color} onPick={(c) => setDefaults((d) => ({ ...d, highlighter: { ...d.highlighter, color: c } }))} testId="default-hl-color" />
        <Width value={defaults.highlighter.strokeWidth} max={48} onChange={(n) => setDefaults((d) => ({ ...d, highlighter: { ...d.highlighter, strokeWidth: Math.max(4, n) } }))} />
      </Bar>
    );
  }
  if (tool === 'shape') {
    return (
      <Bar label="Shape defaults">
        <Swatches label="border" colors={INK_SWATCHES} value={defaults.shape.color ?? defaultInk} onPick={(c) => setDefaults((d) => ({ ...d, shape: { ...d.shape, color: c } }))} testId="default-shape-color" />
        <Swatches label="fill" colors={FILL_SWATCHES} value={defaults.shape.fill} onPick={(c) => setDefaults((d) => ({ ...d, shape: { ...d.shape, fill: c } }))} testId="default-shape-fill" />
        <Width value={defaults.shape.strokeWidth} onChange={(n) => setDefaults((d) => ({ ...d, shape: { ...d.shape, strokeWidth: n } }))} />
        <AlignSeg value={defaults.shape.borderAlign} onPick={(a) => setDefaults((d) => ({ ...d, shape: { ...d.shape, borderAlign: a } }))} prefix="default" />
      </Bar>
    );
  }
  if (tool === 'line' || tool === 'arrow') {
    return (
      <Bar label="Line defaults">
        <Swatches label="ink" colors={INK_SWATCHES} value={defaults.line.color ?? defaultInk} onPick={(c) => setDefaults((d) => ({ ...d, line: { ...d.line, color: c } }))} testId="default-line-color" />
        <Width value={defaults.line.strokeWidth} onChange={(n) => setDefaults((d) => ({ ...d, line: { ...d.line, strokeWidth: Math.max(1, n) } }))} />
      </Bar>
    );
  }
  if (tool === 'text') {
    return (
      <Bar label="Text defaults">
        <Swatches label="ink" colors={INK_SWATCHES} value={defaults.text.color ?? defaultInk} onPick={(c) => setDefaults((d) => ({ ...d, text: { ...d.text, color: c } }))} testId="default-text-color" />
        <TextControls p={defaults.text} onPatch={(patch) => setDefaults((d) => ({ ...d, text: { ...d.text, ...(patch as object) } }))} noValign />
      </Bar>
    );
  }
  if (tool === 'sticky') {
    return (
      <Bar label="Sticky defaults">
        <Swatches label="paper" colors={FILL_SWATCHES.filter((c) => c !== 'transparent')} value={defaults.sticky.fill} onPick={(c) => setDefaults((d) => ({ ...d, sticky: { ...d.sticky, fill: c } }))} testId="default-sticky-fill" />
      </Bar>
    );
  }
  return null;
}

function TextControls({ p, onPatch, noValign }: { p: Record<string, any>; onPatch: (patch: Record<string, unknown>) => void; noValign?: boolean }) {
  const size = Number(p.fontSize ?? 28);
  return (
    <>
      <select value={size} onChange={(e) => onPatch({ fontSize: Number(e.target.value) })} className="h-7 rounded-md border border-[#1d2638]/15 bg-transparent px-1 font-mono text-xs" data-testid="select-font-size">
        {[14, 18, 22, 28, 36, 48, 64, 88, 120].map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
      <Seg>
        <SegBtn active={!!p.bold} onClick={() => onPatch({ bold: !p.bold })} testId="button-bold"><Bold className="h-3.5 w-3.5" /></SegBtn>
        <SegBtn active={!!p.italic} onClick={() => onPatch({ italic: !p.italic })} testId="button-italic"><Italic className="h-3.5 w-3.5" /></SegBtn>
      </Seg>
      <Seg>
        <SegBtn active={(p.align ?? 'left') === 'left'} onClick={() => onPatch({ align: 'left' })} testId="button-align-left"><AlignLeft className="h-3.5 w-3.5" /></SegBtn>
        <SegBtn active={p.align === 'center'} onClick={() => onPatch({ align: 'center' })} testId="button-align-center"><AlignCenter className="h-3.5 w-3.5" /></SegBtn>
        <SegBtn active={p.align === 'right'} onClick={() => onPatch({ align: 'right' })} testId="button-align-right"><AlignRight className="h-3.5 w-3.5" /></SegBtn>
      </Seg>
      {!noValign && (
        <Seg>
          <SegBtn active={(p.verticalAlign ?? 'top') === 'top'} onClick={() => onPatch({ verticalAlign: 'top' })} testId="button-valign-top"><AlignVerticalJustifyStart className="h-3.5 w-3.5" /></SegBtn>
          <SegBtn active={p.verticalAlign === 'middle'} onClick={() => onPatch({ verticalAlign: 'middle' })} testId="button-valign-middle"><AlignVerticalJustifyCenter className="h-3.5 w-3.5" /></SegBtn>
          <SegBtn active={p.verticalAlign === 'bottom'} onClick={() => onPatch({ verticalAlign: 'bottom' })} testId="button-valign-bottom"><AlignVerticalJustifyEnd className="h-3.5 w-3.5" /></SegBtn>
        </Seg>
      )}
    </>
  );
}

function Bar({ children, label }: { children: React.ReactNode; label?: string }) {
  return (
    <div className="pointer-events-auto flex max-w-[calc(100vw-2rem)] flex-wrap items-center gap-3 rounded-xl border border-[#1d2638]/10 bg-[#fbf6ea]/95 px-3 py-1.5 text-[#1d2638] shadow-[0_12px_30px_-18px_rgba(29,38,56,.5)] backdrop-blur rise" data-testid="properties-bar">
      {label && <span className="font-display text-xs italic text-[#1d2638]/60">{label}</span>}
      {children}
    </div>
  );
}
