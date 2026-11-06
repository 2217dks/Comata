interface Runtime { language: string; version: string; aliases?: string[] }
export const SUPPORTED_LANGUAGES = new Set(["python", "javascript", "c", "cpp", "go"]);
let cache: { until: number; runtimes: Runtime[] } | undefined;
function runnerUrl(): string {
  const value = process.env.RUNNER_DOMAIN?.trim() || process.env.PISTON_RUNNER_URL?.trim();
  if (!value) throw Object.assign(new Error("Code runner is not connected. Configure RUNNER_DOMAIN and RUNNER_TOKEN for the external Piston sandbox."), { status: 503 });
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    const path = url.pathname.replace(/\/+$/, "");
    url.pathname = path.endsWith("/api/v2") ? path : `${path}/api/v2`;
    return url.toString().replace(/\/$/, "");
  } catch {
    throw Object.assign(new Error("The code runner URL is invalid. Use its domain or Piston /api/v2 base URL."), { status: 503 });
  }
}
function runnerHeaders(): Record<string, string> {
  const token = process.env.RUNNER_TOKEN?.trim();
  return token ? { "X-Runner-Token": token } : {};
}
async function runnerFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const url = `${runnerUrl()}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { ...runnerHeaders(), ...init.headers },
      redirect: "error", // Never forward the runner credential to another host.
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") throw error;
    // Fetch errors can contain the private URL; never forward them to clients.
    throw Object.assign(new Error("Cannot connect to the code runner. Check its URL and availability."), { status: 503 });
  }
  if (!response.ok) {
    const message = response.status === 401 || response.status === 403
      ? "Code runner authentication failed. Check RUNNER_TOKEN."
      : "The code runner is currently unavailable.";
    throw Object.assign(new Error(message), { status: 503 });
  }
  return response;
}
export async function runtimes(): Promise<Runtime[]> {
  if (cache && cache.until > Date.now()) return cache.runtimes;
  const response = await runnerFetch("/runtimes", { signal: AbortSignal.timeout(5000) });
  const result = await response.json() as Runtime[];
  if (!Array.isArray(result) || result.some(r => !r || typeof r.language !== "string" || typeof r.version !== "string" ||
      (r.aliases !== undefined && (!Array.isArray(r.aliases) || r.aliases.some(a => typeof a !== "string"))))) {
    throw new Error("Invalid runner runtime list.");
  }
  cache = { until: Date.now() + 30_000, runtimes: result };
  return result;
}
export async function execute(input: { language: string; source: string; stdin: string; filename: string }) {
  if (!SUPPORTED_LANGUAGES.has(input.language)) {
    throw Object.assign(new Error("This code language is not supported. Choose Python, JavaScript, C, C++, or Go."), { status: 400 });
  }
  const supported = await runtimes();
  const runtime = supported.find(r => r.language === input.language || r.aliases?.includes(input.language));
  if (!runtime) throw Object.assign(new Error("That language is not installed on the code runner."), { status: 400 });
  const start = Date.now();
  const response = await runnerFetch("/execute", {
    method: "POST", headers: { "Content-Type": "application/json" },
    // Allow both the compile and run stages their full 10-second budgets.
    signal: AbortSignal.timeout(25_000),
    body: JSON.stringify({
      language: runtime.language, version: runtime.version,
      files: [{ name: input.filename.replace(/[^a-zA-Z0-9_.-]/g, "_"), content: input.source }],
      stdin: input.stdin, compile_timeout: 10000, run_timeout: 10000,
      compile_memory_limit: 512 * 1024 * 1024, run_memory_limit: 512 * 1024 * 1024,
    }),
  });
  const output = await response.json() as any;
  const result = output?.run || output?.compile;
  if (!result || typeof result !== "object") throw Object.assign(new Error("The code runner returned an invalid execution result."), { status: 502 });
  return {
    stdout: String(result.stdout || "").slice(0, 1_000_000),
    stderr: String(result.stderr || result.message || (result.signal ? `Program stopped (${result.signal}). It may have exceeded its time or memory limit.` : "")).slice(0, 1_000_000),
    exitCode: typeof result.code === "number" ? result.code : result.signal ? 124 : 1,
    timeMs: Date.now() - start,
  };
}
