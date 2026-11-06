import { cn } from '@/lib/utils';

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn('h-8 w-8', className)} aria-hidden>
      <rect width="64" height="64" rx="16" fill="#1d2638" />
      <path d="M14 44 C 22 16, 30 16, 34 32 S 46 50, 52 20" fill="none" stroke="#ec5a3b" strokeWidth="5" strokeLinecap="round" />
      <circle cx="52" cy="20" r="4.5" fill="#f5cf55" />
      <path d="M12 50 H52" stroke="#5fbfb2" strokeWidth="2.5" strokeLinecap="round" opacity=".8" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <LogoMark className="h-7 w-7" />
      <span className="font-display text-[1.35rem] font-semibold tracking-tight leading-none">
        Comata<span className="text-primary">.</span>
      </span>
    </span>
  );
}
