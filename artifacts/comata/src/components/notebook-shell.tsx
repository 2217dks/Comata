import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { ArrowLeft, Play, Settings2, Download, Cloud, CloudOff, Loader2, AlertTriangle, FlaskConical, Check } from 'lucide-react';
import type { Notebook, Profile } from '@workspace/api-client-react';
import { useNotebookDoc } from '@/lib/notebook';
import { exportNotebook } from '@/lib/format';
import { Board } from '@/components/board/Board';
import { Wordmark } from '@/components/brand';
import { SettingsDialog } from '@/components/settings-dialog';
import { UserMenu } from '@/components/user-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

type Props = {
  notebook: Pick<Notebook, 'id' | 'title' | 'kind' | 'background' | 'role' | 'allowViewerRuns'> & Partial<Notebook>;
  demo?: boolean;
  signedIn: boolean;
  profile: Profile | null;
  onRename?: (title: string) => void;
};

function StatusPill({ status, error }: { status: string; error: string | null }) {
  const map: Record<string, { label: string; icon: React.ReactNode; cls: string }> = {
    connecting: { label: 'Connecting', icon: <Loader2 className="h-3 w-3 animate-spin" />, cls: 'text-[#1d2638]/60' },
    saved: { label: 'Saved', icon: <Check className="h-3 w-3" />, cls: 'text-[#1f8a7d]' },
    saving: { label: 'Saving', icon: <Cloud className="h-3 w-3 ink-pulse" />, cls: 'text-[#1d2638]/60' },
    offline: { label: 'Offline, retrying', icon: <CloudOff className="h-3 w-3" />, cls: 'text-[#c99a06]' },
    demo: { label: 'Local demo', icon: <FlaskConical className="h-3 w-3" />, cls: 'text-[#ec5a3b]' },
    error: { label: 'Sync error', icon: <AlertTriangle className="h-3 w-3" />, cls: 'text-[#c13a20]' },
  };
  const m = map[status] ?? map.connecting;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn('inline-flex items-center gap-1.5 rounded-full border border-current/20 px-2 py-0.5 text-[11px] font-medium', m.cls)} data-testid="status-sync">
          {m.icon}{m.label}
        </span>
      </TooltipTrigger>
      <TooltipContent>{error ?? (status === 'demo' ? 'Changes live only in this browser tab.' : m.label)}</TooltipContent>
    </Tooltip>
  );
}

export function NotebookShell({ notebook, demo = false, signedIn, profile, onRename }: Props) {
  const nb = useNotebookDoc(demo ? 'demo' : notebook.id, {
    demo, readOnly: notebook.role === 'VIEWER', memberKey: demo ? 'demo' : profile?.id ?? null,
  });
  const [presenting, setPresenting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [title, setTitle] = useState(notebook.title);
  const [exporting, setExporting] = useState(false);
  const { toast } = useToast();
  useEffect(() => setTitle(notebook.title), [notebook.title]);

  const isDeck = notebook.kind === 'presentation';
  const canRename = !demo && notebook.role !== 'VIEWER' && !!onRename;

  const startPresent = () => {
    setPresenting(true);
    document.documentElement.requestFullscreen?.().catch(() => {});
  };
  const stopPresent = () => {
    setPresenting(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };
  useEffect(() => {
    const onFs = () => { if (!document.fullscreenElement) setPresenting(false); };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  return (
    <div className="flex h-[100dvh] flex-col bg-background">
      <header className="relative z-20 flex h-14 shrink-0 items-center gap-3 border-b border-[#1d2638]/10 bg-[#fbf6ea] px-3 sm:px-4">
        {demo ? (
          <Link href="/" className="shrink-0" data-testid="link-home"><Wordmark /></Link>
        ) : (
          <Link href="/notebooks" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg hover:bg-[#1d2638]/10" data-testid="link-back"><ArrowLeft className="h-4 w-4" /></Link>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {demo ? (
            <span className="hidden truncate font-display text-lg italic sm:inline">{title}</span>
          ) : (
            <input
              value={title}
              readOnly={!canRename}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => { const t = title.trim(); if (!t) setTitle(notebook.title); else if (t !== notebook.title) onRename?.(t.slice(0, 180)); }}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setTitle(notebook.title); (e.target as HTMLInputElement).blur(); } }}
              className="min-w-0 max-w-[420px] flex-1 truncate rounded-md bg-transparent px-1.5 py-1 font-display text-lg outline-none hover:bg-[#1d2638]/[.05] focus:bg-white/70 focus:ring-1 focus:ring-[#ec5a3b]"
              data-testid="input-notebook-title"
            />
          )}
          <span className="hidden rounded-md bg-[#1d2638]/[.06] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#1d2638]/60 md:inline">{notebook.kind}</span>
          {notebook.role === 'VIEWER' && <span className="rounded-md bg-[#1f8a7d]/10 px-1.5 py-0.5 text-[11px] font-medium text-[#1f8a7d]">Viewer</span>}
          <StatusPill status={nb.status} error={nb.error} />
        </div>
        <div className="flex items-center -space-x-1.5" data-testid="peers">
          {nb.peers.slice(0, 5).map((p) => (
            <Tooltip key={p.clientId}>
              <TooltipTrigger asChild>
                <span className="grid h-7 w-7 place-items-center rounded-full border-2 border-[#fbf6ea] text-[10px] font-bold text-white" style={{ background: p.color }}>
                  {p.name.split(/\s+/).map((x) => x[0]).join('').slice(0, 2).toUpperCase()}
                </span>
              </TooltipTrigger>
              <TooltipContent>{p.name}</TooltipContent>
            </Tooltip>
          ))}
          {nb.peers.length > 5 && <span className="grid h-7 w-7 place-items-center rounded-full border-2 border-[#fbf6ea] bg-[#1d2638] text-[10px] text-white">+{nb.peers.length - 5}</span>}
        </div>
        {isDeck && (
          <button type="button" onClick={startPresent} className="inline-flex items-center gap-1.5 rounded-xl bg-[#1d2638] px-3 py-1.5 text-sm font-semibold text-[#fbf6ea] transition active:scale-95" data-testid="button-present">
            <Play className="h-3.5 w-3.5 fill-current" /> Present
          </button>
        )}
        {!demo && (
          <button
            type="button"
            disabled={exporting}
            onClick={async () => {
              setExporting(true);
              try { await exportNotebook(nb.doc, { id: notebook.id, title, kind: notebook.kind, background: notebook.background }); }
              catch (err) { toast({ title: 'Export failed', description: (err as Error).message, variant: 'destructive' }); }
              finally { setExporting(false); }
            }}
            className="grid h-8 w-8 place-items-center rounded-lg hover:bg-[#1d2638]/10 disabled:opacity-40"
            title="Export .comata"
            data-testid="button-export"
          >
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          </button>
        )}
        {!demo && notebook.role === 'OWNER' && (
          <button type="button" onClick={() => setSettingsOpen(true)} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-[#1d2638]/10" title="Notebook settings" data-testid="button-settings">
            <Settings2 className="h-4 w-4" />
          </button>
        )}
        {demo ? (
          <div className="flex items-center gap-2">
            <Link href="/sign-in" className="hidden rounded-xl px-3 py-1.5 text-sm font-medium hover:bg-[#1d2638]/10 sm:inline-block" data-testid="link-signin">Sign in</Link>
            <Link href="/sign-up" className="rounded-xl bg-[#ec5a3b] px-3 py-1.5 text-sm font-semibold text-[#fff8ee] shadow-[0_6px_16px_-8px_rgba(236,90,59,.8)] transition active:scale-95" data-testid="link-signup">Make your own</Link>
          </div>
        ) : (
          <UserMenu profile={profile} />
        )}
      </header>
      {demo && (
        <div className="flex items-center justify-center gap-2 border-b border-[#ec5a3b]/20 bg-[#ec5a3b]/[.07] px-4 py-1.5 text-center text-xs text-[#1d2638]" data-testid="banner-demo">
          <FlaskConical className="h-3.5 w-3.5 text-[#ec5a3b]" />
          <span><b>Local demo.</b> Changes stay in this browser, not in a shared notebook. Draw, drag, double-click the graph. Sign in to save and share with your class. Code runs require a connected sandbox.</span>
        </div>
      )}
      <main className="relative min-h-0 flex-1">
        {nb.status === 'error' && !nb.elements.length ? (
          <div className="grid h-full place-items-center p-6 text-center">
            <div>
              <AlertTriangle className="mx-auto h-6 w-6 text-[#c13a20]" />
              <p className="mt-2 font-display text-xl">This notebook could not be loaded.</p>
              <p className="mt-1 text-sm text-muted-foreground">{nb.error}</p>
              <button type="button" onClick={() => window.location.reload()} className="mt-4 rounded-xl bg-[#1d2638] px-4 py-2 text-sm text-[#fbf6ea]" data-testid="button-retry-load">Retry</button>
            </div>
          </div>
        ) : nb.status === 'connecting' && !nb.elements.length ? (
          <div className="graph-paper h-full shimmer" />
        ) : (
          <Board
            nb={nb}
            notebookId={notebook.id}
            kind={notebook.kind}
            background={notebook.background}
            role={notebook.role}
            demo={demo}
            allowViewerRuns={notebook.allowViewerRuns}
            signedIn={signedIn}
            profile={profile}
            presenting={presenting}
            onExitPresent={stopPresent}
          />
        )}
      </main>
      {!demo && notebook.role === 'OWNER' && <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} notebook={notebook as Notebook} />}
    </div>
  );
}
