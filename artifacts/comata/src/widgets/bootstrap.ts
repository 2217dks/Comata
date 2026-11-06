/** Trusted frame bridge. No auth, network access, or notebook data. */
export const WIDGET_BOOTSTRAP = `<script>
(function () {
  function send(message) {
    try { parent.postMessage(Object.assign({__comata:1}, message), '*'); } catch (_) {}
  }
  window.addEventListener('error', function(e) {
    send({type:'error', message:String(e.message || 'Script error')});
  });
  window.addEventListener('unhandledrejection', function(e) {
    send({type:'error', message:String(e.reason)});
  });
  window.addEventListener('load', function() { send({type:'ready'}); });
  document.addEventListener('contextmenu', function(e) {
    e.preventDefault();
    send({type:'canvas-contextmenu', x:e.clientX, y:e.clientY});
  }, {capture:true});
  document.addEventListener('wheel', function(e) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    send({type:'canvas-zoom', factor:Math.exp(-Math.max(-100,Math.min(100,e.deltaY))*.01), x:e.clientX, y:e.clientY});
  }, {capture:true, passive:false});
  var scale = 1;
  ['gesturestart','gesturechange'].forEach(function(type) {
    document.addEventListener(type, function(e) {
      e.preventDefault();
      if (type === 'gesturestart') scale = 1;
      var next = e.scale || 1;
      send({type:'canvas-zoom', factor:next/scale, x:e.clientX || 0, y:e.clientY || 0});
      scale = next;
    }, {passive:false});
  });
  document.addEventListener('keydown', function(e) {
    if (!(e.ctrlKey || e.metaKey) || !['+','=','-','0'].includes(e.key)) return;
    e.preventDefault();
    send({type:'canvas-zoom', reset:e.key === '0', factor:e.key === '-' ? 1/1.2 : 1.2, x:innerWidth/2, y:innerHeight/2});
  }, {capture:true});
})();
</script>`;
