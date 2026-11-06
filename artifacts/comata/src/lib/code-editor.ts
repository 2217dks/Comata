import { EditorView } from '@codemirror/view';
import { python } from '@codemirror/lang-python';
import { javascript } from '@codemirror/lang-javascript';
import { java } from '@codemirror/lang-java';
import { cpp } from '@codemirror/lang-cpp';
import { go } from '@codemirror/lang-go';
import { rust } from '@codemirror/lang-rust';

export function codeLanguage(lang: string) {
  switch (lang) {
    case 'python': return python();
    case 'javascript': return javascript();
    case 'typescript': return javascript({ typescript: true });
    case 'java': return java();
    case 'c':
    case 'cpp': return cpp();
    case 'go': return go();
    case 'rust': return rust();
    default: return [];
  }
}
export const lightTheme = EditorView.theme({
  '&': { color: '#1d2638', backgroundColor: 'transparent' },
  '.cm-gutters': { backgroundColor: 'transparent', color: '#a39b88', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'rgba(236,90,59,.06)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#ec5a3b' },
  '.cm-cursor': { borderLeftColor: '#ec5a3b', borderLeftWidth: '2px' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'rgba(95,191,178,.25) !important' },
});
export const darkTheme = EditorView.theme({
  '&': { color: '#e9e6da', backgroundColor: 'transparent' },
  '.cm-gutters': { backgroundColor: 'transparent', color: '#5d6679', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,.04)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#f08a6b' },
  '.cm-cursor': { borderLeftColor: '#f08a6b', borderLeftWidth: '2px' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'rgba(95,191,178,.3) !important' },
}, { dark: true });
