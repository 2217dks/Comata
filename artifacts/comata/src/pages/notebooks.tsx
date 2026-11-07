import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import * as Y from 'yjs';
import { Plus, Search, Upload, MoreHorizontal, Presentation, LayoutGrid, Trash2, PencilLine, ExternalLink, Loader2, Users } from 'lucide-react';
import {
  useListNotebooks, useCreateNotebook, useUpdateNotebook, useDeleteNotebook, useGetProfile,
  getListNotebooksQueryKey, getGetProfileQueryKey, createNotebook, deleteNotebook, syncNotebook, type Notebook,
} from '@workspace/api-client-react';
import { importNotebook } from '@/lib/format';
import { persistImportedImages } from '@/lib/uploads';
import { encodeUpdate } from '@/lib/notebook';
import { Wordmark } from '@/components/brand';
import { UserMenu } from '@/components/user-menu';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { errorMessage } from '@/lib/api-errors';
import { cn } from '@/lib/utils';

type Filter = 'all' | 'canvas' | 'presentation' | 'shared';

function Cover({ nb }: { nb: Notebook }) {
  const dark = nb.background === 'dark';
  const seed = [...nb.id].reduce((a, c) => a + c.charCodeAt(0), 0);
  const amp = 14 + (seed % 18);
  const freq = 0.02 + ((seed % 7) / 7) * 0.03;
  const pts = Array.from({ length: 61 }, (_, i) => `${i * 5},${60 + Math.sin(i * 5 * freq + seed) * amp}`).join(' ');
  return (
    <div className={cn('relative h-32 overflow-hidden', dark ? 'bg-[#18202e]' : 'bg-[#f6f1e6]')}
      style={{ backgroundImage: `radial-gradient(circle, ${dark ? 'rgba(238,240,230,.12)' : 'rgba(29,38,56,.14)'} 1px, transparent 0)`, backgroundSize: '14px 14px' }}>
      <svg viewBox="0 0 300 120" preserveAspectRatio="none" className="absolute inset-0 h-full w-full transition-transform duration-500 group-hover:scale-[1.04]">
        <polyline points={pts} fill="none" stroke={seed % 2 ? '#ec5a3b' : '#1f8a7d'} strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      {nb.kind === 'presentation' && (
        <div className="absolute bottom-2 right-2 flex gap-1">
          {[0, 1, 2].map((i) => <span key={i} className={cn('h-4 w-7 rounded-sm border', dark ? 'border-white/20 bg-white/5' : 'border-[#1d2638]/15 bg-white/70')} />)}
        </div>
      )}
    </div>
  );
}

export default function NotebooksPage() {
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const { toast } = useToast();
  const list = useListNotebooks({ query: { staleTime: 30_000 } });
  const profile = useGetProfile({ query: { queryKey: getGetProfileQueryKey(), retry: false } });
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [renaming, setRenaming] = useState<Notebook | null>(null);
  const [deleting, setDeleting] = useState<Notebook | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // resume join after sign-in
  useEffect(() => {
    const t = sessionStorage.getItem('comata.pendingJoin');
    if (t) { sessionStorage.removeItem('comata.pendingJoin'); navigate(`/join/${t}`); }
  }, [navigate]);

  const invalidate = () => qc.invalidateQueries({ queryKey: getListNotebooksQueryKey() });
  const update = useUpdateNotebook({ mutation: { onSuccess: () => { invalidate(); setRenaming(null); }, onError: (e) => toast({ title: 'Rename failed', description: errorMessage(e), variant: 'destructive' }) } });
  const del = useDeleteNotebook({ mutation: { onSuccess: () => { invalidate(); setDeleting(null); toast({ title: 'Notebook deleted' }); }, onError: (e) => toast({ title: 'Delete failed', description: errorMessage(e), variant: 'destructive' }) } });

  const shown = useMemo(() => {
    const items = list.data ?? [];
    const needle = q.trim().toLowerCase();
    return items
      .filter((n) => (filter === 'all' ? true : filter === 'shared' ? n.role !== 'OWNER' : n.kind === filter))
      .filter((n) => !needle || n.title.toLowerCase().includes(needle))
      .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  }, [list.data, q, filter]);

  const onImport = async (file: File) => {
    setImporting(file.name);
    let createdId: string | null = null;
    try {
      const imported = await importNotebook(file);
      const nb = await createNotebook({ title: imported.title.slice(0, 180) || 'Imported notebook', kind: imported.kind, background: imported.background, initialUpdate: imported.initialUpdate });
      createdId = nb.id;
      await persistImportedImages(imported.doc, nb.id);
      await syncNotebook(nb.id, { update: encodeUpdate(Y.encodeStateAsUpdate(imported.doc)), clientId: crypto.randomUUID() });
      invalidate();
      toast({ title: 'Imported', description: nb.title });
      navigate(`/notebooks/${nb.id}`);
    } catch (err) {
      if (createdId) { try { await deleteNotebook(createdId); } catch { /* best effort */ } invalidate(); }
      toast({ title: 'Import failed', description: `${errorMessage(err, 'The file is not a valid .comata notebook.')}${createdId ? ' The partial notebook was removed.' : ''}`, variant: 'destructive' });
    } finally {
      setImporting(null);
    }
  };

  const FILTERS: { id: Filter; label: string }[] = [
    { id: 'all', label: 'All' }, { id: 'canvas', label: 'Canvases' }, { id: 'presentation', label: 'Presentations' }, { id: 'shared', label: 'Shared with me' },
  ];

  return (
    <div className="graph-paper min-h-[100dvh]">
      <header className="sticky top-0 z-20 border-b border-[#1d2638]/10 bg-[#fbf6ea]/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
          <Link href="/notebooks" data-testid="link-logo"><Wordmark /></Link>
          <div className="flex-1" />
          <UserMenu profile={profile.data ?? null} />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 pb-24 pt-10">
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div className="rise">
            <p className="font-mono text-[11px] uppercase tracking-[.2em] text-[#ec5a3b]">Your teaching space</p>
            <h1 className="mt-1 font-display text-5xl font-medium tracking-tight">Notebooks<span className="text-[#ec5a3b]">.</span></h1>
            <p className="mt-2 max-w-md text-[#1d2638]/65">Ink, code and live mathematics on one surface. Open a canvas to think, or a presentation to teach.</p>
          </div>
          <div className="flex gap-2 rise" style={{ animationDelay: '80ms' }}>
            <button type="button" onClick={() => fileRef.current?.click()} disabled={!!importing} className="inline-flex items-center gap-2 rounded-xl border border-[#1d2638]/15 bg-[#fbf6ea] px-4 py-2.5 text-sm font-medium transition hover:border-[#1d2638]/40 active:scale-95 disabled:opacity-50" data-testid="button-import">
              {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {importing ? 'Importing' : 'Import .comata'}
            </button>
            <button type="button" onClick={() => setCreateOpen(true)} className="inline-flex items-center gap-2 rounded-xl bg-[#ec5a3b] px-4 py-2.5 text-sm font-semibold text-[#fff8ee] shadow-[0_10px_24px_-12px_rgba(236,90,59,.9)] transition active:scale-95" data-testid="button-new-notebook">
              <Plus className="h-4 w-4" /> New notebook
            </button>
            <input ref={fileRef} type="file" accept=".comata" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onImport(f); }} data-testid="input-import-file" />
          </div>
        </div>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="flex flex-1 items-center gap-2 rounded-xl border border-[#1d2638]/15 bg-[#fbf6ea] px-3 py-2 focus-within:border-[#ec5a3b]">
            <Search className="h-4 w-4 text-[#1d2638]/45" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by title" className="flex-1 bg-transparent text-sm outline-none" data-testid="input-search" />
          </label>
          <div className="flex gap-1 overflow-x-auto rounded-xl bg-[#1d2638]/[.06] p-1">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" onClick={() => setFilter(f.id)} className={cn('whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition', filter === f.id ? 'bg-[#1d2638] text-[#fbf6ea]' : 'hover:bg-white/60')} data-testid={`filter-${f.id}`}>
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-8">
          {list.isLoading ? (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-52 rounded-2xl bg-[#1d2638]/[.07]" />)}
            </div>
          ) : list.isError ? (
            <div className="rounded-2xl border border-dashed border-[#c13a20]/40 bg-[#fbf6ea] p-10 text-center">
              <p className="font-display text-xl">Your notebooks did not load.</p>
              <p className="mt-1 text-sm text-[#1d2638]/60">{errorMessage(list.error)}</p>
              <button type="button" onClick={() => list.refetch()} className="mt-4 rounded-xl bg-[#1d2638] px-4 py-2 text-sm text-[#fbf6ea]" data-testid="button-retry-list">Retry</button>
            </div>
          ) : !list.data?.length ? (
            <div className="grid place-items-center rounded-3xl border border-dashed border-[#1d2638]/20 bg-[#fbf6ea]/80 px-6 py-16 text-center">
              <svg viewBox="0 0 200 80" className="h-20 w-52"><path d="M10 60 C 50 0, 80 0, 100 40 S 160 80, 190 20" fill="none" stroke="#ec5a3b" strokeWidth="3" strokeLinecap="round" strokeDasharray="6 6" /></svg>
              <p className="mt-2 font-display text-3xl italic">Nothing on the bench yet.</p>
              <p className="mt-2 max-w-sm text-[#1d2638]/65">Start with a canvas for a worked example, or a presentation for tomorrow&apos;s lesson.</p>
              <button type="button" onClick={() => setCreateOpen(true)} className="mt-6 rounded-xl bg-[#1d2638] px-5 py-2.5 text-sm font-semibold text-[#fbf6ea]" data-testid="button-empty-create">Create your first notebook</button>
            </div>
          ) : !shown.length ? (
            <p className="py-16 text-center text-[#1d2638]/60" data-testid="text-no-results">No notebooks match &ldquo;{q}&rdquo;.</p>
          ) : (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {shown.map((nb, i) => (
                <div key={nb.id} className="group relative overflow-hidden rounded-2xl border border-[#1d2638]/10 bg-[#fbf6ea] shadow-[0_12px_30px_-24px_rgba(29,38,56,.8)] transition duration-300 hover:-translate-y-0.5 hover:shadow-[0_22px_40px_-24px_rgba(29,38,56,.7)] rise" style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }} data-testid={`card-notebook-${nb.id}`}>
                  <Link href={`/notebooks/${nb.id}`} className="block" data-testid={`link-open-${nb.id}`}>
                    <Cover nb={nb} />
                    <div className="p-4">
                      <div className="flex items-center gap-2 text-[11px] uppercase tracking-[.14em] text-[#1d2638]/50">
                        {nb.kind === 'presentation' ? <Presentation className="h-3.5 w-3.5" /> : <LayoutGrid className="h-3.5 w-3.5" />}
                        {nb.kind}
                        {nb.role !== 'OWNER' && <span className="inline-flex items-center gap-1 rounded bg-[#1f8a7d]/10 px-1 normal-case tracking-normal text-[#1f8a7d]"><Users className="h-3 w-3" />{nb.role.toLowerCase()}</span>}
                      </div>
                      <h3 className="mt-1 truncate pr-8 font-display text-xl" data-testid={`text-title-${nb.id}`}>{nb.title}</h3>
                      <p className="mt-0.5 text-xs text-[#1d2638]/50">Edited {formatDistanceToNow(new Date(nb.updatedAt), { addSuffix: true })}</p>
                    </div>
                  </Link>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button type="button" className="absolute bottom-4 right-3 grid h-8 w-8 place-items-center rounded-lg text-[#1d2638]/60 hover:bg-[#1d2638]/10" data-testid={`button-menu-${nb.id}`}>
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="bg-[#fbf6ea]">
                      <DropdownMenuItem onClick={() => navigate(`/notebooks/${nb.id}`)} data-testid={`menu-open-${nb.id}`}><ExternalLink className="mr-2 h-4 w-4" />Open</DropdownMenuItem>
                      <DropdownMenuItem disabled={nb.role === 'VIEWER'} onClick={() => setRenaming(nb)} data-testid={`menu-rename-${nb.id}`}><PencilLine className="mr-2 h-4 w-4" />Rename</DropdownMenuItem>
                      {nb.role === 'OWNER' && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onClick={() => setDeleting(nb)} className="text-[#c13a20] focus:text-[#c13a20]" data-testid={`menu-delete-${nb.id}`}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>

      <CreateDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={(nb) => { invalidate(); navigate(`/notebooks/${nb.id}`); }} />

      <Dialog open={!!renaming} onOpenChange={(v) => !v && setRenaming(null)}>
        <DialogContent className="max-w-md bg-[#fbf6ea]">
          <DialogHeader><DialogTitle className="font-display text-2xl">Rename notebook</DialogTitle></DialogHeader>
          {renaming && (
            <form onSubmit={(e) => { e.preventDefault(); const t = String(new FormData(e.currentTarget).get('title') ?? '').trim(); if (t) update.mutate({ id: renaming.id, data: { title: t.slice(0, 180) } }); }} className="space-y-4">
              <input name="title" defaultValue={renaming.title} autoFocus maxLength={180} className="w-full rounded-xl border border-[#1d2638]/15 bg-white/60 px-3 py-2 outline-none focus:border-[#ec5a3b]" data-testid="input-rename" />
              <button type="submit" disabled={update.isPending} className="rounded-xl bg-[#1d2638] px-4 py-2 text-sm font-semibold text-[#fbf6ea] disabled:opacity-50" data-testid="button-rename-save">{update.isPending ? 'Saving' : 'Save'}</button>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleting} onOpenChange={(v) => !v && setDeleting(null)}>
        <AlertDialogContent className="bg-[#fbf6ea]">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-2xl">Delete &ldquo;{deleting?.title}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>Everyone with access loses it too. Export a .comata copy first if you might need it.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete">Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); if (deleting) del.mutate({ id: deleting.id }); }} className="bg-[#c13a20] text-white hover:bg-[#a83119]" data-testid="button-confirm-delete">
              {del.isPending ? 'Deleting' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function CreateDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (v: boolean) => void; onCreated: (nb: Notebook) => void }) {
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<'canvas' | 'presentation'>('canvas');
  const [bg, setBg] = useState<'light' | 'dark'>('light');
  const { toast } = useToast();
  const create = useCreateNotebook({
    mutation: {
      onSuccess: (nb) => { onOpenChange(false); setTitle(''); onCreated(nb); },
      onError: (e) => toast({ title: 'Could not create notebook', description: errorMessage(e), variant: 'destructive' }),
    },
  });
  const Opt = ({ active, onClick, children, testId }: { active: boolean; onClick: () => void; children: React.ReactNode; testId: string }) => (
    <button type="button" onClick={onClick} className={cn('rounded-2xl border-2 p-3 text-left transition', active ? 'border-[#ec5a3b] bg-white/70' : 'border-[#1d2638]/10 hover:border-[#1d2638]/30')} data-testid={testId}>{children}</button>
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg bg-[#fbf6ea]">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">New notebook</DialogTitle>
          <DialogDescription>Kind and background are fixed once created.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); const t = title.trim(); if (!t) return; create.mutate({ data: { title: t.slice(0, 180), kind, background: bg } }); }} className="space-y-5">
          <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus maxLength={180} placeholder="e.g. Week 4: Limits" className="w-full rounded-xl border border-[#1d2638]/15 bg-white/60 px-3 py-2.5 font-display text-lg outline-none focus:border-[#ec5a3b]" data-testid="input-new-title" />
          <div className="grid grid-cols-2 gap-3">
            <Opt active={kind === 'canvas'} onClick={() => setKind('canvas')} testId="option-kind-canvas">
              <LayoutGrid className="h-5 w-5 text-[#1f8a7d]" />
              <div className="mt-2 font-semibold">Canvas</div>
              <div className="text-xs text-[#1d2638]/60">One infinite surface to think on.</div>
            </Opt>
            <Opt active={kind === 'presentation'} onClick={() => setKind('presentation')} testId="option-kind-presentation">
              <Presentation className="h-5 w-5 text-[#ec5a3b]" />
              <div className="mt-2 font-semibold">Presentation</div>
              <div className="text-xs text-[#1d2638]/60">Numbered 16:9 pages you can present.</div>
            </Opt>
          </div>
          {kind === 'canvas' ? (
            <div className="grid grid-cols-2 gap-3">
              <Opt active={bg === 'light'} onClick={() => setBg('light')} testId="option-bg-light">
                <div className="h-10 rounded-lg border border-[#1d2638]/10 bg-[#f6f1e6]" />
                <div className="mt-2 text-sm font-semibold">Paper</div>
              </Opt>
              <Opt active={bg === 'dark'} onClick={() => setBg('dark')} testId="option-bg-dark">
                <div className="h-10 rounded-lg bg-[#18202e]" />
                <div className="mt-2 text-sm font-semibold">Slate</div>
              </Opt>
            </div>
          ) : (
            <p className="text-xs text-[#1d2638]/60">Each page picks its own background color in the editor.</p>
          )}
          <button type="submit" disabled={!title.trim() || create.isPending} className="w-full rounded-xl bg-[#ec5a3b] py-2.5 font-semibold text-[#fff8ee] transition active:scale-[.98] disabled:opacity-40" data-testid="button-create-submit">
            {create.isPending ? 'Creating' : 'Create notebook'}
          </button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
