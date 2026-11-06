import { borderInset } from './tools';
import { lazy, memo, Suspense, useEffect, useLayoutEffect, useRef } from 'react';
import { Code2, FunctionSquare, Sparkles, ImageOff } from 'lucide-react';
import type { ComataElement } from '@/lib/notebook';
import { bboxOf, canRotate, inkPath, isLine, pointsBounds } from '@/lib/geometry';
import { RichText } from '@/components/rich-text';
import { CustomElement } from './CustomElement';

const CodeElement = lazy(() => import('./CodeElement').then(m => ({ default: m.CodeElement })));
const MathElement = lazy(() => import('./MathElement').then(m => ({ default: m.MathElement })));

export const STICKY_FILL = '#f7d978';

type Props = {
  el: ComataElement;
  rank: number;
  interactive?: boolean;
  editing?: boolean;
  thumb?: boolean;
  hidden?: boolean;
  defaultInk: string;
  onTextChange?: (id: string, text: string) => void;
  onEditEnd?: (id: string) => void;
  onHeightChange?: (id: string, height: number) => void;
};

function TextBody({ el, editing, defaultInk, onTextChange, onEditEnd, onHeightChange }: Props) {
  const p = el.payload ?? {};
  const sticky = el.kind === 'sticky';
  const ref = useRef<HTMLTextAreaElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = editing ? ref.current : textRef.current;
    if (!node) return;
    const pad = sticky ? 36 : 8;
    if (editing) node.style.height = '0px';
    const height = Math.ceil(node.scrollHeight + pad);
    if (editing) node.style.height = `${Math.max(el.h - pad, height - pad)}px`;
    if (height > el.h + 1) onHeightChange?.(el.id, height);
  }, [editing, el.w, el.h, p.text, p.fontSize, p.bold, p.italic, onHeightChange, sticky, el.id]);
  useEffect(() => {
    if (editing && ref.current) {
      ref.current.focus();
      const n = ref.current.value.length;
      ref.current.setSelectionRange(n, n);
    }
  }, [editing]);
  const color = p.color ?? (sticky ? '#2b2414' : defaultInk);
  const style: React.CSSProperties = {
    color,
    fontSize: p.fontSize ?? (sticky ? 22 : 28),
    fontWeight: p.bold ? 700 : 400,
    fontStyle: p.italic ? 'italic' : 'normal',
    textAlign: (p.align ?? 'left') as React.CSSProperties['textAlign'],
    lineHeight: 1.3,
    fontFamily: sticky ? "'Caveat', cursive" : 'var(--app-font-sans)',
  };
  const vAlign = p.verticalAlign === 'middle' ? 'center' : p.verticalAlign === 'bottom' ? 'flex-end' : 'flex-start';
  const fill = sticky ? (p.fill ?? STICKY_FILL) : p.fill && p.fill !== 'transparent' ? p.fill : undefined;
  return (
    <div
      className="flex min-h-full w-full overflow-visible"
      style={{
        background: fill,
        padding: sticky ? 18 : 4,
        alignItems: vAlign,
        borderRadius: sticky ? 4 : 2,
        boxShadow: sticky ? '0 1px 0 rgba(0,0,0,.06), 0 14px 26px -16px rgba(60,40,0,.55)' : undefined,
        ...(sticky ? { fontSize: (style.fontSize as number) * 1.15 } : {}),
      }}
    >
      {editing ? (
        <textarea
          ref={ref}
          value={p.text ?? ''}
          placeholder={sticky ? 'New note' : 'Text'}
          onChange={(e) => onTextChange?.(el.id, e.target.value)}
          onBlur={() => onEditEnd?.(el.id)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          className="w-full shrink-0 resize-none overflow-hidden border-0 bg-transparent p-0 outline-none placeholder:opacity-40"
          style={{ ...style, pointerEvents: 'auto', caretColor: '#ec5a3b' }}
          data-testid={`input-text-${el.id}`}
        />
      ) : (
        <div ref={textRef} className="w-full whitespace-pre-wrap break-words [overflow-wrap:anywhere]" style={style}>
          {p.text ? <RichText text={p.text} /> : <span style={{ opacity: 0.35 }}>{sticky ? 'New note' : 'Text'}</span>}
        </div>
      )}
    </div>
  );
}

function ShapeBody({ el, defaultInk }: { el: ComataElement; defaultInk: string }) {
  const p = el.payload ?? {};
  const b = bboxOf(el);
  const sw = Number(p.strokeWidth ?? 3);
  const stroke = p.color ?? defaultInk;
  const fill = p.fill && p.fill !== 'transparent' ? p.fill : 'none';
  if (isLine(el)) {
    const x1 = el.x - b.x, y1 = el.y - b.y, x2 = x1 + el.w, y2 = y1 + el.h;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const hl = Math.max(12, sw * 4);
    const head = p.shape === 'arrow'
      ? `M ${x2 - hl * Math.cos(ang - 0.45)} ${y2 - hl * Math.sin(ang - 0.45)} L ${x2} ${y2} L ${x2 - hl * Math.cos(ang + 0.45)} ${y2 - hl * Math.sin(ang + 0.45)}`
      : '';
    return (
      <svg width={b.w} height={b.h} style={{ overflow: 'visible', position: 'absolute', inset: 0 }}>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
        {head && <path d={head} fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />}
      </svg>
    );
  }
  const inset = borderInset(p.borderAlign ?? 'middle', sw);
  return (
    <svg width={b.w} height={b.h} style={{ overflow: 'visible', position: 'absolute', inset: 0 }}>
      {p.shape === 'ellipse' ? (
        <ellipse cx={b.w / 2} cy={b.h / 2} rx={Math.max(0, b.w / 2 - inset)} ry={Math.max(0, b.h / 2 - inset)} data-border-align={p.borderAlign ?? 'middle'} fill={fill} stroke={sw > 0 ? stroke : 'none'} strokeWidth={sw} />
      ) : (
        <rect x={inset} y={inset} width={Math.max(0, b.w - 2 * inset)} height={Math.max(0, b.h - 2 * inset)} rx={Math.max(0, 6 - inset)} fill={fill} stroke={sw > 0 ? stroke : 'none'} strokeWidth={sw} />
      )}
    </svg>
  );
}

function InkBody({ el, defaultInk }: { el: ComataElement; defaultInk: string }) {
  const p = el.payload ?? {};
  const pts: number[] = Array.isArray(p.points) ? p.points : [];
  const sw = Number(p.strokeWidth ?? 4);
  const pb = pointsBounds(pts);
  const pad = sw / 2;
  const b = bboxOf(el);
  return (
    <svg
      width={b.w}
      height={b.h}
      viewBox={`${pb.x - pad} ${pb.y - pad} ${pb.w + sw} ${pb.h + sw}`}
      preserveAspectRatio="none"
      style={{ overflow: 'visible', position: 'absolute', inset: 0 }}
    >
      <path
        d={inkPath(pts)}
        fill="none"
        stroke={p.color ?? defaultInk}
        strokeOpacity={p.opacity ?? 1}
        strokeWidth={sw}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function ImageBody({ el }: { el: ComataElement }) {
  const p = el.payload ?? {};
  return (
    <figure className="flex h-full w-full flex-col overflow-hidden rounded-md">
      {p.src ? (
        <img src={p.src} alt={p.caption || ''} draggable={false} className="min-h-0 w-full flex-1 object-contain" />
      ) : (
        <div className="grid flex-1 place-items-center bg-muted/50 text-muted-foreground"><ImageOff className="h-6 w-6" /></div>
      )}
      {p.caption && <figcaption className="px-1 pt-1 text-center text-xs opacity-70">{p.caption}</figcaption>}
    </figure>
  );
}

function Placeholder({ el }: { el: ComataElement }) {
  const Icon = el.kind === 'code' ? Code2 : el.kind === 'math' ? FunctionSquare : Sparkles;
  return (
    <div className="flex h-full w-full items-center justify-center rounded-lg border border-black/10 bg-[#fffdf7]">
      <Icon className="h-1/3 w-1/3 text-[#1d2638]/30" />
    </div>
  );
}

export const ElementView = memo(function ElementView(props: Props) {
  const { el, rank, interactive = false, thumb = false, hidden } = props;
  const b = bboxOf(el);
  let body: React.ReactNode;
  switch (el.kind) {
    case 'text':
    case 'sticky':
      body = <TextBody {...props} />;
      break;
    case 'shape':
      body = <ShapeBody el={el} defaultInk={props.defaultInk} />;
      break;
    case 'ink':
      body = <InkBody el={el} defaultInk={props.defaultInk} />;
      break;
    case 'image':
      body = <ImageBody el={el} />;
      break;
    case 'code':
      body = thumb ? <Placeholder el={el} /> : <CodeElement el={el} interactive={interactive} />;
      break;
    case 'math':
      body = thumb ? <Placeholder el={el} /> : <MathElement el={el} interactive={interactive} />;
      break;
    case 'custom':
      body = thumb ? <Placeholder el={el} /> : <CustomElement el={el} interactive={interactive} />;
      break;
    default:
      body = null;
  }
  return (
    <div
      data-element-id={el.id}
      style={{
        position: 'absolute',
        left: b.x,
        top: b.y,
        width: b.w,
        height: b.h,
        zIndex: rank,
        transform: canRotate(el) && el.rotation && !isLine(el) ? `rotate(${el.rotation}deg)` : undefined,
        pointerEvents: interactive || props.editing ? 'auto' : 'none',
        visibility: hidden ? 'hidden' : undefined,
      }}
    >
      <Suspense fallback={<Placeholder el={el} />}>{body}</Suspense>
    </div>
  );
});
