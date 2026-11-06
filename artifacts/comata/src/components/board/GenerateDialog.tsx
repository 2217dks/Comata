import { useState } from 'react';
import { Link } from 'wouter';
import { Sparkles, Library, Lock } from 'lucide-react';
import { useListGeneratedElements, getListGeneratedElementsQueryKey, type GeneratedElement } from '@workspace/api-client-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDistanceToNow } from 'date-fns';

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  demo: boolean;
  canGenerate: boolean;
  onGenerate: (prompt: string) => void;
  onSpawn: (g: GeneratedElement) => void;
};

const IDEAS = [
  'A projectile simulator with sliders for launch angle and speed',
  'An interactive unit circle showing sin and cos as the angle changes',
  'A bubble sort visualizer with step and reset buttons',
];

export function GenerateDialog({ open, onOpenChange, demo, canGenerate, onGenerate, onSpawn }: Props) {
  const [prompt, setPrompt] = useState('');
  const enabled = open && !demo && canGenerate;
  const lib = useListGeneratedElements({ query: { enabled, queryKey: getListGeneratedElementsQueryKey() } });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl bg-[#fbf6ea]">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">Describe a widget</DialogTitle>
          <DialogDescription>
            Comata writes a small self-contained interactive page and drops it on the board. Widgets run sandboxed, with no network access.
          </DialogDescription>
        </DialogHeader>
        {demo ? (
          <Gate title="Sign in to generate widgets" body="AI widgets are saved to your private library, so they need an account." cta />
        ) : !canGenerate ? (
          <Gate title="Generation is invite-only here" body="An administrator of this Comata server needs to add your email to the AI allowlist. Ask them to visit the AI access page." />
        ) : (
          <div className="space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!prompt.trim()) return;
                onGenerate(prompt.trim());
                setPrompt('');
                onOpenChange(false);
              }}
              className="space-y-2"
            >
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                maxLength={2000}
                rows={4}
                autoFocus
                placeholder="What should your students be able to poke at?"
                className="w-full resize-none rounded-xl border border-[#1d2638]/15 bg-white/60 p-3 text-sm outline-none focus:border-[#ec5a3b]"
                data-testid="input-generate-prompt"
              />
              <div className="flex flex-wrap gap-1.5">
                {IDEAS.map((i) => (
                  <button key={i} type="button" onClick={() => setPrompt(i)} className="rounded-full border border-[#1d2638]/15 px-2.5 py-1 text-[11px] text-[#1d2638]/70 hover:border-[#ec5a3b] hover:text-[#1d2638]">
                    {i}
                  </button>
                ))}
              </div>
              <button type="submit" disabled={!prompt.trim()} className="inline-flex items-center gap-2 rounded-xl bg-[#ec5a3b] px-4 py-2 text-sm font-semibold text-[#fff8ee] transition active:scale-95 disabled:opacity-40" data-testid="button-generate">
                <Sparkles className="h-4 w-4" /> Generate
              </button>
            </form>
            <div>
              <div className="mb-2 flex items-center gap-2 text-xs uppercase tracking-[.16em] text-[#1d2638]/50"><Library className="h-3.5 w-3.5" /> Your library</div>
              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {lib.isLoading && [0, 1, 2].map((i) => <Skeleton key={i} className="h-12 w-full" />)}
                {lib.isError && <p className="text-sm text-destructive">Could not load your library. <button className="underline" onClick={() => lib.refetch()}>Retry</button></p>}
                {lib.data && lib.data.length === 0 && <p className="rounded-lg border border-dashed p-3 text-sm text-[#1d2638]/60">Widgets you generate are kept here so you can reuse them in any notebook.</p>}
                {lib.data?.map((g) => (
                  <button key={g.id} type="button" onClick={() => { onSpawn(g); onOpenChange(false); }} className="flex w-full items-start gap-3 rounded-lg border border-transparent p-2 text-left hover:border-[#1d2638]/10 hover:bg-white/60" data-testid={`button-spawn-${g.id}`}>
                    <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#ec5a3b]" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{g.title}</span>
                      <span className="block truncate text-xs text-[#1d2638]/60">{g.description || g.prompt}</span>
                    </span>
                    <span className="shrink-0 text-[10px] text-[#1d2638]/40">{formatDistanceToNow(new Date(g.createdAt), { addSuffix: true })}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Gate({ title, body, cta }: { title: string; body: string; cta?: boolean }) {
  return (
    <div className="rounded-xl border border-dashed border-[#1d2638]/20 p-5 text-center">
      <Lock className="mx-auto h-5 w-5 text-[#1d2638]/50" />
      <div className="mt-2 font-display text-lg">{title}</div>
      <p className="mt-1 text-sm text-[#1d2638]/65">{body}</p>
      {cta && (
        <Link href="/sign-in" className="mt-3 inline-block rounded-xl bg-[#1d2638] px-4 py-2 text-sm font-semibold text-[#fbf6ea]" data-testid="link-generate-signin">Sign in</Link>
      )}
    </div>
  );
}
