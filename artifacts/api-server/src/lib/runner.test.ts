import test from "node:test";
import assert from "node:assert/strict";
import { execute, runtimes } from "./runner";

test("runner authenticates discovery and execution, normalizes URLs, and handles errors safely", async () => {
  const originalFetch = globalThis.fetch;
  const previous = { domain: process.env.RUNNER_DOMAIN, token: process.env.RUNNER_TOKEN };
  process.env.RUNNER_DOMAIN = "runner.example";
  process.env.RUNNER_TOKEN = "test-credential";
  let status = 401;
  let execution: object = { run: { stdout: "hello\n", stderr: "", code: 0 } };
  const requests: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url, init = {}) => {
    requests.push({ url: String(url), init });
    assert.equal(new Headers(init.headers).get("X-Runner-Token"), "test-credential");
    assert.equal(init.redirect, "error");
    return Response.json(String(url).endsWith("/runtimes")
      ? [{ language: "c++", version: "10.2.0", aliases: ["cpp"] }]
      : execution, { status });
  }) as typeof fetch;
  try {
    await assert.rejects(runtimes(), /authentication failed/);
    status = 200;
    assert.equal((await runtimes())[0].language, "c++");
    assert.equal(requests[0].url, "https://runner.example/api/v2/runtimes");
    const input = { language: "cpp", filename: "../main.cpp", source: "example", stdin: "42\n" };
    const result = await execute(input);
    assert.equal(result.stdout, "hello\n");
    assert.equal(result.exitCode, 0);
    const request = requests.at(-1)!;
    assert.equal(request.url, "https://runner.example/api/v2/execute");
    const body = JSON.parse(request.init.body as string);
    assert.equal(body.language, "c++");
    assert.equal(body.stdin, "42\n");
    assert.equal(body.files[0].name, ".._main.cpp");
    assert.equal(body.run_timeout, 10000);
    assert.equal(body.compile_timeout, 10000);
    // No duplicate api prefix when the secret already contains it.
    process.env.RUNNER_DOMAIN = "https://runner.example/api/v2/";
    execution = { compile: { stdout: "", stderr: "syntax error", code: 1 } };
    assert.equal((await execute(input)).stderr, "syntax error");
    assert.equal(requests.at(-1)!.url, "https://runner.example/api/v2/execute");
    execution = { run: { stdout: "", stderr: "", code: null, signal: "SIGKILL" } };
    const stopped = await execute(input);
    assert.equal(stopped.exitCode, 124);
    assert.match(stopped.stderr, /SIGKILL/);
    for (const language of ["missing", "typescript", "java", "rust"]) {
      await assert.rejects(execute({ ...input, language }), /not supported/);
    }
    globalThis.fetch = async () => { throw new Error("private runner URL and credential"); };
    await assert.rejects(execute(input), (error: Error) => {
      assert.match(error.message, /Cannot connect/);
      assert.doesNotMatch(error.message, /private|credential/);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (previous.domain === undefined) delete process.env.RUNNER_DOMAIN;
    else process.env.RUNNER_DOMAIN = previous.domain;
    if (previous.token === undefined) delete process.env.RUNNER_TOKEN;
    else process.env.RUNNER_TOKEN = previous.token;
  }
});
