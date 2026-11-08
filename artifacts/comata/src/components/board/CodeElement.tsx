import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { Annotation, Transaction } from '@uiw/react-codemirror';
import { codeLanguage as langExt, lightTheme, darkTheme } from '@/lib/code-editor';
import { Play, Loader2, Minus, Plus, X, Lock } from 'lucide-react';
import { useListRuns } from './use-runtimes';
import { useRunCode } from '@workspace/api-client-react';
import type { RunResult } from '@workspace/api-client-react';
import type { ComataElement } from '@/lib/notebook';
import { useBoard, LANGUAGES, extFor } from './board-context';
import { runLock, useRunLock } from '@/lib/run-lock';
import { errorMessage, errorStatus, retryAfterSeconds } from '@/lib/api-errors';
import { cn } from '@/lib/utils';
import type { Peer } from '@/lib/notebook';
import * as Y from 'yjs';
import type { CodeFocusRequest } from './board-context';
import { anchorTextInput, applyAnchoredTextInput, diffText, type AnchoredTextInput } from '@/lib/y-text-sync';
import {
  clampOutputHeight, defaultOutputHeight, effectiveElementScale, outputHeightAfterDrag, outputHeightAfterKey,
  outputSplitStorageKey, parseStoredOutputHeight,
} from '@/lib/code-split';

type Props = { el: ComataElement; interactive: boolean; focusRequest?: CodeFocusRequest | null };
const remoteYTextChange = Annotation.define<boolean>();

class PeerCaret extends WidgetType {
  constructor(readonly name: string, readonly color: string) { super(); }
  toDOM() {
    const caret = document.createElement('span');
    caret.setAttribute('aria-hidden', 'true');
    caret.style.cssText = `position:relative;display:inline-block;height:1.35em;border-left:2px solid ${this.color};pointer-events:none;vertical-align:text-bottom`;
    const label = document.createElement('span');
    label.textContent = this.name;
    label.style.cssText = `position:absolute;left:1px;top:-1.1em;white-space:nowrap;border-radius:3px;padding:1px 4px;background:${this.color};color:white;font:9px/1.2 sans-serif`;
    caret.append(label);
    return caret;
  }
  eq(other: PeerCaret) { return this.name === other.name && this.color === other.color; }
}

function remoteSelectionExtension(peers: Peer[], elementId: string) {
  const relevant = peers.filter((peer) => peer.selection?.elementId === elementId && peer.selection.kind === 'code');
  return ViewPlugin.fromClass(class {
    decorations: ReturnType<typeof Decoration.set>;
    constructor(readonly view: EditorView) { this.decorations = this.build(); }
    build() {
      const ranges: Array<ReturnType<ReturnType<typeof Decoration.mark>["range"]>> = [];
      const length = this.view.state.doc.length;
      for (const peer of relevant) {
        const selection = peer.selection!;
        const anchor = Math.max(0, Math.min(length, selection.anchor));
        const head = Math.max(0, Math.min(length, selection.head));
        const from = Math.min(anchor, head);
        const to = Math.max(anchor, head);
        if (from !== to) ranges.push(Decoration.mark({ attributes: { style: `background-color:${peer.color}35` } }).range(from, to));
        ranges.push(Decoration.widget({ widget: new PeerCaret(peer.name, peer.color), side: 1 }).range(head));
      }
      return Decoration.set(ranges, true);
    }
    update(update: { docChanged: boolean; viewportChanged: boolean }) {
      if (update.docChanged || update.viewportChanged) this.decorations = this.build();
    }
  }, { decorations: (value) => value.decorations });
}

function deltaChanges(delta: Array<{ retain?: number; delete?: number; insert?: string | object }>) {
  const changes: Array<{ from: number; to: number; insert: string }> = [];
  let index = 0;
  let pendingFrom: number | null = null;
  let pendingTo = 0;
  let inserted = '';
  const flush = () => {
    if (pendingFrom !== null) changes.push({ from: pendingFrom, to: pendingTo, insert: inserted });
    pendingFrom = null; pendingTo = index; inserted = '';
  };
  for (const op of delta) {
    if (typeof op.retain === 'number') { flush(); index += op.retain; continue; }
    if (typeof op.delete === 'number') {
      if (pendingFrom === null) { pendingFrom = index; pendingTo = index; }
      index += op.delete;
      pendingTo = index;
      continue;
    }
    if (typeof op.insert === 'string') {
      if (pendingFrom === null) { pendingFrom = index; pendingTo = index; }
      inserted += op.insert;
    }
  }
  flush();
  return changes;
}

export const CodeElement = memo(function CodeElement({ el, interactive, focusRequest }: Props) {
  const board = useBoard();
  const p = el.payload ?? {};
  const source: string = p.source ?? '';
  const language: string = p.language ?? 'python';
  const filename: string = p.filename ?? `main.${extFor(language)}`;
  // strictly local, never persisted
  const [stdin, setStdin] = useState('');
  const [activeTab, setActiveTab] = useState<'input' | 'output' | 'error'>('output');
  const [result, setResult] = useState<RunResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [editorReady, setEditorReady] = useState(false);
  const [bottomHeight, setBottomHeight] = useState<number | null>(() => {
    try { return parseStoredOutputHeight(localStorage.getItem(outputSplitStorageKey(el.id))); }
    catch { return null; }
  });
  const [contentHeight, setContentHeight] = useState(0);
  const viewRef = useRef<EditorView | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const disabledRef = useRef<HTMLDivElement>(null);
  const dividerRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const stdinRef = useRef<HTMLTextAreaElement>(null);
  const splitDrag = useRef<{ pointerId: number; startY: number; startHeight: number; currentHeight: number; scale: number } | null>(null);
  const handledFocusToken = useRef<number | null>(null);
  const writingText = useRef(false);
  const composition = useRef<AnchoredTextInput | null>(null);
  const compositionTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const peersRef = useRef<Peer[]>(board.peers);
  peersRef.current = board.peers;
  const { runningId, cooldown } = useRunLock();
  const runtimes = useListRuns(board.signedIn && !board.demo);
  const runCode = useRunCode();

  const editable = interactive && board.canEdit && !board.presenting;
  const busy = runningId === el.id;
  const effectiveBottomHeight = clampOutputHeight(
    bottomHeight ?? defaultOutputHeight(contentHeight),
    contentHeight,
  );
  const ytext = board.getText(el.id, 'source');
  const peerKey = board.peers.map((peer) => {
    const selection = peer.selection;
    return selection?.elementId === el.id && selection.kind === 'code'
      ? `${peer.clientId}:${selection.anchor}:${selection.head}:${peer.color}:${peer.name}`
      : '';
  }).filter(Boolean).join('|');
  const onEditorUpdate = useMemo(() => EditorView.updateListener.of((update) => {
    if (update.docChanged && !composition.current && !update.transactions.some((transaction) => transaction.annotation(remoteYTextChange))) {
      const ops: Array<{ from: number; to: number; insert: string }> = [];
      update.changes.iterChanges((from, to, _newFrom, _newTo, inserted) => {
        ops.push({ from, to, insert: inserted.toString() });
      });
      if (ops.length) {
        writingText.current = true;
        board.editText(el.id, 'source', (text) => {
          for (const op of [...ops].reverse()) {
            if (op.to > op.from) text.delete(op.from, op.to - op.from);
            if (op.insert) text.insert(op.from, op.insert);
          }
        });
        writingText.current = false;
      }
    }
    const selection = update.view.state.selection.main;
    if (!composition.current && (update.selectionSet || update.docChanged)) {
      board.setSelectionPresence(editable && update.view.hasFocus
        ? { elementId: el.id, anchor: selection.anchor, head: selection.head, kind: 'code' }
        : null);
    }
  }), [board.editText, board.setSelectionPresence, editable, el.id]);
  const extensions = useMemo(
    () => [langExt(language), board.dark ? darkTheme : lightTheme, EditorView.lineWrapping, onEditorUpdate, remoteSelectionExtension(board.peers, el.id)],
    [language, board.dark, board.peers, peerKey, onEditorUpdate, el.id],
  );

  useEffect(() => {
    const text = ytext;
    const view = viewRef.current;
    if (!editorReady || !text || !view) return;
    const sync = (event?: Y.YTextEvent) => {
      if (writingText.current || composition.current) return;
      const changes = event ? deltaChanges(event.changes.delta as Array<{ retain?: number; delete?: number; insert?: string | object }>) : [];
      if (!event && view.state.doc.toString() !== text.toString()) {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: text.toString() },
          annotations: [remoteYTextChange.of(true), Transaction.addToHistory.of(false)],
        });
      } else if (changes.length) {
        view.dispatch({ changes, annotations: [remoteYTextChange.of(true), Transaction.addToHistory.of(false)] });
      }
    };
    sync();
    text.observe(sync);
    return () => text.unobserve(sync);
  }, [editorReady, ytext, el.id]);

  useEffect(() => () => {
    clearTimeout(compositionTimer.current);
    viewRef.current = null;
  }, [el.id]);
  const publishEditorSelection = () => {
    const view = viewRef.current;
    if (!view || !editable || !view.hasFocus) return;
    const selection = view.state.selection.main;
    board.setSelectionPresence({ elementId: el.id, anchor: selection.anchor, head: selection.head, kind: 'code' });
  };
  const startComposition = (event: React.CompositionEvent<HTMLDivElement>) => {
    const view = viewRef.current;
    if (!editable || !ytext || !view?.contentDOM.contains(event.target as Node)) return;
    clearTimeout(compositionTimer.current);
    composition.current = anchorTextInput(ytext, view.state.doc.toString(), view.state.selection.main.head);
  };
  const endComposition = () => {
    if (!composition.current) return;
    // CodeMirror processes the final native input before this task runs.
    compositionTimer.current = setTimeout(() => {
      const base = composition.current;
      const view = viewRef.current;
      if (!base || !view || !ytext) { composition.current = null; return; }
      const composed = view.state.doc.toString();
      let caret = view.state.selection.main.head;
      writingText.current = true;
      try {
        board.editText(el.id, 'source', (text) => {
          caret = applyAnchoredTextInput(text, base, composed);
        });
      } finally {
        writingText.current = false;
        composition.current = null;
      }
      // Remote deltas were deferred while the native composition owned the DOM.
      const merged = diffText(view.state.doc.toString(), ytext.toString());
      if (merged.from !== merged.to || merged.insert) {
        view.dispatch({
          changes: merged,
          selection: { anchor: caret },
          annotations: [remoteYTextChange.of(true), Transaction.addToHistory.of(false)],
        });
      }
      publishEditorSelection();
    }, 0);
  };

  let disabledReason: string | null = board.runBlockedReason;
  if (!disabledReason && !LANGUAGES.some(l => l.id === language)) {
    disabledReason = 'This language is no longer supported. Choose a supported language.';
  }
  if (!disabledReason && runtimes.data && !runtimes.data.available) {
    disabledReason = runtimes.data.message || 'The code runner is not configured on this server.';
  }
  if (!disabledReason && runtimes.data?.available && runtimes.data.runtimes.length &&
      !runtimes.data.runtimes.some((r) => r.language === language)) {
    disabledReason = `No ${language} runtime is installed on the runner.`;
  }
  if (!disabledReason && runningId && !busy) disabledReason = 'Another run is in progress.';
  if (!disabledReason && cooldown > 0) disabledReason = `Rate limited. Try again in ${cooldown}s.`;

  const measureContentHeight = () => {
    const root = rootRef.current;
    if (!root) return 0;
    return Math.max(0, root.clientHeight -
      (headerRef.current?.offsetHeight ?? 0) -
      (disabledRef.current?.offsetHeight ?? 0) -
      (dividerRef.current?.offsetHeight ?? 0) -
      (tabsRef.current?.offsetHeight ?? 0));
  };
  const persistBottomHeight = (height: number) => {
    const clamped = clampOutputHeight(height, measureContentHeight());
    setBottomHeight(clamped);
    try { localStorage.setItem(outputSplitStorageKey(el.id), String(Math.round(clamped))); }
    catch { /* Local storage can be disabled or full. */ }
  };
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const update = () => {
      const next = measureContentHeight();
      setContentHeight((current) => Math.abs(current - next) < 1 ? current : next);
    };
    update();
    const observer = new ResizeObserver(update);
    [root, headerRef.current, disabledRef.current, dividerRef.current, tabsRef.current]
      .forEach((node) => { if (node) observer.observe(node); });
    return () => observer.disconnect();
  }, [el.id, editable, disabledReason]);

  const onSplitPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!editable || event.button !== 0) return;
    event.preventDefault();
    const root = rootRef.current;
    if (!root) return;
    const available = measureContentHeight();
    const rect = root.getBoundingClientRect();
    const effectiveScale = effectiveElementScale(rect.height, root.offsetHeight);
    splitDrag.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: clampOutputHeight(bottomHeight ?? defaultOutputHeight(available), available),
      currentHeight: clampOutputHeight(bottomHeight ?? defaultOutputHeight(available), available),
      scale: effectiveScale,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onSplitPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = splitDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    drag.currentHeight = outputHeightAfterDrag(drag.startHeight, event.clientY - drag.startY, drag.scale, measureContentHeight());
    setBottomHeight(drag.currentHeight);
  };
  const finishSplitDrag = (event: React.PointerEvent<HTMLDivElement>, save: boolean) => {
    const drag = splitDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (save) {
      persistBottomHeight(drag.currentHeight);
      viewRef.current?.focus();
    }
    else setBottomHeight(drag.startHeight);
    splitDrag.current = null;
    try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* noop */ }
  };
  const onSplitKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!editable) return;
    const next = outputHeightAfterKey(
      effectiveBottomHeight,
      event.key,
      event.shiftKey,
      measureContentHeight(),
    );
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    persistBottomHeight(next);
  };
  const resetSplit = () => persistBottomHeight(defaultOutputHeight(measureContentHeight()));

  useEffect(() => {
    if (!editable || !focusRequest || handledFocusToken.current === focusRequest.token) return;
    let cancelled = false;
    let attempts = 0;
    let frame = 0;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const focus = () => {
      if (cancelled) return;
      if (focusRequest.target === 'stdin') {
        setActiveTab('input');
        frame = requestAnimationFrame(() => {
          if (cancelled) return;
          const input = stdinRef.current;
          if (input) {
            input.focus();
            handledFocusToken.current = focusRequest.token;
          } else timeout = setTimeout(focus, 50);
        });
        return;
      }
      const view = viewRef.current;
      if (!view) {
        if (attempts++ < 8) frame = requestAnimationFrame(focus);
        else timeout = setTimeout(focus, 50);
        return;
      }
      view.focus();
      const position = focusRequest.clientX === undefined || focusRequest.clientY === undefined
        ? view.state.doc.length
        : view.posAtCoords({ x: focusRequest.clientX, y: focusRequest.clientY }) ?? view.state.doc.length;
      view.dispatch({ selection: { anchor: position } });
      handledFocusToken.current = focusRequest.token;
    };
    frame = requestAnimationFrame(focus);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      if (timeout) clearTimeout(timeout);
    };
  }, [editable, focusRequest?.token, editorReady]);

  const run = () => {
    if (disabledReason || !runLock.tryAcquire(el.id)) return;
    setRunError(null);
    runCode.mutate(
      { data: { notebookId: board.notebookId, elementId: el.id, source, language, filename, stdin } },
      {
        onSuccess: (r) => { setResult(r); setActiveTab(r.stderr ? 'error' : 'output'); },
        onError: (err) => {
          setActiveTab('error');
          const st = errorStatus(err);
          if (st === 429) {
            runLock.cooldown(retryAfterSeconds(err, 60));
            setRunError('Run limit reached (5 per minute).');
          } else if (st === 403) {
            setRunError('You do not have permission to run code in this notebook.');
          } else setRunError(errorMessage(err, 'Run failed.'));
        },
        onSettled: () => runLock.release(),
      },
    );
  };

  const setLanguage = (lang: string) => {
    const base = filename.replace(/\.[^.]*$/, '') || 'main';
    board.patchElement(el.id, { payload: { language: lang, filename: `${base}.${extFor(lang)}` } });
  };

  const scale = Math.max(0.6, Math.min(1.6, Number(p.uiScale) || 1));
  const languageOptions = runtimes.data?.available
    ? LANGUAGES.filter(l => l.id === language || runtimes.data.runtimes.some(r => r.language === l.id))
    : LANGUAGES;

  return (
    <div className="h-full w-full overflow-hidden rounded-xl">
    <div
      ref={rootRef}
      className={cn(
        'flex h-full w-full flex-col overflow-hidden rounded-xl border shadow-[0_10px_30px_-18px_rgba(29,38,56,.5)]',
        board.dark ? 'border-white/10 bg-[#111826] text-[#eef0e6]' : 'border-[#1d2638]/12 bg-[#fffdf7] text-[#1d2638]',
      )}
      data-testid={`code-element-${el.id}`}
      onCompositionStartCapture={startComposition}
      onCompositionEndCapture={endComposition}
      style={{ width: `${100 / scale}%`, height: `${100 / scale}%`, transform: `scale(${scale})`, transformOrigin: 'top left' }}
      onKeyDownCapture={(event) => {
        if (event.key === 'Escape' && editable) {
          event.preventDefault();
          event.stopPropagation();
          board.exitEntered();
        }
      }}
    >
      <div ref={headerRef} className={cn('flex shrink-0 items-center gap-2 px-3 py-1.5 border-b text-xs', board.dark ? 'border-white/10' : 'border-[#1d2638]/10')}>
        {editable ? (
          <input
            value={filename}
            onChange={(e) => {
              const base = e.target.value.replace(/\.[^.]*$/, '').replace(/[^\w.-]/g, '').slice(0, 60);
              board.patchElement(el.id, { payload: { filename: `${base || 'main'}.${extFor(language)}` } });
            }}
            className="min-w-0 flex-1 bg-transparent font-mono outline-none focus:underline decoration-dotted"
            data-testid={`input-filename-${el.id}`}
          />
        ) : (
          <span className="min-w-0 flex-1 truncate font-mono opacity-80">{filename}</span>
        )}
        {editable ? (
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="rounded bg-transparent font-mono text-[11px] opacity-80 outline-none"
            data-testid={`select-language-${el.id}`}
          >
            {!LANGUAGES.some(l => l.id === language) && <option value={language} disabled>Choose a supported language</option>}
            {languageOptions.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        ) : (
          <span className="font-mono text-[11px] uppercase tracking-wider opacity-50">{language}</span>
        )}
        {editable && <span className="flex items-center gap-0.5">
          <button type="button" aria-label="Decrease code element scale" disabled={scale <= 0.6} onClick={() => board.patchElement(el.id, { payload: { uiScale: +(scale - 0.1).toFixed(1) } })} className="rounded p-1 opacity-60 hover:opacity-100 disabled:opacity-20"><Minus className="h-3 w-3" /></button>
          <button type="button" aria-label="Increase code element scale" disabled={scale >= 1.6} onClick={() => board.patchElement(el.id, { payload: { uiScale: +(scale + 0.1).toFixed(1) } })} className="rounded p-1 opacity-60 hover:opacity-100 disabled:opacity-20"><Plus className="h-3 w-3" /></button>
        </span>}
        <button
          type="button"
          onClick={run}
          disabled={!interactive || !!disabledReason || busy}
          title={disabledReason ?? 'Run'}
          className={cn(
            'inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold transition-all active:scale-95',
            disabledReason ? 'bg-muted/60 text-muted-foreground cursor-not-allowed' : 'bg-[#ec5a3b] text-[#fff8ee] hover:brightness-105',
          )}
          data-testid={`button-run-${el.id}`}
        >
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : cooldown > 0 ? <Lock className="h-3 w-3" /> : <Play className="h-3 w-3 fill-current" />}
          {busy ? 'Running' : cooldown > 0 ? `${cooldown}s` : 'Run'}
        </button>
      </div>
      <div
        id={`code-editor-${el.id}`}
        className="cm-host min-h-[120px] min-w-0 overflow-auto"
        style={{ flex: '1 1 0%', minHeight: 120 }}
        onWheel={(e) => interactive && e.stopPropagation()}
        onFocusCapture={publishEditorSelection}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) board.setSelectionPresence(null);
        }}
      >
        <CodeMirror
          editable={editable}
          readOnly={!editable}
          basicSetup={{ foldGutter: true, highlightActiveLine: editable, highlightActiveLineGutter: editable }}
          extensions={extensions}
          theme="none"
          onCreateEditor={(view) => { viewRef.current = view; setEditorReady(true); }}
          height="100%"
        />
      </div>
      {interactive && disabledReason && !busy && (
        <div ref={disabledRef} className="shrink-0 border-t border-dashed px-3 py-1 text-[11px] text-muted-foreground" data-testid={`text-run-disabled-${el.id}`}>
          {disabledReason}
        </div>
      )}
      {editable && (
        <div
          ref={dividerRef}
          role="separator"
          aria-label="Resize code editor and output panel"
          aria-orientation="horizontal"
          aria-controls={`code-output-${el.id}`}
          aria-valuemin={80}
          aria-valuemax={Math.max(80, contentHeight - 120)}
          aria-valuenow={effectiveBottomHeight}
          tabIndex={0}
          data-chrome
          data-testid={`code-split-${el.id}`}
          className="group relative h-2 shrink-0 cursor-row-resize touch-none select-none"
          onPointerDown={onSplitPointerDown}
          onPointerMove={onSplitPointerMove}
          onPointerUp={(event) => finishSplitDrag(event, true)}
          onPointerCancel={(event) => finishSplitDrag(event, false)}
          onKeyDown={onSplitKeyDown}
          onDoubleClick={resetSplit}
        >
          <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[#1d2638]/15 group-hover:bg-[#ec5a3b]/60" />
        </div>
      )}
      <div ref={tabsRef} className={cn('flex shrink-0 items-center gap-3 border-t px-3 py-1.5 text-[10px]', board.dark ? 'border-white/10' : 'border-[#1d2638]/10')} role="tablist" aria-label="Private program input and results">
        {(['input', 'output', 'error'] as const).map(tab => <button key={tab} type="button" role="tab" aria-selected={activeTab === tab} disabled={!interactive} onClick={() => setActiveTab(tab)} className={cn('capitalize transition-colors', activeTab === tab ? 'font-semibold text-[#db583b]' : 'opacity-55')}>{tab}{tab === 'error' && (runError || result?.stderr) ? ' •' : ''}</button>)}
        <span className="ml-auto opacity-40">private to you</span>
      </div>
      <div
        id={`code-output-${el.id}`}
        className="min-h-0 shrink-0 overflow-auto"
        style={{ height: editable ? effectiveBottomHeight : defaultOutputHeight(contentHeight) }}
        onWheel={(e) => e.stopPropagation()}
      >
        {activeTab === 'input' ? (
          <div className={cn('h-full min-h-0 overflow-auto border-t px-3 py-2', board.dark ? 'border-white/10 bg-[#111826] text-[#eef0e6]' : 'border-[#1d2638]/10 bg-[#fffdf7] text-[#1d2638]')}>
            <div className="mb-1 text-[10px] uppercase tracking-[.16em] opacity-50">stdin · only you see this</div>
            <textarea
              ref={stdinRef}
              value={stdin}
              readOnly={!editable}
              onChange={(e) => setStdin(e.target.value)}
              rows={2}
              className="w-full resize-none rounded bg-black/5 p-1.5 font-mono text-xs outline-none focus:ring-1 focus:ring-[#1f8a7d]"
              data-testid={`input-stdin-${el.id}`}
            />
          </div>
        ) : (
          <div className={cn('h-full min-h-0 overflow-auto border-t px-3 py-2 font-mono text-xs', board.dark ? 'border-white/10 bg-[#111826] text-[#eef0e6]' : 'border-[#1d2638]/10 bg-[#fffdf7] text-[#1d2638]')}>
            <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-[.16em] opacity-60">
              <span data-testid={`text-run-status-${el.id}`}>
                {runError ? 'error' : result ? `exit ${result.exitCode} · ${result.timeMs.toFixed(0)} ms` : 'not run yet'}
              </span>
              <button type="button" onClick={() => { setResult(null); setRunError(null); }} className="opacity-70 hover:opacity-100" data-testid={`button-clear-output-${el.id}`}>
                <X className="h-3 w-3" />
              </button>
            </div>
            {activeTab === 'error' ? <pre className={cn('whitespace-pre-wrap', (runError || result?.stderr) && (board.dark ? 'text-[#ff9d84]' : 'text-[#a52e20]'))}>{runError || result?.stderr || 'No errors.'}</pre> : <pre className="whitespace-pre-wrap" data-testid={`text-stdout-${el.id}`}>{result?.stdout || (result ? '(no output)' : 'Your output will appear here.')}</pre>}
          </div>
        )}
      </div>
    </div>
    </div>
  );
});
