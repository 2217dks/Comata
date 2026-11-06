interface Runtime { language: string; version: string; aliases?: string[] }
let cache: { until: number; runtimes: Runtime[] } | undefined;
function runnerUrl(): string {
  const value = process.env.PISTON_RUNNER_URL;
  if (!value) throw Object.assign(new Error("Code runner is not connected. Configure PISTON_RUNNER_URL for a trusted external Piston sandbox."), { status: 503, code: "RUNNER_OFFLINE" });
  return value.replace(/\/$/, "");
}
export async function runtimes(): Promise<Runtime[]> {
  if (cache && cache.until > Date.now()) return cache.runtimes;
  const response = await fetch(`${runnerUrl()}/runtimes`, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw Object.assign(new Error("The code runner is currently unavailable."), { status: 503 });
  const result = await response.json() as Runtime[];
  if (!Array.isArray(result)) throw new Error("Invalid runner runtime list.");
  cache = { until: Date.now() + 30_000, runtimes: result };
  return result;
}
export async function execute(input: { language: string; source: string; stdin: string; filename: string }) {
  const supported = await runtimes();
  const runtime = supported.find(r => r.language === input.language || r.aliases?.includes(input.language));
  if (!runtime) throw Object.assign(new Error("That language is not installed on the code runner."), { status: 400 });
  const start = Date.now();
  const response = await fetch(`${runnerUrl()}/execute`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(12_000),
    body: JSON.stringify({
      language: runtime.language, version: runtime.version,
      files: [{ name: input.filename.replace(/[^a-zA-Z0-9_.-]/g, "_"), content: input.source }],
      stdin: input.stdin, compile_timeout: 10000, run_timeout: 10000,
      compile_memory_limit: 512 * 1024 * 1024, run_memory_limit: 512 * 1024 * 1024,
    }),
  });
  if (!response.ok) throw Object.assign(new Error("The sandbox could not run this program."), { status: 502 });
  const output = await response.json() as any;
  const result = output.run || output.compile || {};
  return {
    stdout: String(result.stdout || "").slice(0, 1_000_000),
    stderr: String(result.stderr || result.message || "").slice(0, 1_000_000),
    exitCode: typeof result.code === "number" ? result.code : result.signal ? 124 : 1,
    timeMs: Date.now() - start,
  };
}
