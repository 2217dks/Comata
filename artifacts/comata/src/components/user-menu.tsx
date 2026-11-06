import { useClerk } from '@clerk/react';
import { useLocation } from 'wouter';
import { LogOut, ShieldCheck, NotebookPen } from 'lucide-react';
import type { Profile } from '@workspace/api-client-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

export function UserMenu({ profile }: { profile: Profile | null }) {
  const { signOut } = useClerk();
  const [, navigate] = useLocation();
  const initials = (profile?.name || profile?.email || '?').split(/[\s@]+/).map((x) => x[0]).join('').slice(0, 2).toUpperCase();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="grid h-8 w-8 place-items-center rounded-full bg-[#1f8a7d] text-xs font-bold text-white ring-2 ring-[#fbf6ea] transition hover:brightness-110" data-testid="button-user-menu">
          {initials}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 bg-[#fbf6ea]">
        <DropdownMenuLabel>
          <div className="truncate text-sm" data-testid="text-user-name">{profile?.name || 'Signed in'}</div>
          <div className="truncate text-xs font-normal text-muted-foreground">{profile?.email}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate('/notebooks')} data-testid="menu-notebooks"><NotebookPen className="mr-2 h-4 w-4" />Notebooks</DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate('/ai-admin')} data-testid="menu-ai-admin"><ShieldCheck className="mr-2 h-4 w-4" />AI access</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => signOut({ redirectUrl: basePath || '/' })} data-testid="menu-sign-out"><LogOut className="mr-2 h-4 w-4" />Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
