import { useState } from 'react';
import {
  MousePointer2, PenLine, Highlighter, Minus, MoveUpRight, Square, Circle, Type, StickyNote, Code2,
  FunctionSquare, ImagePlus, Sparkles, Undo2, Redo2, Lasso, BoxSelect, ChevronUp,
} from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { Tool } from './tools';
import { cn } from '@/lib/utils';

type Props = {
  tool: Tool;
  setTool: (t: Tool) => void;
  shapeKind: 'rect' | 'ellipse';
  setShapeKind: (k: 'rect' | 'ellipse') => void;
  selectMode: 'rect' | 'lasso';
  setSelectMode: (m: 'rect' | 'lasso') => void;
  onImage: () => void;
  onGenerate: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  imageNote?: string | null;
  imageDisabled?: boolean;
};

function DockButton({ active, label, kbd, onClick, children, testId, disabled }: {
  active?: boolean; label: string; kbd?: string; onClick: () => void; children: React.ReactNode; testId: string; disabled?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          className={cn(
            'relative grid h-10 w-10 place-items-center rounded-xl transition-all duration-150 active:scale-90 disabled:opacity-30',
            active ? 'bg-[#1d2638] text-[#fbf6ea] shadow-[0_6px_14px_-6px_rgba(29,38,56,.7)]' : 'text-[#1d2638]/75 hover:bg-[#1d2638]/[.07] hover:text-[#1d2638]',
          )}
          data-testid={testId}
        >
          {children}
          {active && <span className="absolute -bottom-1 h-1 w-1 rounded-full bg-[#ec5a3b]" />}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="flex items-center gap-2">
        {label}
        {kbd && <kbd className="rounded border px-1 font-mono text-[10px] opacity-70">{kbd}</kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

export function Dock(p: Props) {
  const [sub, setSub] = useState<null | 'shape' | 'select'>(null);
  const Sep = () => <span className="mx-1 h-6 w-px bg-[#1d2638]/12" />;
  return (
    <div className="pointer-events-auto relative flex items-center gap-0.5 rounded-2xl border border-[#1d2638]/10 bg-[#fbf6ea]/95 p-1.5 shadow-[0_18px_40px_-20px_rgba(29,38,56,.55)] backdrop-blur" data-testid="dock">
      {sub && (
        <div className="absolute bottom-full left-1/2 mb-2 flex -translate-x-1/2 gap-1 rounded-xl border border-[#1d2638]/10 bg-[#fbf6ea] p-1 shadow-lg rise">
          {sub === 'shape' ? (
            <>
              <DockButton label="Rectangle" kbd="R" active={p.shapeKind === 'rect'} onClick={() => { p.setShapeKind('rect'); p.setTool('shape'); setSub(null); }} testId="tool-rect"><Square className="h-4 w-4" /></DockButton>
              <DockButton label="Ellipse" kbd="O" active={p.shapeKind === 'ellipse'} onClick={() => { p.setShapeKind('ellipse'); p.setTool('shape'); setSub(null); }} testId="tool-ellipse"><Circle className="h-4 w-4" /></DockButton>
            </>
          ) : (
            <>
              <DockButton label="Rectangle select" active={p.selectMode === 'rect'} onClick={() => { p.setSelectMode('rect'); p.setTool('select'); setSub(null); }} testId="tool-select-rect"><BoxSelect className="h-4 w-4" /></DockButton>
              <DockButton label="Lasso select" active={p.selectMode === 'lasso'} onClick={() => { p.setSelectMode('lasso'); p.setTool('select'); setSub(null); }} testId="tool-select-lasso"><Lasso className="h-4 w-4" /></DockButton>
            </>
          )}
        </div>
      )}
      <div className="relative">
        <DockButton label={p.selectMode === 'lasso' ? 'Select (lasso)' : 'Select'} kbd="V" active={p.tool === 'select'} onClick={() => { p.setTool('select'); setSub(null); }} testId="tool-select">
          {p.selectMode === 'lasso' ? <Lasso className="h-[18px] w-[18px]" /> : <MousePointer2 className="h-[18px] w-[18px]" />}
        </DockButton>
        <button type="button" onClick={() => setSub(sub === 'select' ? null : 'select')} className="absolute -right-0.5 top-0 rounded p-0.5 text-[#1d2638]/50 hover:text-[#1d2638]" data-testid="button-select-sub"><ChevronUp className="h-2.5 w-2.5" /></button>
      </div>
      <Sep />
      <DockButton label="Pen" kbd="P" active={p.tool === 'pen'} onClick={() => p.setTool('pen')} testId="tool-pen"><PenLine className="h-[18px] w-[18px]" /></DockButton>
      <DockButton label="Highlighter" kbd="H" active={p.tool === 'highlighter'} onClick={() => p.setTool('highlighter')} testId="tool-highlighter"><Highlighter className="h-[18px] w-[18px]" /></DockButton>
      <DockButton label="Line" kbd="L" active={p.tool === 'line'} onClick={() => p.setTool('line')} testId="tool-line"><Minus className="h-[18px] w-[18px] -rotate-45" /></DockButton>
      <DockButton label="Arrow" kbd="A" active={p.tool === 'arrow'} onClick={() => p.setTool('arrow')} testId="tool-arrow"><MoveUpRight className="h-[18px] w-[18px]" /></DockButton>
      <div className="relative">
        <DockButton label={p.shapeKind === 'rect' ? 'Rectangle' : 'Ellipse'} kbd={p.shapeKind === 'rect' ? 'R' : 'O'} active={p.tool === 'shape'} onClick={() => p.setTool('shape')} testId="tool-shape">
          {p.shapeKind === 'rect' ? <Square className="h-[18px] w-[18px]" /> : <Circle className="h-[18px] w-[18px]" />}
        </DockButton>
        <button type="button" onClick={() => setSub(sub === 'shape' ? null : 'shape')} className="absolute -right-0.5 top-0 rounded p-0.5 text-[#1d2638]/50 hover:text-[#1d2638]" data-testid="button-shape-sub"><ChevronUp className="h-2.5 w-2.5" /></button>
      </div>
      <DockButton label="Text" kbd="T" active={p.tool === 'text'} onClick={() => p.setTool('text')} testId="tool-text"><Type className="h-[18px] w-[18px]" /></DockButton>
      <DockButton label="Sticky note" kbd="S" active={p.tool === 'sticky'} onClick={() => p.setTool('sticky')} testId="tool-sticky"><StickyNote className="h-[18px] w-[18px]" /></DockButton>
      <Sep />
      <DockButton label="Code" active={p.tool === 'code'} onClick={() => p.setTool('code')} testId="tool-code"><Code2 className="h-[18px] w-[18px]" /></DockButton>
      <DockButton label="Math graph" active={p.tool === 'math'} onClick={() => p.setTool('math')} testId="tool-math"><FunctionSquare className="h-[18px] w-[18px]" /></DockButton>
      <DockButton label={p.imageNote ?? (p.imageDisabled ? 'Importing PDF…' : 'Image or PDF')} onClick={p.onImage} disabled={p.imageDisabled} testId="tool-image"><ImagePlus className="h-[18px] w-[18px]" /></DockButton>
      <DockButton label="AI widget" onClick={p.onGenerate} testId="tool-generate"><Sparkles className="h-[18px] w-[18px] text-[#ec5a3b]" /></DockButton>
      <Sep />
      <DockButton label="Undo" kbd="Ctrl Z" onClick={p.undo} disabled={!p.canUndo} testId="button-undo"><Undo2 className="h-[18px] w-[18px]" /></DockButton>
      <DockButton label="Redo" kbd="Ctrl Shift Z" onClick={p.redo} disabled={!p.canRedo} testId="button-redo"><Redo2 className="h-[18px] w-[18px]" /></DockButton>
    </div>
  );
}
