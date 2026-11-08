import { createContext, useContext } from 'react';
import type { ComataElement, Peer, PeerSelection } from '@/lib/notebook';
import type * as Y from 'yjs';

export type CodeFocusRequest = { id: string; target: "editor" | "stdin"; token: number; clientX?: number; clientY?: number };

export type BoardCtx = {
  notebookId: string;
  demo: boolean;
  canEdit: boolean;
  presenting: boolean;
  /** viewer or present: interactive parts are single-click live */
  canRun: boolean;
  runBlockedReason: string | null;
  signedIn: boolean;
  profileId: string | null;
  canGenerate: boolean;
  dark: boolean;
  peers: Peer[];
  patchElement: (id: string, patch: Partial<ComataElement> & { payload?: Record<string, unknown> }) => void;
  getText: (id: string, field: "text" | "source") => Y.Text | null;
  editText: (id: string, field: "text" | "source", edit: (text: Y.Text) => void) => void;
  setSelectionPresence: (selection: PeerSelection | null) => void;
  exitEntered: () => void;
  undo: () => void;
  redo: () => void;
  onRegenerate: (el: ComataElement, changeRequest?: string, repairError?: string) => void;
};

export const BoardContext = createContext<BoardCtx | null>(null);

export function useBoard() {
  const v = useContext(BoardContext);
  if (!v) throw new Error('BoardContext missing');
  return v;
}

export const LANGUAGES: { id: string; label: string; ext: string }[] = [
  { id: 'python', label: 'Python', ext: 'py' },
  { id: 'javascript', label: 'JavaScript', ext: 'js' },
  { id: 'c', label: 'C', ext: 'c' },
  { id: 'cpp', label: 'C++', ext: 'cpp' },
  { id: 'go', label: 'Go', ext: 'go' },
];

export function extFor(lang: string) {
  return LANGUAGES.find((l) => l.id === lang)?.ext ?? 'txt';
}
