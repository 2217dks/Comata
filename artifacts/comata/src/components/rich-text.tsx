import { memo, useMemo } from 'react';
import katex from 'katex';

/** Renders plain text with inline $...$ and block $$...$$ KaTeX segments. */
export const RichText = memo(function RichText({ text }: { text: string }) {
  const parts = useMemo(() => {
    const out: { type: 'text' | 'math' | 'block'; value: string }[] = [];
    const re = /\$\$([^$]+)\$\$|\$([^$\n]+)\$/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push({ type: 'text', value: text.slice(last, m.index) });
      out.push(m[1] != null ? { type: 'block', value: m[1] } : { type: 'math', value: m[2] });
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
    return out;
  }, [text]);

  return (
    <>
      {parts.map((p, i) => {
        if (p.type === 'text') return <span key={i}>{p.value}</span>;
        let html = '';
        try {
          html = katex.renderToString(p.value, { throwOnError: false, displayMode: p.type === 'block', output: 'html' });
        } catch {
          return <code key={i}>{p.value}</code>;
        }
        return <span key={i} className={p.type === 'block' ? 'block' : 'inline'} dangerouslySetInnerHTML={{ __html: html }} />;
      })}
    </>
  );
});

export function TexInline({ tex, className }: { tex: string; className?: string }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(tex, { throwOnError: false, output: 'html' });
    } catch {
      return tex;
    }
  }, [tex]);
  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
