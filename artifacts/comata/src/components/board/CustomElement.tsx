import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw, Sparkles, PencilLine } from 'lucide-react';
import type { ComataElement } from '@/lib/notebook';
import { useBoard } from './board-context';
import { cn } from '@/lib/utils';
import { WIDGET_BOOTSTRAP as BOOT } from '@/widgets/bootstrap';
import { WidgetRevisionDialog } from './WidgetRevisionDialog';

const CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";

export function buildSrcDoc(html: string, toolkit = '') {
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}">${BOOT}${toolkit ? `<script>${toolkit.replace(/<\/script/gi, '<\\/script')}</script>` : ''}`;
  // Strip any author-supplied CSP/base tags so ours is authoritative.
  const clean = html.replace(/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, '').replace(/<base[^>]*>/gi, '');
  // The policy must precede EVERY author-provided token, including malformed
  // documents with scripts before <head>.
  return `<!doctype html>${head}${clean.replace(/<!doctype[^>]*>/gi, '')}`;
}

export const CustomElement = memo(function CustomElement({ el, interactive }: { el: ComataElement; interactive: boolean }) {
  const board = useBoard();
  const p = el.payload ?? {};
  const status: string = p.status ?? 'ready';
  const html: string | undefined = p.spec?.html;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [frameState, setFrameState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [frameError, setFrameError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [toolkit, setToolkit] = useState<string | null>(null);
  const legacy = !!html && Number(p.spec?.specVersion ?? 1) < 3 && /\bComata\s*[.[]/.test(html);
  useEffect(() => {
    if (!legacy) return;
    let live = true;
    import('virtual:comata-widget-runtime').then(module => { if (live) setToolkit(module.default); })
      .catch(() => { if (live) { setFrameState('error'); setFrameError('The built-in widget toolkit could not load. Please reload.'); } });
    return () => { live = false; };
  }, [legacy]);
  const srcDoc = useMemo(() => (html && (!legacy || toolkit !== null) ? buildSrcDoc(html, legacy ? toolkit! : '') : ''), [html, legacy, toolkit]);
  const own = !!board.profileId && p.generatorId === board.profileId && board.canEdit && board.canGenerate;
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !srcDoc) return;
    const notify = () => frame.contentWindow?.postMessage({ type: 'resize', w: frame.clientWidth, h: frame.clientHeight }, '*');
    const ro = new ResizeObserver(notify);
    ro.observe(frame);
    frame.addEventListener('load', notify);
    return () => { ro.disconnect(); frame.removeEventListener('load', notify); };
  }, [srcDoc, status]);

  useEffect(() => {
    if (!srcDoc) return;
    setFrameState('loading');
    setFrameError(null);
    const onMsg = (e: MessageEvent) => {
      if (!frameRef.current || e.source !== frameRef.current.contentWindow) return;
      const d = e.data;
      if (!d || d.__comata !== 1) return;
      if ((d.type === 'canvas-zoom' || d.type === 'canvas-contextmenu') && Number.isFinite(d.x) && Number.isFinite(d.y)) {
        const frame = frameRef.current;
        const r = frame.getBoundingClientRect();
        frame.dispatchEvent(new CustomEvent(d.type === 'canvas-zoom' ? 'comata:zoom' : 'comata:contextmenu', { bubbles: true, detail: {
          factor: Number.isFinite(d.factor) ? Math.max(0.5, Math.min(2, d.factor)) : 1,
          reset: d.reset === true,
          clientX: r.left + d.x * r.width / (frame.clientWidth || 1),
          clientY: r.top + d.y * r.height / (frame.clientHeight || 1),
        } }));
      }
      if (d.type === 'ready') setFrameState((s) => (s === 'error' ? s : 'ready'));
      if (d.type === 'error') { setFrameState('error'); setFrameError(String(d.message).slice(0, 300)); }
    };
    window.addEventListener('message', onMsg);
    const t = setTimeout(() => {
      setFrameState(s => {
        if (s !== 'loading') return s;
        setFrameError('This widget did not initialize. Try regenerating it.');
        return 'error';
      });
    }, 6000);
    return () => { window.removeEventListener('message', onMsg); clearTimeout(t); };
  }, [srcDoc, status]);

  const shell = cn('relative flex h-full w-full flex-col overflow-hidden rounded-xl border',
    board.dark ? 'border-white/10 bg-[#121a28]' : 'border-[#1d2638]/12 bg-[#fffdf7]');

  const promptEditor = <WidgetRevisionDialog open={editing} onOpenChange={setEditing} originalPrompt={p.prompt ?? ''}
    onSubmit={change => board.onRegenerate(el, change)} />;

  if (status === 'generating') {
    return (
      <div className={cn(shell, 'shimmer items-center justify-center p-5 text-center')} data-testid={`custom-generating-${el.id}`}>
        <Sparkles className="ink-pulse h-6 w-6 text-primary" />
        <div className="mt-2 font-display text-lg">Sketching the widget</div>
        <p className="mt-1 line-clamp-3 max-w-[90%] text-xs opacity-60">{p.pendingChange || (p.pendingRepair ? 'Repairing the current widget' : p.prompt)}</p>
      </div>
    );
  }
  if (!html) {
    return (
      <div className={cn(shell, 'items-center justify-center p-5 text-center')} data-testid={`custom-error-${el.id}`}>
        <AlertTriangle className="h-6 w-6 text-[#d9482b]" />
        <div className="mt-2 font-display text-lg">Generation failed</div>
        <p className="mt-1 max-w-[90%] text-xs opacity-70">{p.errorMessage || 'The widget could not be generated.'}</p>
        {own && interactive && !editing && (
          <div className="mt-3 flex gap-2" onPointerDown={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => board.onRegenerate(el, p.pendingChange, p.pendingRepair)} className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground" data-testid={`button-retry-${el.id}`}>
              <RefreshCw className="h-3 w-3" /> Retry
            </button>
            <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs" data-testid={`button-edit-prompt-${el.id}`}>
              <PencilLine className="h-3 w-3" /> Edit widget
            </button>
          </div>
        )}
        {own && !interactive && <p className="mt-2 text-[10px] opacity-50">Double-click to retry</p>}
        {editing && promptEditor}
      </div>
    );
  }

  return (
    <div className={shell} data-testid={`custom-element-${el.id}`}>
      <div className={cn('flex items-center gap-2 border-b px-3 py-1.5 text-xs', board.dark ? 'border-white/10' : 'border-[#1d2638]/10')}>
        <Sparkles className="h-3 w-3 text-primary" />
        <span className="min-w-0 flex-1 truncate font-semibold">{p.title || 'Widget'}</span>
        {own && interactive && (
          <button type="button" onPointerDown={e => e.stopPropagation()} onClick={() => setEditing((v) => !v)} className="inline-flex items-center gap-1 rounded px-1.5 py-1 opacity-80 hover:bg-muted hover:opacity-100" title="Edit widget" data-testid={`button-edit-widget-${el.id}`}>
            <PencilLine className="h-3.5 w-3.5" /> Edit
          </button>
        )}
      </div>
      {promptEditor}
      {status === 'error' && <div className="border-b px-3 py-2 text-xs text-destructive" role="alert">
        Update failed. The previous widget is preserved. {p.errorMessage}
        {own && interactive && <button type="button" className="ml-2 underline" onClick={() => board.onRegenerate(el, p.pendingChange, p.pendingRepair)}>Retry update</button>}
      </div>}
      <div className="relative min-h-0 flex-1">
        {srcDoc && <iframe
          ref={frameRef}
          title={p.title || 'Generated widget'}
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          referrerPolicy="no-referrer"
          className="h-full w-full border-0 bg-white"
          style={{ pointerEvents: interactive ? 'auto' : 'none' }}
        />}
        {frameState === 'loading' && <div className="shimmer absolute inset-0 bg-muted/60" />}
        {frameState === 'error' && (
          <div className="absolute inset-x-2 bottom-2 rounded-lg bg-[#1d2638] px-2.5 py-1.5 text-[11px] text-[#ffd9cc]" data-testid={`text-widget-error-${el.id}`}>
            Widget error: {frameError}
            {own && interactive && <button type="button" className="ml-2 underline" onClick={() => board.onRegenerate(el, undefined, frameError ?? 'Widget did not initialize')}>Repair widget</button>}
          </div>
        )}
      </div>
    </div>
  );
});
