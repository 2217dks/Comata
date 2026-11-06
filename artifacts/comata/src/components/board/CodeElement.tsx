import { memo, useMemo, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { EditorView } from '@codemirror/view';
import { python } from '@codemirror/lang-python';
import { javascript } from '@codemirror/lang-javascript';
import { java } from '@codemirror/lang-java';
import { cpp } from '@codemirror/lang-cpp';
import { go } from '@codemirror/lang-go';
import { rust } from '@codemirror/lang-rust';
import { Play, Loader2, Minus, Plus, X, Lock } from 'lucide-react';
import { useListRuns } from './use-runtimes';
import { useRunCode } from '@workspace/api-client-react';
import type { RunResult } from '@workspace/api-client-react';
import type { ComataElement } from '@/lib/notebook';
import { useBoard, LANGUAGES, extFor } from './board-context';
import { runLock, useRunLock } from '@/lib/run-lock';
import { errorMessage, errorStatus, retryAfterSeconds } from '@/lib/api-errors';
import { cn } from '@/lib/utils';

function langExt(lang: string) {
  switch (lang) {
    case 'python': return python();
    case 'javascript': return javascript();
    case 'typescript': return javascript({ typescript: true });
    case 'java': return java();
    case 'c':
    case 'cpp': return cpp();
    case 'go': return go();
    case 'rust': return rust();
    default: return [];
  }
}

const lightTheme = EditorView.theme({
  '&': { color: '#1d2638', backgroundColor: 'transparent' },
  '.cm-gutters': { backgroundColor: 'transparent', color: '#a39b88', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'rgba(236,90,59,.06)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#ec5a3b' },
  '.cm-cursor': { borderLeftColor: '#ec5a3b', borderLeftWidth: '2px' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'rgba(95,191,178,.25) !important' },
});
const darkTheme = EditorView.theme({
  '&': { color: '#e9e6da', backgroundColor: 'transparent' },
  '.cm-gutters': { backgroundColor: 'transparent', color: '#5d6679', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,.04)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#f08a6b' },
  '.cm-cursor': { borderLeftColor: '#f08a6b', borderLeftWidth: '2px' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'rgba(95,191,178,.3) !important' },
}, { dark: true });

type Props = { el: ComataElement; interactive: boolean };

export const CodeElement = memo(function CodeElement({ el, interactive }: Props) {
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
  const { runningId, cooldown } = useRunLock();
  const runtimes = useListRuns(board.signedIn && !board.demo);
  const runCode = useRunCode();

  const extensions = useMemo(
    () => [langExt(language), board.dark ? darkTheme : lightTheme, EditorView.lineWrapping],
    [language, board.dark],
  );
  const editable = interactive && board.canEdit;
  const busy = runningId === el.id;

  let disabledReason: string | null = board.runBlockedReason;
  if (!disabledReason && runtimes.data && !runtimes.data.available) {
    disabledReason = runtimes.data.message || 'The code runner is not configured on this server.';
  }
  if (!disabledReason && runtimes.data?.available && runtimes.data.runtimes.length &&
      !runtimes.data.runtimes.some((r) => r.language === language)) {
    disabledReason = `No ${language} runtime is installed on the runner.`;
  }
  if (!disabledReason && runningId && !busy) disabledReason = 'Another run is in progress.';
  if (!disabledReason && cooldown > 0) disabledReason = `Rate limited. Try again in ${cooldown}s.`;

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
      className={cn(
        'flex h-full w-full flex-col overflow-hidden rounded-xl border shadow-[0_10px_30px_-18px_rgba(29,38,56,.5)]',
        board.dark ? 'border-white/10 bg-[#111826]' : 'border-[#1d2638]/12 bg-[#fffdf7]',
      )}
      data-testid={`code-element-${el.id}`}
      style={{ width: `${100 / scale}%`, height: `${100 / scale}%`, transform: `scale(${scale})`, transformOrigin: 'top left' }}
    >
      <div className={cn('flex items-center gap-2 px-3 py-1.5 border-b text-xs', board.dark ? 'border-white/10' : 'border-[#1d2638]/10')}>
        <span className="flex gap-1">
          <i className="h-2 w-2 rounded-full bg-[#ec5a3b]" />
          <i className="h-2 w-2 rounded-full bg-[#f5cf55]" />
          <i className="h-2 w-2 rounded-full bg-[#5fbfb2]" />
        </span>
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
      <div className="cm-host min-h-0 flex-1 overflow-auto" onWheel={(e) => interactive && e.stopPropagation()}>
        <CodeMirror
          value={source}
          editable={editable}
          readOnly={!editable}
           basicSetup={{ foldGutter: true, highlightActiveLine: editable, highlightActiveLineGutter: editable }}
          extensions={extensions}
          theme="none"
          onChange={(v) => board.patchElement(el.id, { payload: { source: v } })}
          height="100%"
        />
      </div>
      {interactive && disabledReason && !busy && (
        <div className="border-t border-dashed px-3 py-1 text-[11px] text-muted-foreground" data-testid={`text-run-disabled-${el.id}`}>
          {disabledReason}
        </div>
      )}
      <div className={cn('flex shrink-0 items-center gap-3 border-t px-3 py-1.5 text-[10px]', board.dark ? 'border-white/10' : 'border-[#1d2638]/10')} role="tablist" aria-label="Private program input and results">
        {(['input', 'output', 'error'] as const).map(tab => <button key={tab} type="button" role="tab" aria-selected={activeTab === tab} disabled={!interactive} onClick={() => setActiveTab(tab)} className={cn('capitalize transition-colors', activeTab === tab ? 'font-semibold text-[#db583b]' : 'opacity-55')}>{tab}{tab === 'error' && (runError || result?.stderr) ? ' •' : ''}</button>)}
        <span className="ml-auto opacity-40">private to you</span>
      </div>
      {activeTab === 'input' && (
        <div className={cn('border-t px-3 py-2', board.dark ? 'border-white/10' : 'border-[#1d2638]/10')}>
          <div className="mb-1 text-[10px] uppercase tracking-[.16em] opacity-50">stdin · only you see this</div>
          <textarea
            value={stdin}
             readOnly={!interactive}
            onChange={(e) => setStdin(e.target.value)}
            rows={2}
            className="w-full resize-none rounded bg-black/5 p-1.5 font-mono text-xs outline-none focus:ring-1 focus:ring-[#1f8a7d]"
            data-testid={`input-stdin-${el.id}`}
          />
        </div>
      )}
      {activeTab !== 'input' && (
        <div className={cn('min-h-[62px] max-h-[32%] overflow-auto border-t px-3 py-2 font-mono text-xs', board.dark ? 'border-white/10 bg-black/30' : 'border-[#1d2638]/10 bg-[#1d2638] text-[#eef0e6]')} onWheel={(e) => e.stopPropagation()}>
          <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-[.16em] opacity-60">
            <span data-testid={`text-run-status-${el.id}`}>
               {runError ? 'error' : result ? `exit ${result.exitCode} · ${result.timeMs.toFixed(0)} ms` : 'not run yet'}
            </span>
            <button type="button" onClick={() => { setResult(null); setRunError(null); }} className="opacity-70 hover:opacity-100" data-testid={`button-clear-output-${el.id}`}>
              <X className="h-3 w-3" />
            </button>
          </div>
          {activeTab === 'error' ? <pre className="whitespace-pre-wrap text-[#ff9d84]">{runError || result?.stderr || 'No errors.'}</pre> : <pre className="whitespace-pre-wrap" data-testid={`text-stdout-${el.id}`}>{result?.stdout || (result ? '(no output)' : 'Your output will appear here.')}</pre>}
        </div>
      )}
    </div>
    </div>
  );
});
