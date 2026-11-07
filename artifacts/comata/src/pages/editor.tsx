import { Link, useParams } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { Lock, SearchX } from 'lucide-react';
import { useGetNotebook, useGetProfile, useUpdateNotebook, getGetNotebookQueryKey, getGetProfileQueryKey, getListNotebooksQueryKey } from '@workspace/api-client-react';
import { NotebookShell } from '@/components/notebook-shell';
import { errorMessage, errorStatus } from '@/lib/api-errors';
import { useToast } from '@/hooks/use-toast';

export default function EditorPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const { toast } = useToast();
  const nbq = useGetNotebook(id, { query: { queryKey: getGetNotebookQueryKey(id), staleTime: 30_000, retry: (n, e) => errorStatus(e) !== 403 && errorStatus(e) !== 404 && n < 2 } });
  const profile = useGetProfile({ query: { queryKey: getGetProfileQueryKey(), retry: false } });
  const update = useUpdateNotebook({
    mutation: {
      onSuccess: (nb) => { qc.setQueryData(getGetNotebookQueryKey(nb.id), nb); qc.invalidateQueries({ queryKey: getListNotebooksQueryKey() }); },
      onError: (e) => toast({ title: 'Rename failed', description: errorMessage(e), variant: 'destructive' }),
    },
  });

  if (nbq.isLoading) {
    return (
      <div className="flex h-[100dvh] flex-col">
        <div className="h-14 border-b border-[#1d2638]/10 bg-[#fbf6ea]" />
        <div className="graph-paper shimmer flex-1" />
      </div>
    );
  }
  if (nbq.isError || !nbq.data) {
    const st = errorStatus(nbq.error);
    return (
      <div className="graph-paper grid min-h-[100dvh] place-items-center p-6 text-center">
        <div className="max-w-sm rise">
          {st === 403 ? <Lock className="mx-auto h-7 w-7 text-[#ec5a3b]" /> : <SearchX className="mx-auto h-7 w-7 text-[#ec5a3b]" />}
          <h1 className="mt-3 font-display text-3xl">{st === 403 ? 'Not your notebook (yet)' : st === 404 ? 'No such notebook' : 'Could not open notebook'}</h1>
          <p className="mt-2 text-[#1d2638]/65">{st === 403 ? 'Ask the owner for a share link to join it.' : st === 404 ? 'It may have been deleted by its owner.' : errorMessage(nbq.error)}</p>
          <div className="mt-5 flex justify-center gap-2">
            {st !== 403 && st !== 404 && <button type="button" onClick={() => nbq.refetch()} className="rounded-xl border border-[#1d2638]/20 px-4 py-2 text-sm" data-testid="button-retry">Retry</button>}
            <Link href="/notebooks" className="rounded-xl bg-[#1d2638] px-4 py-2 text-sm text-[#fbf6ea]" data-testid="link-notebooks">Back to notebooks</Link>
          </div>
        </div>
      </div>
    );
  }
  return (
    <NotebookShell
      key={nbq.data.id}
      notebook={nbq.data}
      signedIn
      profile={profile.data ?? null}
      onRename={(title) => update.mutate({ id: nbq.data!.id, data: { title } })}
    />
  );
}
