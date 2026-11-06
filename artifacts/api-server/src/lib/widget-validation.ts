import { Script } from "node:vm";

/** Structural/syntax checks only; never execute model output on the server. */
export function widgetProblem(html: string): string | null {
  if (!html || html.length > 200_000) return "Return a nonempty document under 200,000 characters.";
  if (!/<html\b/i.test(html) || !/<body\b/i.test(html) || !/<\/body\s*>/i.test(html) || !/<\/html\s*>/i.test(html)) {
    return "Return a complete HTML document with closing body and html tags. The previous output was incomplete.";
  }
  if (/<script\b[^>]*\bsrc\s*=/i.test(html) || /<link\b[^>]*\bhref\s*=/i.test(html)) {
    return "External scripts/styles cannot load in the sandbox. Use the preloaded window.Comata toolkit.";
  }
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  if ((html.match(/<script\b/gi) || []).length !== scripts.length) return "Close every script tag.";
  for (const [, attributes, source] of scripts) {
    if (/\btype\s*=\s*["'](?:application\/(?:ld\+)?json|importmap)["']/i.test(attributes)) continue;
    try { new Script(source); }
    catch (error) { return `Fix JavaScript syntax: ${(error as Error).message.slice(0, 200)}. Use plain inline scripts, not modules or imports.`; }
  }
  const body = html.match(/<body\b[^>]*>([\s\S]*)<\/body\s*>/i)?.[1] || "";
  const visible = body.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "").replace(/<!--[\s\S]*?-->/g, "").trim();
  if (!visible) return "The body is empty. Include visible teaching content and working controls.";
  if (/\b(?:window\.)?(?:CodeMirror|Plotly|Desmos|ReactDOM|THREE)\s*[.(]/.test(scripts.map(s => s[2]).join("\n"))) {
    return "Those globals do not exist in the frame. Use Comata.createCodeEditor or Comata.createGraph, not external library globals.";
  }
  return null;
}
