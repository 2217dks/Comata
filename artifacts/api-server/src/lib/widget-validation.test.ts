import { test } from "node:test";
import assert from "node:assert/strict";
import { widgetProblem } from "./widget-validation";
import { widgetRequest } from "./widget-prompt";
test("complete vanilla widgets pass syntax validation", () => {
  assert.equal(widgetProblem('<html><body><h1>Waves</h1><canvas id="g"></canvas><script>const c=document.getElementById("g"); const y=Math.sin(1);</script></body></html>'), null);
});
test("blank/truncated HTML, unsupported globals, and JavaScript syntax fail explicitly", () => {
  for (const html of [
    '', '<html><body><h1>Truncated',
    '<html><body>  </body></html>',
    '<html><body><script>function ( {</script></body></html>',
    '<html><body><script src="https://example.com/math.js"></script></body></html>',
    '<html><body><script>CodeMirror(document.body);</script></body></html>',
    '<html><body><h1>Wave</h1><script>Comata.createGraph(document.body);</script></body></html>',
    '<html><body><script>console.log(1)</script></body></html>',
  ]) assert.ok(widgetProblem(html), html);
});
test("change requests and repair errors never replace original intent", () => {
  const original = "Show a pendulum";
  const html = "<html><body>Existing speed control</body></html>";
  const revision = JSON.parse(widgetRequest(original, html, { changeRequest: "Add damping", width: 300, height: 240, dark: true }));
  assert.equal(revision.originalPrompt, original);
  assert.equal(revision.requestedChanges, "Add damping");
  assert.equal(revision.currentHtml, html);
  assert.equal(revision.operation, "revise");
  assert.deepEqual(revision.viewport, { width: 300, height: 240, resizable: true });
  const repair = JSON.parse(widgetRequest(original, html, { repairError: "draw is undefined" }));
  assert.equal(repair.originalPrompt, original);
  assert.equal(repair.requestedChanges, null);
  assert.equal(repair.runtimeError, "draw is undefined");
  assert.equal(repair.operation, "repair");
});
