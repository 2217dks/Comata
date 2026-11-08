import { borderInset } from './tools';
import { lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Code2, FunctionSquare, Sparkles, ImageOff } from 'lucide-react';
import * as Y from 'yjs';
import type { ComataElement, Peer, PeerSelection } from '@/lib/notebook';
import { bboxOf, canRotate, inkPath, isLine, pointsBounds } from '@/lib/geometry';
import { RichText } from '@/components/rich-text';
import { CustomElement } from './CustomElement';
import { anchorTextInput, applyAnchoredTextInput, applyTextDelta, clampTextOffset, type AnchoredTextInput, type TextDelta } from '@/lib/y-text-sync';
import type { CodeFocusRequest } from './board-context';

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
  onTextChange?: (id: string, edit: (text: Y.Text) => void) => void;
  onEditEnd?: (id: string) => void;
  onHeightChange?: (id: string, height: number) => void;
  text?: Y.Text | null;
  peers?: Peer[];
  onSelectionChange?: (selection: PeerSelection | null) => void;
  focusRequest?: CodeFocusRequest | null;
  onUndo?: () => void;
  onRedo?: () => void;
};

function RemoteTextOverlay({ hostRef, text, peers, style, padding }: {
  hostRef: React.RefObject<HTMLDivElement | null>;
  text: string;
  peers: Peer[];
  style: React.CSSProperties;
  padding: number;
}) {
  const mirrorRef = useRef<HTMLDivElement>(null);
  const textNodeRef = useRef<HTMLSpanElement>(null);
  const [markers, setMarkers] = useState<Array<{ key: string; color: string; name: string; left: number; top: number; height: number; rects: Array<{ left: number; top: number; width: number; height: number }> }>>([]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    const mirror = mirrorRef.current;
    const textNode = textNodeRef.current?.firstChild;
    if (!host || !mirror || !(textNode instanceof Text)) { setMarkers([]); return; }
    const hostRect = host.getBoundingClientRect();
    const scaleX = hostRect.width / host.offsetWidth || 1;
    const scaleY = hostRect.height / host.offsetHeight || 1;
    const next = peers.flatMap((peer) => {
      const selection = peer.selection;
      if (!selection || selection.kind !== 'text') return [];
      const anchor = clampTextOffset(selection.anchor, text.length);
      const head = clampTextOffset(selection.head, text.length);
      const from = Math.min(anchor, head);
      const to = Math.max(anchor, head);
      const range = document.createRange();
      range.setStart(textNode, from);
      range.setEnd(textNode, to);
      const rects = from === to ? [] : Array.from(range.getClientRects()).map((rect) => ({
        left: (rect.left - hostRect.left) / scaleX, top: (rect.top - hostRect.top) / scaleY,
        width: rect.width / scaleX, height: rect.height / scaleY,
      }));
      const caret = document.createRange();
      caret.setStart(textNode, head);
      caret.collapse(true);
      const rect = caret.getBoundingClientRect();
      const fallback = rects.at(-1);
      const left = rect.left ? (rect.left - hostRect.left) / scaleX : fallback ? fallback.left + fallback.width : 0;
      const top = rect.top ? (rect.top - hostRect.top) / scaleY : fallback?.top ?? padding;
      return [{ key: peer.clientId, color: peer.color, name: peer.name, left, top, height: Math.max(14, rect.height / scaleY || fallback?.height || Number(style.fontSize) || 16), rects }];
    });
    setMarkers(next);
  }, [hostRef, peers, text, style, padding]);

  return (
    <>
      <div
        ref={mirrorRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden opacity-0"
        style={{
          ...style, boxSizing: 'border-box', height: '100%', width: '100%', padding,
          whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', wordBreak: 'normal',
        }}
      >
        <span ref={textNodeRef}>{text || '\u200b'}</span>
      </div>
      <div className="pointer-events-none absolute inset-0 z-[2] overflow-hidden" aria-hidden="true">
        {markers.map((marker) => (
          <span key={`${marker.key}-selection`}>
            {marker.rects.map((rect, index) => <i key={index} className="absolute" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height, background: marker.color, opacity: 0.22 }} />)}
            <i className="absolute w-[2px]" style={{ left: marker.left, top: marker.top, height: marker.height, background: marker.color }}>
              <b className="absolute left-[2px] top-0 whitespace-nowrap rounded px-1 py-0.5 text-[9px] font-medium leading-none text-white" style={{ background: marker.color }}>{marker.name}</b>
            </i>
          </span>
        ))}
      </div>
    </>
  );
}

function TextBody({ el, editing, defaultInk, onTextChange, onEditEnd, onHeightChange, text: ytext, peers = [], onSelectionChange, onUndo, onRedo }: Props) {
  const p = el.payload ?? {};
  const sticky = el.kind === 'sticky';
  const ref = useRef<HTMLTextAreaElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const mirrorValue = useRef(ytext?.toString() ?? p.text ?? '');
  const localWrite = useRef(false);
  const composing = useRef(false);
  const beforeInput = useRef<AnchoredTextInput | null>(null);
  const compositionInput = useRef<AnchoredTextInput | null>(null);
  const currentText = ytext?.toString() ?? p.text ?? '';
  const remoteText = peers.filter((peer) => peer.selection?.elementId === el.id);
  if (!editing) mirrorValue.current = currentText;
  const publishSelection = (node: HTMLTextAreaElement) => {
    const backward = node.selectionDirection === 'backward';
    onSelectionChange?.({
      elementId: el.id, kind: 'text',
      anchor: backward ? node.selectionEnd : node.selectionStart,
      head: backward ? node.selectionStart : node.selectionEnd,
    });
  };
  const captureAnchors = (node: HTMLTextAreaElement): AnchoredTextInput | null => {
    if (!ytext?.doc) return null;
    return anchorTextInput(ytext, node.value, node.selectionDirection === 'backward' ? node.selectionStart : node.selectionEnd);
  };
  const applyInput = (node: HTMLTextAreaElement, before: AnchoredTextInput, after: string) => {
    if (!ytext || !onTextChange) return;
    let caret = node.selectionEnd;
    mirrorValue.current = after;
    localWrite.current = true;
    onTextChange(el.id, (target) => {
      caret = applyAnchoredTextInput(target, before, after);
    });
    localWrite.current = false;
    if (composing.current) return;
    if (node.value !== ytext.toString()) node.value = ytext.toString();
    mirrorValue.current = node.value;
    try { node.setSelectionRange(caret, caret); } catch { /* noop */ }
    publishSelection(node);
  };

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
      publishSelection(ref.current);
    }
  }, [editing]);
  useEffect(() => {
    const node = ref.current;
    if (!editing || !node || !ytext) return;
    mirrorValue.current = ytext.toString();
    if (node.value !== mirrorValue.current) node.value = mirrorValue.current;
    const observe = (event: Y.YTextEvent) => {
      if (localWrite.current) { mirrorValue.current = ytext.toString(); return; }
      if (composing.current) return;
      const start = node.selectionStart;
      const end = node.selectionEnd;
      const direction = node.selectionDirection;
      const applied = applyTextDelta(node.value, event.changes.delta as TextDelta);
      node.value = applied.value;
      mirrorValue.current = applied.value;
      try { node.setSelectionRange(applied.selection(start), applied.selection(end), direction); } catch { /* noop */ }
      publishSelection(node);
    };
    ytext.observe(observe);
    return () => ytext.unobserve(observe);
  }, [editing, ytext, el.id]);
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
        <div ref={hostRef} className="relative w-full shrink-0">
          <textarea
            ref={ref}
            defaultValue={mirrorValue.current}
            placeholder={sticky ? 'New note' : 'Text'}
            onBeforeInput={(e) => {
              const node = e.currentTarget;
              beforeInput.current = captureAnchors(node);
            }}
            onChange={(e) => {
              const node = e.currentTarget;
              if (composing.current) return;
              const previous = beforeInput.current ?? (ytext?.doc ? anchorTextInput(
                ytext, mirrorValue.current,
                node.selectionDirection === 'backward' ? node.selectionStart : node.selectionEnd,
              ) : null);
              if (previous) applyInput(node, previous, node.value);
              else mirrorValue.current = node.value;
              beforeInput.current = null;
            }}
            onCompositionStart={(e) => {
              composing.current = true;
              compositionInput.current = captureAnchors(e.currentTarget);
            }}
            onCompositionEnd={(e) => {
              composing.current = false;
              const node = e.currentTarget;
              const base = compositionInput.current;
              compositionInput.current = null;
              beforeInput.current = null;
              if (base) applyInput(node, base, node.value);
            }}
            onSelect={(e) => publishSelection(e.currentTarget)}
            onKeyUp={(e) => publishSelection(e.currentTarget)}
            onMouseUp={(e) => publishSelection(e.currentTarget)}
            onFocus={(e) => publishSelection(e.currentTarget)}
            onBlur={() => { onSelectionChange?.(null); onEditEnd?.(el.id); }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
                e.preventDefault();
                if (e.shiftKey) onRedo?.();
                else onUndo?.();
                return;
              }
              if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'y') {
                e.preventDefault();
                onRedo?.();
                return;
              }
              if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="relative z-[1] w-full shrink-0 resize-none overflow-hidden border-0 bg-transparent p-0 outline-none placeholder:opacity-40"
            style={{ ...style, pointerEvents: 'auto', caretColor: '#ec5a3b' }}
            data-testid={`input-text-${el.id}`}
          />
          <RemoteTextOverlay hostRef={hostRef} text={currentText} peers={remoteText} style={style} padding={0} />
        </div>
      ) : (
        <div ref={hostRef} className="relative w-full whitespace-pre-wrap break-words [overflow-wrap:anywhere]" style={style}>
          <div ref={textRef} className="min-h-full w-full">
            {p.text ? <RichText text={p.text} /> : <span style={{ opacity: 0.35 }}>{sticky ? 'New note' : 'Text'}</span>}
          </div>
          <RemoteTextOverlay hostRef={hostRef} text={currentText} peers={remoteText} style={style} padding={0} />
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
      body = thumb ? <Placeholder el={el} /> : <CodeElement el={el} interactive={interactive} focusRequest={props.focusRequest} />;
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
