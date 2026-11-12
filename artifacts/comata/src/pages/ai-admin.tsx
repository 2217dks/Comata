import { useState } from 'react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { ShieldAlert, ShieldCheck, Trash2, UserPlus, ArrowLeft, Globe2 } from 'lucide-react';
import {
  useGetProfile, useListAiAccess, useGrantAiAccess, useRevokeAiAccess, getGetProfileQueryKey, getListAiAccessQueryKey,
  useGetAiAccessSettings, useUpdateAiAccessSettings, getGetAiAccessSettingsQueryKey,
} from '@workspace/api-client-react';
import { Skeleton } from '@/components/ui/skeleton';
import { Wordmark } from '@/components/brand';
import { UserMenu } from '@/components/user-menu';
import { useToast } from '@/hooks/use-toast';
import { errorMessage } from '@/lib/api-errors';

export default function AiAdminPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const profile = useGetProfile({ query: { queryKey: getGetProfileQueryKey(), retry: false } });
  const isAdmin = !!profile.data?.isAdmin;
  const list = useListAiAccess({ query: { enabled: isAdmin, queryKey: getListAiAccessQueryKey() } });
  const settings = useGetAiAccessSettings({ query: { enabled: isAdmin, queryKey: getGetAiAccessSettingsQueryKey(), retry: false } });
  const [email, setEmail] = useState('');
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: getListAiAccessQueryKey() });
    qc.invalidateQueries({ queryKey: getGetAiAccessSettingsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetProfileQueryKey() });
  };
  const grant = useGrantAiAccess({ mutation: { onSuccess: () => { setEmail(''); invalidate(); toast({ title: 'Access granted' }); }, onError: (e) => toast({ title: 'Could not grant access', description: errorMessage(e), variant: 'destructive' }) } });
  const revoke = useRevokeAiAccess({ mutation: { onSuccess: () => { invalidate(); toast({ title: 'Access revoked' }); }, onError: (e) => toast({ title: 'Could not revoke', description: errorMessage(e), variant: 'destructive' }) } });
  const updateSettings = useUpdateAiAccessSettings({
    mutation: {
      onSuccess: (data) => {
        qc.setQueryData(getGetAiAccessSettingsQueryKey(), data);
        qc.invalidateQueries({ queryKey: getGetProfileQueryKey() });
        toast({ title: data.allowEveryone ? 'Generation opened to everyone' : 'Generation restricted to admins and allowlisted users' });
      },
      onError: (e) => toast({ title: 'Could not update AI access', description: errorMessage(e), variant: 'destructive' }),
    },
  });

  return (
    <div className="graph-paper min-h-[100dvh]">
      <header className="border-b border-[#1d2638]/10 bg-[#fbf6ea]/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-4 px-4">
          <Link href="/notebooks" data-testid="link-logo"><Wordmark /></Link>
          <div className="flex-1" />
          <UserMenu profile={profile.data ?? null} />
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-10">
        <Link href="/notebooks" className="inline-flex items-center gap-1 text-sm text-[#1d2638]/60 hover:text-[#1d2638]" data-testid="link-back"><ArrowLeft className="h-4 w-4" />Notebooks</Link>
        <h1 className="mt-3 font-display text-4xl">AI widget access</h1>
        <p className="mt-2 max-w-xl text-[#1d2638]/65">Generating widgets costs real model calls, so it is limited to an allowlist of email addresses. Admins manage that list here.</p>

        {profile.isLoading ? (
          <Skeleton className="mt-8 h-40 rounded-2xl bg-[#1d2638]/[.07]" />
        ) : !isAdmin ? (
          <div className="mt-8 rounded-2xl border border-[#1d2638]/10 bg-[#fbf6ea] p-6" data-testid="panel-locked">
            <ShieldAlert className="h-6 w-6 text-[#ec5a3b]" />
            <h2 className="mt-2 font-display text-2xl">You are not an administrator</h2>
            <p className="mt-2 text-sm text-[#1d2638]/70">
              Admin rights are assigned on the server, not in the app: whoever deploys Comata lists administrator emails in the server configuration. If this is your deployment, add your account email there and reload this page.
            </p>
            <p className="mt-3 text-sm text-[#1d2638]/70">
              Your AI access right now: <b data-testid="text-can-generate">{profile.data?.canGenerate ? 'allowed' : 'not allowed'}</b>
              {profile.data?.email && <> for <span className="font-mono">{profile.data.email}</span></>}.
              {!profile.data?.canGenerate && ' Ask an administrator to add you.'}
            </p>
          </div>
        ) : (
          <div className="mt-8 space-y-6">
            <section className="flex items-center gap-4 rounded-2xl border border-[#1d2638]/10 bg-[#fbf6ea] p-5" aria-labelledby="ai-global-access-title">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#ec5a3b]/10 text-[#ec5a3b]">
                <Globe2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 id="ai-global-access-title" className="font-semibold">Allow generation for everyone</h2>
                <p className="mt-1 text-sm text-[#1d2638]/65">
                  When on, every signed-in user can generate custom elements. AI calls use your configured model account; the per-account rate limit still applies.
                </p>
                <p className="mt-2 text-xs font-medium text-[#1d2638]/60" aria-live="polite">
                  {settings.data
                    ? settings.data.allowEveryone ? 'On — all signed-in users have access.' : 'Off — admins and allowlisted users have access.'
                    : settings.isError ? 'Could not load this setting.' : 'Loading access setting…'}
                </p>
                {settings.isError && (
                  <button type="button" onClick={() => settings.refetch()} className="mt-1 text-xs font-semibold text-[#c13a20] underline">
                    Retry
                  </button>
                )}
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Allow custom element generation for everyone"
                aria-checked={settings.data?.allowEveryone ?? false}
                aria-busy={updateSettings.isPending}
                disabled={!settings.data || updateSettings.isPending}
                onClick={() => updateSettings.mutate({ data: { allowEveryone: !settings.data?.allowEveryone } })}
                className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${settings.data?.allowEveryone ? 'bg-[#ec5a3b]' : 'bg-[#1d2638]/20'}`}
                data-testid="switch-ai-access-everyone"
              >
                <span className={`absolute left-1 top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${settings.data?.allowEveryone ? 'translate-x-5' : ''}`} />
              </button>
            </section>
            <form onSubmit={(e) => { e.preventDefault(); const v = email.trim().toLowerCase(); if (/^\S+@\S+\.\S+$/.test(v)) grant.mutate({ data: { email: v } }); else toast({ title: 'Enter a valid email', variant: 'destructive' }); }}
              className="flex gap-2 rounded-2xl border border-[#1d2638]/10 bg-[#fbf6ea] p-2">
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teacher@school.edu" className="flex-1 bg-transparent px-2 outline-none" data-testid="input-grant-email" />
              <button type="submit" disabled={grant.isPending} className="inline-flex items-center gap-2 rounded-xl bg-[#ec5a3b] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" data-testid="button-grant">
                <UserPlus className="h-4 w-4" />Grant
              </button>
            </form>
            <div className="overflow-hidden rounded-2xl border border-[#1d2638]/10 bg-[#fbf6ea]">
              <div className="flex items-center gap-2 border-b border-[#1d2638]/10 px-4 py-2.5 text-xs uppercase tracking-[.16em] text-[#1d2638]/55"><ShieldCheck className="h-4 w-4" />Allowlist</div>
              {list.isLoading ? (
                <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}</div>
              ) : list.isError ? (
                <p className="p-4 text-sm text-[#c13a20]">Could not load. <button className="underline" onClick={() => list.refetch()}>Retry</button></p>
              ) : !list.data?.length ? (
                <p className="p-6 text-center text-sm text-[#1d2638]/60">No one is on the list yet. Admins can always generate.</p>
              ) : (
                <ul>
                  {list.data.map((a) => (
                    <li key={a.email} className="flex items-center gap-3 border-b border-[#1d2638]/5 px-4 py-2.5 last:border-0" data-testid={`row-access-${a.email}`}>
                      <span className="flex-1 truncate font-mono text-sm">{a.email}</span>
                      <span className="text-xs text-[#1d2638]/50">{format(new Date(a.createdAt), 'd MMM yyyy')}</span>
                      <button type="button" disabled={revoke.isPending} onClick={() => revoke.mutate({ email: a.email })} className="grid h-8 w-8 place-items-center rounded-lg text-[#c13a20] hover:bg-[#c13a20]/10" data-testid={`button-revoke-${a.email}`}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
