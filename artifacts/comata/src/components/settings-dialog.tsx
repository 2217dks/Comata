import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Copy, Check, Link2 } from 'lucide-react';
import { useUpdateNotebook, getGetNotebookQueryKey, getListNotebooksQueryKey, type Notebook } from '@workspace/api-client-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { errorMessage } from '@/lib/api-errors';
import { cn } from '@/lib/utils';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

export function SettingsDialog({ open, onOpenChange, notebook }: { open: boolean; onOpenChange: (v: boolean) => void; notebook: Notebook }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const update = useUpdateNotebook({
    mutation: {
      onSuccess: (nb) => {
        qc.setQueryData(getGetNotebookQueryKey(nb.id), nb);
        qc.invalidateQueries({ queryKey: getListNotebooksQueryKey() });
      },
      onError: (err) => toast({ title: 'Could not update settings', description: errorMessage(err), variant: 'destructive' }),
    },
  });
  const link = notebook.shareToken ? `${window.location.origin}${basePath}/join/${notebook.shareToken}` : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-lg max-h-[85dvh] min-w-0 overflow-y-auto overflow-x-hidden bg-[#fbf6ea] [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">Notebook settings</DialogTitle>
          <DialogDescription>Who can join with a link, and what they can do once inside.</DialogDescription>
        </DialogHeader>
        <section className="space-y-3">
          <h3 className="text-xs uppercase tracking-[.16em] text-[#1d2638]/55">Share link</h3>
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#1d2638]/[.06] p-1">
            {(['disabled', 'VIEWER', 'EDITOR'] as const).map((r) => (
              <button
                key={r}
                type="button"
                disabled={update.isPending}
                onClick={() => update.mutate({ id: notebook.id, data: { shareRole: r } })}
                className={cn('rounded-lg px-2 py-1.5 text-sm transition', notebook.shareRole === r ? 'bg-[#1d2638] text-[#fbf6ea] shadow' : 'hover:bg-white/60')}
                data-testid={`button-share-${r.toLowerCase()}`}
              >
                {r === 'disabled' ? 'Off' : r === 'VIEWER' ? 'Can view' : 'Can edit'}
              </button>
            ))}
          </div>
          {notebook.shareRole !== 'disabled' && link ? (
            <div className="flex min-w-0 max-w-full items-start gap-2 rounded-xl border border-[#1d2638]/15 bg-white/60 p-1.5 pl-3">
              <Link2 className="h-4 w-4 shrink-0 text-[#1d2638]/50" />
              <span className="min-w-0 flex-1 whitespace-normal break-all py-1 font-mono text-xs" data-testid="text-share-link">{link}</span>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(link);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#ec5a3b] px-2.5 py-1 text-xs font-semibold text-white active:scale-95"
                data-testid="button-copy-link"
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}{copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          ) : (
            <p className="text-sm text-[#1d2638]/60">Link sharing is off. Existing members keep their access.</p>
          )}
        </section>
        <section className="mt-2 flex items-start justify-between gap-4 rounded-xl border border-[#1d2638]/10 p-3">
          <div>
            <div className="text-sm font-semibold">Viewers can run code</div>
            <p className="text-xs text-[#1d2638]/60">Runs are private to each person and count against their own limit.</p>
          </div>
          <Switch
            checked={notebook.allowViewerRuns}
            disabled={update.isPending}
            onCheckedChange={(v) => update.mutate({ id: notebook.id, data: { allowViewerRuns: v } })}
            data-testid="switch-viewer-runs"
          />
        </section>
        <p className="text-xs text-[#1d2638]/50">Background ({notebook.background}) and kind ({notebook.kind}) were fixed when this notebook was created.</p>
      </DialogContent>
    </Dialog>
  );
}
