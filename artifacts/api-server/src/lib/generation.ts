import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { widgetProblem } from "./widget-validation";
import { widgetRequest, WIDGET_SYSTEM, type WidgetRequestOptions } from "./widget-prompt";

export async function generateWidget(prompt: string, previousHtml?: string, options: WidgetRequestOptions = {}) {
  if (!process.env.GEMINI_API_KEY) throw Object.assign(new Error("AI Create is not configured."), { status: 503 });
  const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 120_000 } });
  const request = widgetRequest(prompt, previousHtml, options);
  let problem = "";
  let html = "";
  const deadline = AbortSignal.timeout(120_000);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await client.models.generateContent({
      model: "gemini-3.5-flash-lite",
      config: { systemInstruction: WIDGET_SYSTEM, maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL }, temperature: 0.3, abortSignal: deadline },
      contents: [{
        role: "user",
        parts: [{ text: attempt ? `${request}\nValidation feedback: ${problem}\nReturn a shorter complete document fixing this, using only HTML, CSS and vanilla JavaScript.` : request }],
      }],
    });
    html = (result.text || "").trim().replace(/^```(?:html)?\s*/i, "").replace(/\s*```$/, "");
    problem = result.candidates?.[0]?.finishReason === "MAX_TOKENS"
      ? "The output was truncated. Simplify and shorten the document."
      : widgetProblem(html) || "";
    if (!problem) break;
  }
  if (problem) throw Object.assign(new Error(`The widget could not be generated: ${problem}`), { status: 502 });
  const title = html.match(/<!--\s*title:\s*([\s\S]*?)-->/i)?.[1].trim().slice(0, 100) || "Interactive exploration";
  const description = html.match(/<!--\s*description:\s*([\s\S]*?)-->/i)?.[1].trim().slice(0, 500) || "An interactive teaching element.";
  return { html, title, description };
}
