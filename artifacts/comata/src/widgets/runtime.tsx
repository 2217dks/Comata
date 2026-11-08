/**
 * This entry is bundled into an IIFE, then inlined inside opaque-origin
 * srcdoc frames. Never import app services, auth, or notebook state here.
 */
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import CodeMirror from '@uiw/react-codemirror';
import { EditorView } from '@codemirror/view';
import { codeLanguage, lightTheme, darkTheme } from '@/lib/code-editor';
import { compileExpression, createEvaluationScope, PLOT_COLORS } from '@/lib/math-engine';
import { Plot2D, Plot3D } from '@/components/board/MathElement';

type GraphOptions = {
  expressions?: string[];
  mode?: '2d' | '3d';
  parameters?: Record<string, number>;
  dark?: boolean;
};
type CodeOptions = {
  source?: string;
  language?: string;
  readOnly?: boolean;
  dark?: boolean;
  onChange?: (source: string) => void;
};
function mount(target: HTMLElement): Root {
  if (!(target instanceof HTMLElement)) throw new Error('Provide an existing HTML container to Comata.');
  target.classList.add('comata-native');
  if (!target.style.height) target.style.height = '280px';
  target.style.minHeight = '120px';
  target.style.overflow = 'hidden';
  return createRoot(target);
}
function createGraph(target: HTMLElement, initial: GraphOptions = {}) {
  let options = initial;
  const root = mount(target);
  const render = () => {
    const mode = options.mode === '3d' ? '3d' : '2d';
    const exprs = (options.expressions ?? ['sin(x)']).slice(0, 12).map((expression, i) => ({
      id: String(i), expression, visible: true, color: PLOT_COLORS[i % PLOT_COLORS.length],
    }));
    const compiled = Object.fromEntries(exprs.map(e => [e.id, { compiled: compileExpression(e.expression, mode) }]));
    const defaults = Object.fromEntries(Object.values(compiled).flatMap(c => c.compiled.params.map(name => [name, 1])));
    const scope = { ...defaults, ...options.parameters };
    flushSync(() => root.render(mode === '3d'
      ? <Plot3D exprs={exprs} compiled={compiled} scope={scope} interactive dark={!!options.dark} adjusting={false} />
      : <Plot2D exprs={exprs} compiled={compiled} scope={scope} interactive dark={!!options.dark} />));
  };
  render();
  return { update(next: GraphOptions) { options = { ...options, ...next }; render(); }, destroy() { root.unmount(); } };
}
function createCodeEditor(target: HTMLElement, options: CodeOptions = {}) {
  const root = mount(target);
  let source = options.source ?? '';
  const render = () => {
    target.style.background = options.dark ? '#111826' : '#fffdf7';
    flushSync(() => root.render(<CodeMirror value={source} height="100%" style={{ height: '100%' }}
      extensions={[codeLanguage(options.language ?? 'python'), options.dark ? darkTheme : lightTheme, EditorView.lineWrapping]}
      readOnly={!!options.readOnly} editable={!options.readOnly} basicSetup={{ foldGutter: true }}
      onChange={value => { source = value; options.onChange?.(value); }} />));
  };
  render();
  return {
    getValue() { return source; },
    setValue(value: string) { source = String(value); render(); },
    destroy() { root.unmount(); },
  };
}
// Small, scoped styles needed by the reused native plots; no external CSS.
const style = document.createElement('style');
style.textContent = `.comata-native{position:relative;box-sizing:border-box}
.comata-native .h-full{height:100%}.comata-native .w-full{width:100%}
.comata-native .relative{position:relative}.comata-native .absolute{position:absolute}
.comata-native .block{display:block}.comata-native .grid{display:grid}
.comata-native .place-items-center{place-items:center}
.comata-native .bottom-2{bottom:8px}.comata-native .right-2{right:8px}
.comata-native button{border:1px solid #9aa6a0;border-radius:5px;padding:4px;background:#fffdf7;color:#1d2638}
.comata-native svg{width:14px;height:14px}.comata-native .cm-editor{height:100%}
.comata-native .cm-scroller{overflow:auto;font:12px/1.5 monospace}`;
document.head.append(style);
const toolkit = Object.freeze({
  version: 1, createGraph, createCodeEditor,
  evaluate(expression: string, scope: Record<string, number> = {}) { return compileExpression(expression, '3d').fn(createEvaluationScope(scope)); },
});
Object.defineProperty(window, 'Comata', { value: toolkit, writable: false, configurable: false });
