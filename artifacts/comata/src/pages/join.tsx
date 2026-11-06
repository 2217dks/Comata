import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { useAuth } from '@clerk/react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, Link2Off } from 'lucide-react';
import { useJoinNotebook, getListNotebooksQueryKey } from '@workspace/api-client-react';
import { errorMessage, errorStatus } from '@/lib/api-errors';
import { Wordmark } from '@/components/brand';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

export default function JoinPage() {
  const { token } = useParams<{ token: string }>();
  const { isLoaded, isSignedIn } = useAuth();
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const join = useJoinNotebook();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      sessionStorage.setItem('comata.pendingJoin', token);
      const back = `${window.location.origin}${basePath}/join/${encodeURIComponent(token)}`;
      navigate(`/sign-in?redirect_url=${encodeURIComponent(back)}`, { replace: true });
      return;
    }
    if (started.current) return;
    started.current = true;
    sessionStorage.removeItem('comata.pendingJoin');
    join.mutate(
      { data: { token } },
      {
        onSuccess: (nb) => { qc.invalidateQueries({ queryKey: getListNotebooksQueryKey() }); navigate(`/notebooks/${nb.id}`, { replace: true }); },
        onError: (err) => {
          const st = errorStatus(err);
          setError(st === 404 || st === 403 ? 'This share link is no longer active. The owner may have turned sharing off or reset the link.' : errorMessage(err));
        },
      },
    );
  }, [isLoaded, isSignedIn, token, navigate, join, qc]);

  return (
    <div className="graph-paper grid min-h-[100dvh] place-items-center p-6 text-center">
      <div className="max-w-sm rise">
        <Wordmark className="justify-center" />
        {error ? (
          <>
            <Link2Off className="mx-auto mt-8 h-7 w-7 text-[#ec5a3b]" />
            <h1 className="mt-3 font-display text-3xl">Link did not work</h1>
            <p className="mt-2 text-[#1d2638]/65" data-testid="text-join-error">{error}</p>
            <Link href="/notebooks" className="mt-5 inline-block rounded-xl bg-[#1d2638] px-4 py-2 text-sm text-[#fbf6ea]" data-testid="link-notebooks">Go to notebooks</Link>
          </>
        ) : (
          <>
            <Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-[#ec5a3b]" />
            <p className="mt-3 font-display text-2xl italic">Opening the notebook</p>
          </>
        )}
      </div>
    </div>
  );
}
