import { test } from "node:test";
import assert from "node:assert/strict";
import { widgetProblem } from "./widget-validation";
test("complete native-toolkit widgets pass syntax validation", () => {
  assert.equal(widgetProblem('<html><body><h1>Waves</h1><div id="g" style="height:280px"></div><script>const g=Comata.createGraph(document.getElementById("g"),{expressions:["sin(x)"]});</script></body></html>'), null);
});
test("blank/truncated HTML, unsupported globals, and JavaScript syntax fail explicitly", () => {
  for (const html of [
    '', '<html><body><h1>Truncated',
    '<html><body>  </body></html>',
    '<html><body><script>function ( {</script></body></html>',
    '<html><body><script src="https://example.com/math.js"></script></body></html>',
    '<html><body><script>CodeMirror(document.body);</script></body></html>',
  ]) assert.ok(widgetProblem(html), html);
});
