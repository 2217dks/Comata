import { createContext, useContext } from 'react';
import type { ComataElement } from '@/lib/notebook';

export type BoardCtx = {
  notebookId: string;
  demo: boolean;
  canEdit: boolean;
  /** viewer or present: interactive parts are single-click live */
  canRun: boolean;
  runBlockedReason: string | null;
  signedIn: boolean;
  profileId: string | null;
  canGenerate: boolean;
  dark: boolean;
  patchElement: (id: string, patch: Partial<ComataElement> & { payload?: Record<string, unknown> }) => void;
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
  { id: 'typescript', label: 'TypeScript', ext: 'ts' },
  { id: 'java', label: 'Java', ext: 'java' },
  { id: 'c', label: 'C', ext: 'c' },
  { id: 'cpp', label: 'C++', ext: 'cpp' },
  { id: 'go', label: 'Go', ext: 'go' },
  { id: 'rust', label: 'Rust', ext: 'rs' },
];

export function extFor(lang: string) {
  return LANGUAGES.find((l) => l.id === lang)?.ext ?? 'txt';
}
