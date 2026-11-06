import { memo, useMemo, useState } from 'react';
import { Plus, Copy, Trash2, Palette } from 'lucide-react';
import type { ComataElement, ComataPage } from '@/lib/notebook';
import { PAGE_W, PAGE_H, defaultInkFor, surfaceColor } from '@/lib/geometry';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ElementView } from './ElementView';
import { PAGE_SWATCHES } from './tools';
import { cn } from '@/lib/utils';

const THUMB_W = 176;
const SCALE = THUMB_W / PAGE_W;

const Thumb = memo(function Thumb({ page, elements }: { page: ComataPage; elements: ComataElement[] }) {
  const sorted = useMemo(() => [...elements].sort((a, b) => a.z - b.z), [elements]);
  const ink = defaultInkFor(page.background);
  return (
    <div className="relative overflow-hidden" style={{ width: THUMB_W, height: PAGE_H * SCALE, background: surfaceColor(page.background) }}>
      <div style={{ position: 'absolute', left: 0, top: 0, width: PAGE_W, height: PAGE_H, transform: `scale(${SCALE})`, transformOrigin: '0 0' }}>
        {sorted.map((el, i) => <ElementView key={el.id} el={el} rank={i} thumb defaultInk={ink} />)}
      </div>
    </div>
  );
});

type Props = {
  pages: ComataPage[];
  elements: ComataElement[];
  current: string | null;
  onSelect: (id: string) => void;
  canEdit: boolean;
  addPage: () => string;
  duplicatePage: (id: string) => string;
  deletePage: (id: string) => void;
  reorderPages: (ids: string[]) => void;
  setPageBackground: (id: string, color: string) => void;
};

export function PageSidebar(p: Props) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const byPage = useMemo(() => {
    const m = new Map<string, ComataElement[]>();
    for (const e of p.elements) {
      if (!e.pageId) continue;
      if (!m.has(e.pageId)) m.set(e.pageId, []);
      m.get(e.pageId)!.push(e);
    }
    return m;
  }, [p.elements]);

  return (
    <aside className="pointer-events-auto flex h-full w-[220px] shrink-0 flex-col border-r border-[#1d2638]/10 bg-[#f1ead9]/90" data-testid="page-sidebar">
      <div className="flex items-center justify-between px-4 pb-2 pt-3">
        <span className="font-display text-sm italic text-[#1d2638]/70">Pages</span>
        {p.canEdit && (
          <button type="button" onClick={() => p.onSelect(p.addPage())} className="grid h-7 w-7 place-items-center rounded-lg text-[#1d2638] hover:bg-[#1d2638]/10" title="Add page" data-testid="button-add-page">
            <Plus className="h-4 w-4" />
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-6">
        {p.pages.map((page, i) => (
          <div
            key={page.id}
            draggable={p.canEdit}
            onDragStart={() => setDragId(page.id)}
            onDragOver={(e) => { if (dragId) { e.preventDefault(); setOverId(page.id); } }}
            onDragEnd={() => { setDragId(null); setOverId(null); }}
            onDrop={() => {
              if (!dragId || dragId === page.id) return;
              const ids = p.pages.map((x) => x.id).filter((x) => x !== dragId);
              ids.splice(ids.indexOf(page.id) + (p.pages.findIndex((x) => x.id === dragId) < i ? 1 : 0), 0, dragId);
              p.reorderPages(ids);
              setDragId(null); setOverId(null);
            }}
            className={cn('group relative flex gap-2 transition-transform', dragId === page.id && 'opacity-40', overId === page.id && dragId !== page.id && 'translate-y-1')}
          >
            <span className={cn('w-4 pt-1 text-right font-mono text-[11px]', p.current === page.id ? 'text-[#ec5a3b]' : 'text-[#1d2638]/45')}>{i + 1}</span>
            <button
              type="button"
              onClick={() => p.onSelect(page.id)}
              className={cn('overflow-hidden rounded-md text-left shadow-sm ring-offset-2 ring-offset-[#f1ead9] transition-shadow', p.current === page.id ? 'ring-2 ring-[#ec5a3b]' : 'ring-1 ring-[#1d2638]/10 hover:ring-[#1d2638]/30')}
              data-testid={`button-page-${i + 1}`}
            >
              <Thumb page={page} elements={byPage.get(page.id) ?? []} />
            </button>
            {p.canEdit && (
              <div className="absolute right-1 top-1 flex gap-0.5 rounded-md bg-[#fbf6ea]/95 p-0.5 opacity-0 shadow transition-opacity group-hover:opacity-100">
                <Popover>
                  <PopoverTrigger asChild>
                    <button type="button" className="grid h-6 w-6 place-items-center rounded hover:bg-[#1d2638]/10" title="Background" data-testid={`button-page-bg-${i + 1}`}><Palette className="h-3 w-3" /></button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-2" side="right">
                    <div className="flex gap-1.5">
                      {PAGE_SWATCHES.map((c) => (
                        <button key={c} type="button" onClick={() => p.setPageBackground(page.id, c)} className={cn('h-6 w-6 rounded-full border border-black/15', page.background === c && 'ring-2 ring-[#ec5a3b] ring-offset-1')} style={{ background: c }} data-testid={`swatch-page-${c.slice(1)}`} />
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
                <button type="button" onClick={() => p.onSelect(p.duplicatePage(page.id))} className="grid h-6 w-6 place-items-center rounded hover:bg-[#1d2638]/10" title="Duplicate" data-testid={`button-dup-page-${i + 1}`}><Copy className="h-3 w-3" /></button>
                <button
                  type="button"
                  disabled={p.pages.length <= 1}
                  onClick={() => {
                    const next = p.pages[i + 1] ?? p.pages[i - 1];
                    p.deletePage(page.id);
                    if (next && p.current === page.id) p.onSelect(next.id);
                  }}
                  className="grid h-6 w-6 place-items-center rounded text-[#c13a20] hover:bg-[#c13a20]/10 disabled:opacity-30"
                  title={p.pages.length <= 1 ? 'The last page cannot be deleted' : 'Delete page'}
                  data-testid={`button-delete-page-${i + 1}`}
                ><Trash2 className="h-3 w-3" /></button>
              </div>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
