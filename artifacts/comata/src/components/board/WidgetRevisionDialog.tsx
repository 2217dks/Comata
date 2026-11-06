import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export function WidgetRevisionDialog({ open, onOpenChange, originalPrompt, onSubmit }: {
  open: boolean; onOpenChange: (open: boolean) => void;
  originalPrompt: string; onSubmit: (change: string) => void;
}) {
  const [change, setChange] = useState('');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] max-w-lg overflow-y-auto" onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>Edit widget</DialogTitle>
          <DialogDescription>Describe changes to the current widget. Your original creation prompt stays unchanged.</DialogDescription>
        </DialogHeader>
        <details className="min-w-0 rounded-lg border p-3 text-xs">
          <summary className="cursor-pointer font-medium">Original creation prompt</summary>
          <p className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">{originalPrompt}</p>
        </details>
        <form className="space-y-3" onSubmit={e => {
          e.preventDefault();
          if (!change.trim()) return;
          onSubmit(change.trim());
          setChange('');
          onOpenChange(false);
        }}>
          <label className="block text-sm font-medium" htmlFor="widget-change-request">What would you like to change?</label>
          <textarea id="widget-change-request" autoFocus value={change} onChange={e => setChange(e.target.value)}
            rows={5} maxLength={2000} placeholder="For example, add a speed slider and show the velocity."
            className="w-full resize-y rounded-lg border bg-background p-3 text-sm outline-none focus:ring-2 focus:ring-primary"
            data-testid="input-widget-change" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => onOpenChange(false)} className="rounded-lg border px-3 py-2 text-sm">Cancel</button>
            <button type="submit" disabled={!change.trim()} className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-40" data-testid="button-widget-apply">Apply changes</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
