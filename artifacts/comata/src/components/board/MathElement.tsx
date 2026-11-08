import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Eye, EyeOff, Plus, RotateCcw, Trash2, Box as BoxIcon, LineChart, Crosshair } from 'lucide-react';
import type { ComataElement } from '@/lib/notebook';
import { compileExpression, createEvaluationScope, PLOT_COLORS, type Compiled } from '@/lib/math-engine';
import {
  boundedDevicePixelRatio, contourGridSize, explicitSurfaceResolution,
  implicitSurfaceResolution, plotSampleCount, SLIDER_GEOMETRY_DEBOUNCE_MS,
} from '@/lib/math-sampling';
import { TexInline } from '@/components/rich-text';
import { useBoard } from './board-context';
import { cn } from '@/lib/utils';
import { contour2D, implicitSurface } from '@/lib/implicit-plot';

type Expr = { id: string; expression: string; color: string; visible: boolean };
type PlotContext = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  group: THREE.Group;
};
type CompiledExpressions = Record<string, { compiled: Compiled | null }>;

function rebuild3DSurface(
  context: PlotContext,
  exprs: Expr[],
  compiled: CompiledExpressions,
  scope: Record<string, number>,
  dark: boolean,
  adjusting: boolean,
) {
  const { group, renderer, scene, camera } = context;
  group.children.forEach((obj) => {
    const renderable = obj as THREE.Mesh;
    renderable.geometry?.dispose();
    if (Array.isArray(renderable.material)) renderable.material.forEach(material => material.dispose());
    else renderable.material?.dispose();
  });
  group.clear();
  const N = explicitSurfaceResolution(adjusting);
  const R = 4;
  for (const e of exprs) {
    const cc = compiled[e.id]?.compiled;
    if (!e.visible || !cc) continue;
    const evaluationScope = createEvaluationScope(scope);
    if (cc.kind === 'implicit') {
      const vertices = implicitSurface((x, y, z) => {
        evaluationScope.x = x;
        evaluationScope.y = y;
        evaluationScope.z = z;
        return cc.fn(evaluationScope);
      }, R, implicitSurfaceResolution(adjusting));
      // three.js uses vertical Y; notebooks use vertical mathematical Z.
      for (let i = 0; i < vertices.length; i += 3) {
        const y = vertices[i + 1];
        vertices[i + 1] = vertices[i + 2];
        vertices[i + 2] = y;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      geo.computeVertexNormals();
      group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: e.color, side: THREE.DoubleSide, roughness: 0.65 })));
      continue;
    }
    const geo = new THREE.PlaneGeometry(R * 2, R * 2, N, N);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const base = new THREE.Color(e.color);
    const shaded = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = -pos.getY(i);
      evaluationScope.x = x;
      evaluationScope.y = y;
      let z: number;
      try { z = cc.fn(evaluationScope); } catch { z = NaN; }
      if (!isFinite(z)) z = 0;
      z = Math.max(-8, Math.min(8, z));
      pos.setXYZ(i, x, z, y);
      const t = (z + 4) / 8;
      shaded.copy(base).offsetHSL(0, 0, (t - 0.5) * 0.35);
      colors[i * 3] = shaded.r;
      colors[i * 3 + 1] = shaded.g;
      colors[i * 3 + 2] = shaded.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.05, transparent: true, opacity: 0.93 });
    group.add(new THREE.Mesh(geo, mat));
    const wire = new THREE.LineSegments(new THREE.WireframeGeometry(geo), new THREE.LineBasicMaterial({ color: dark ? 0xffffff : 0x1d2638, transparent: true, opacity: 0.08 }));
    group.add(wire);
  }
  renderer.render(scene, camera);
}

/** Compiles each expression; keeps the last good compile when the current text fails. */
function useCompiled(exprs: Expr[], drafts: Record<string, string>, mode: '2d' | '3d') {
  const lastGood = useRef<Record<string, Compiled>>({});
  return useMemo(() => {
    const out: Record<string, { compiled: Compiled | null; error: string | null }> = {};
    for (const e of exprs) {
      const text = drafts[e.id] ?? e.expression;
      try {
        const c = compileExpression(text, mode);
        lastGood.current[e.id + mode] = c;
        out[e.id] = { compiled: c, error: null };
      } catch (err) {
        out[e.id] = { compiled: lastGood.current[e.id + mode] ?? null, error: (err as Error).message };
      }
    }
    return out;
  }, [exprs, drafts, mode]);
}

export function Plot2D({ exprs, compiled, scope, interactive, dark }: {
  exprs: Expr[]; compiled: Record<string, { compiled: Compiled | null }>; scope: Record<string, number>; interactive: boolean; dark: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ cx: 0, cy: 0, scale: 40 });
  const [size, setSize] = useState({ w: 300, h: 200 });
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = boundedDevicePixelRatio(window.devicePixelRatio || 1);
    cv.width = Math.round(size.w * dpr);
    cv.height = Math.round(size.h * dpr);
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    const { cx, cy, scale } = view;
    const toSx = (x: number) => size.w / 2 + (x - cx) * scale;
    const toSy = (y: number) => size.h / 2 - (y - cy) * scale;
    const grid = dark ? 'rgba(238,240,230,.07)' : 'rgba(31,138,125,.10)';
    const axis = dark ? 'rgba(238,240,230,.45)' : 'rgba(29,38,56,.55)';
    const label = dark ? 'rgba(238,240,230,.5)' : 'rgba(29,38,56,.5)';
    const raw = 80 / scale;
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
    const x0 = cx - size.w / 2 / scale, x1 = cx + size.w / 2 / scale;
    const y0 = cy - size.h / 2 / scale, y1 = cy + size.h / 2 / scale;
    ctx.lineWidth = 1;
    ctx.font = '10px JetBrains Mono, monospace';
    ctx.fillStyle = label;
    for (let gx = Math.ceil(x0 / step) * step; gx <= x1; gx += step) {
      ctx.strokeStyle = grid; ctx.beginPath(); ctx.moveTo(toSx(gx), 0); ctx.lineTo(toSx(gx), size.h); ctx.stroke();
      if (Math.abs(gx) > step / 2) ctx.fillText(String(+gx.toPrecision(4)), toSx(gx) + 2, Math.min(Math.max(toSy(0) + 11, 11), size.h - 3));
    }
    for (let gy = Math.ceil(y0 / step) * step; gy <= y1; gy += step) {
      ctx.strokeStyle = grid; ctx.beginPath(); ctx.moveTo(0, toSy(gy)); ctx.lineTo(size.w, toSy(gy)); ctx.stroke();
      if (Math.abs(gy) > step / 2) ctx.fillText(String(+gy.toPrecision(4)), Math.min(Math.max(toSx(0) + 3, 3), size.w - 28), toSy(gy) - 2);
    }
    ctx.strokeStyle = axis; ctx.lineWidth = 1.25;
    ctx.beginPath(); ctx.moveTo(0, toSy(0)); ctx.lineTo(size.w, toSy(0)); ctx.moveTo(toSx(0), 0); ctx.lineTo(toSx(0), size.h); ctx.stroke();
    for (const e of exprs) {
      const c = compiled[e.id]?.compiled;
      if (!e.visible || !c) continue;
      ctx.strokeStyle = e.color; ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
      ctx.beginPath();
      if (c.kind === 'implicit') {
        const evaluationScope = createEvaluationScope(scope);
        const grid = contourGridSize(size.w, size.h, dpr);
        const lines = contour2D((x, y) => {
          evaluationScope.x = x;
          evaluationScope.y = y;
          return c.fn(evaluationScope);
        }, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, grid.columns, grid.rows);
        for (const [a, b] of lines) { ctx.moveTo(toSx(a[0]), toSy(a[1])); ctx.lineTo(toSx(b[0]), toSy(b[1])); }
        ctx.stroke();
        continue;
      }
      const evaluationScope = createEvaluationScope(scope);
      let pen = false;
      let prevY = 0;
      const samples = plotSampleCount(size.w, dpr);
      for (let i = 0; i < samples; i++) {
        const px = i * size.w / (samples - 1);
        const x = cx + (px - size.w / 2) / scale;
        let y: number;
        evaluationScope.x = x;
        try { y = c.fn(evaluationScope); } catch { y = NaN; }
        const sy = toSy(y);
        if (!isFinite(y) || (pen && Math.abs(sy - prevY) > size.h * 2)) { pen = false; continue; }
        if (!pen) { ctx.moveTo(px, sy); pen = true; } else ctx.lineTo(px, sy);
        prevY = sy;
      }
      ctx.stroke();
    }
  }, [view, size, exprs, compiled, scope, dark]);

  return (
    <div
      ref={wrapRef}
      className={cn('relative h-full w-full', interactive && 'cursor-grab active:cursor-grabbing')}
      onPointerDown={(e) => {
        if (!interactive) return;
        e.stopPropagation();
        (e.target as Element).setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        setView((v) => ({ ...v, cx: d.cx - (e.clientX - d.x) / v.scale, cy: d.cy + (e.clientY - d.y) / v.scale }));
      }}
      onPointerUp={() => (drag.current = null)}
      onWheel={(e) => {
        if (!interactive) return;
        e.stopPropagation();
        const f = Math.exp(-e.deltaY * 0.0015);
        setView((v) => ({ ...v, scale: Math.min(2000, Math.max(2, v.scale * f)) }));
      }}
    >
      <canvas ref={canvasRef} style={{ width: size.w, height: size.h }} className="block" />
      {interactive && (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setView({ cx: 0, cy: 0, scale: 40 })}
          className="absolute bottom-2 right-2 rounded-md bg-card/90 p-1 text-foreground shadow-sm border"
          title="Recenter"
          data-testid="button-plot-recenter"
        >
          <Crosshair className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export function Plot3D({ exprs, compiled, scope, interactive, dark, adjusting }: {
  exprs: Expr[]; compiled: Record<string, { compiled: Compiled | null }>; scope: Record<string, number>; interactive: boolean; dark: boolean; adjusting: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const ctx = useRef<PlotContext | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setFailed(true);
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
    camera.position.set(7, 6, 7);
    camera.up.set(0, 1, 0);
    const controls = new OrbitControls(camera, renderer.domElement);
    // Render only on actual view/size/data changes. Idle graphs cost no frames.
    controls.enableDamping = false;
    const render = () => renderer.render(scene, camera);
    controls.addEventListener('change', render);
    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const dl = new THREE.DirectionalLight(0xffffff, 0.9);
    dl.position.set(5, 10, 6);
    scene.add(dl);
    const grid = new THREE.GridHelper(8, 16, dark ? 0x5d6679 : 0x9fbfb8, dark ? 0x2a3345 : 0xd8e6e1);
    scene.add(grid);
    scene.add(new THREE.AxesHelper(4.5));
    const group = new THREE.Group();
    scene.add(group);
    ctx.current = { renderer, scene, camera, controls, group };
    const resize = () => {
      const w = host.clientWidth || 1, h = host.clientHeight || 1;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      render();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();
    return () => {
      ro.disconnect();
      controls.removeEventListener('change', render);
      controls.dispose();
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        if (Array.isArray(mesh.material)) mesh.material.forEach(m => m.dispose());
        else mesh.material?.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
      ctx.current = null;
    };
  }, [dark]);

  useEffect(() => {
    if (ctx.current) ctx.current.controls.enabled = interactive;
  }, [interactive]);

  useEffect(() => {
    const c = ctx.current;
    if (!c || !adjusting) return;
    rebuild3DSurface(c, exprs, compiled, scope, dark, true);
  }, [exprs, compiled, scope, dark, adjusting]);

  useEffect(() => {
    if (adjusting) return;
    const c = ctx.current;
    if (!c) return;
    const timer = window.setTimeout(() => {
      if (ctx.current !== c) return;
      rebuild3DSurface(c, exprs, compiled, scope, dark, false);
    }, SLIDER_GEOMETRY_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [exprs, compiled, scope, dark, adjusting]);

  if (failed) return <div className="grid h-full place-items-center text-xs text-muted-foreground">WebGL is unavailable in this browser.</div>;
  return (
    <div
      ref={hostRef}
      className="h-full w-full"
      onPointerDown={(e) => interactive && e.stopPropagation()}
      onWheel={(e) => interactive && e.stopPropagation()}
    />
  );
}

export const MathElement = memo(function MathElement({ el, interactive }: { el: ComataElement; interactive: boolean }) {
  const board = useBoard();
  const p = el.payload ?? {};
  const mode: '2d' | '3d' = p.mode === '3d' ? '3d' : '2d';
  const exprs: Expr[] = useMemo(() => (Array.isArray(p.expressions) ? p.expressions : []), [p.expressions]);
  const sharedSliders: Record<string, number> = useMemo(() => p.sliders ?? {}, [p.sliders]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [local, setLocal] = useState<Record<string, number>>({});
  const [sliderActive, setSliderActive] = useState(false);
  const pendingLocal = useRef<Record<string, number>>({});
  const sliderFrame = useRef<number | null>(null);
  const compiled = useCompiled(exprs, drafts, mode);
  const editable = interactive && board.canEdit;

  useEffect(() => () => {
    if (sliderFrame.current !== null) cancelAnimationFrame(sliderFrame.current);
  }, []);

  const queueLocalValue = (key: string, value: number) => {
    pendingLocal.current[key] = value;
    if (sliderFrame.current !== null) return;
    sliderFrame.current = requestAnimationFrame(() => {
      sliderFrame.current = null;
      const pending = pendingLocal.current;
      pendingLocal.current = {};
      setLocal((current) => ({ ...current, ...pending }));
    });
  };

  const resetLocal = () => {
    if (sliderFrame.current !== null) cancelAnimationFrame(sliderFrame.current);
    sliderFrame.current = null;
    pendingLocal.current = {};
    setLocal({});
  };

  const params = useMemo(() => {
    const s = new Set<string>();
    Object.values(compiled).forEach((c) => c.compiled?.params.forEach((x) => s.add(x)));
    return [...s].sort();
  }, [compiled]);
  const scope = useMemo(() => {
    const o: Record<string, number> = {};
    params.forEach((k) => (o[k] = local[k] ?? sharedSliders[k] ?? 1));
    return o;
  }, [params, local, sharedSliders]);

  const commitExpr = (id: string, text: string) => {
    setDrafts((d) => ({ ...d, [id]: text }));
    try {
      const c = compileExpression(text, mode);
      const next = exprs.map((e) => (e.id === id ? { ...e, expression: text } : e));
      const missing = c.params.filter((k) => !(k in sharedSliders));
      board.patchElement(el.id, {
        payload: {
          expressions: next,
          ...(missing.length ? { sliders: { ...sharedSliders, ...Object.fromEntries(missing.map((k) => [k, 1])) } } : {}),
        },
      });
    } catch {
      /* keep draft + last good render */
    }
  };

  const update = (next: Expr[]) => board.patchElement(el.id, { payload: { expressions: next } });

  return (
    <div
      className={cn('flex h-full w-full overflow-hidden rounded-xl border shadow-[0_10px_30px_-18px_rgba(29,38,56,.5)]',
        board.dark ? 'border-white/10 bg-[#121a28]' : 'border-[#1d2638]/12 bg-[#fffdf7]')}
      data-testid={`math-element-${el.id}`}
    >
      <div className={cn('flex w-[38%] min-w-[150px] max-w-[260px] flex-col border-r text-xs', board.dark ? 'border-white/10' : 'border-[#1d2638]/10')}>
        <div className="flex items-center justify-between px-2.5 py-1.5">
          <span className="font-mono text-[10px] uppercase tracking-[.18em] opacity-50">{mode === '3d' ? '3D · equations' : '2D · equations'}</span>
          {editable && (
            <button
              type="button"
              onClick={() => board.patchElement(el.id, { payload: { mode: mode === '2d' ? '3d' : '2d' } })}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-black/5"
              title="Switch 2D / 3D"
              data-testid={`button-math-mode-${el.id}`}
            >
              {mode === '2d' ? <BoxIcon className="h-3 w-3" /> : <LineChart className="h-3 w-3" />}
              {mode === '2d' ? '3D' : '2D'}
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 space-y-1 overflow-auto px-1.5" onWheel={(e) => interactive && e.stopPropagation()}>
          {exprs.map((e) => {
            const st = compiled[e.id];
            const text = drafts[e.id] ?? e.expression;
            return (
              <div key={e.id} className={cn('group rounded-lg border px-1.5 py-1', st?.error && editable ? 'border-[#ec5a3b]/60' : 'border-transparent hover:border-current/10')}>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!interactive}
                    onClick={() => update(exprs.map((x) => (x.id === e.id ? { ...x, visible: !x.visible } : x)))}
                    className="shrink-0"
                    title={e.visible ? 'Hide' : 'Show'}
                    data-testid={`button-toggle-expr-${e.id}`}
                  >
                    {e.visible ? <Eye className="h-3.5 w-3.5" style={{ color: e.color }} /> : <EyeOff className="h-3.5 w-3.5 opacity-40" />}
                  </button>
                  {editable ? (
                    <input
                      value={text}
                      onChange={(ev) => commitExpr(e.id, ev.target.value)}
                      className="min-w-0 flex-1 bg-transparent font-mono outline-none"
                      spellCheck={false}
                      data-testid={`input-expression-${e.id}`}
                    />
                  ) : (
                    <span className="min-w-0 flex-1 truncate">
                      {st?.compiled ? <TexInline tex={st.compiled.tex} /> : <code>{text}</code>}
                    </span>
                  )}
                  {editable && exprs.length > 1 && (
                    <button type="button" onClick={() => update(exprs.filter((x) => x.id !== e.id))} className="opacity-0 group-hover:opacity-60 hover:!opacity-100" data-testid={`button-delete-expr-${e.id}`}>
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
                {editable && st?.error && (
                  <div className="mt-0.5 pl-5 text-[10px] text-[#d9482b]" data-testid={`text-expr-error-${e.id}`}>{st.error}{st.compiled ? ' · showing last valid' : ''}</div>
                )}
              </div>
            );
          })}
          {editable && (
            <button
              type="button"
              onClick={() =>
                update([...exprs, { id: crypto.randomUUID(), expression: mode === '3d' ? 'z = sin(x) * cos(y)' : 'y = x^2 / 4', color: PLOT_COLORS[exprs.length % PLOT_COLORS.length], visible: true }])
              }
              className="flex w-full items-center gap-1 rounded-lg px-1.5 py-1 opacity-60 hover:bg-black/5 hover:opacity-100"
              data-testid={`button-add-expr-${el.id}`}
            >
              <Plus className="h-3 w-3" /> expression
            </button>
          )}
        </div>
        {params.length > 0 && (
          <div className={cn('space-y-1.5 border-t px-2.5 py-2', board.dark ? 'border-white/10' : 'border-[#1d2638]/10')}>
            {params.map((k) => (
              <label key={k} className="flex items-center gap-2">
                <span className="w-4 font-mono italic">{k}</span>
                <input
                  type="range"
                  min={-5}
                  max={5}
                  step={0.05}
                  disabled={!interactive}
                  value={scope[k]}
                  onPointerDown={(e) => { e.stopPropagation(); setSliderActive(true); }}
                  onPointerUp={(e) => { e.stopPropagation(); setSliderActive(false); }}
                  onPointerCancel={() => setSliderActive(false)}
                  onKeyDown={() => setSliderActive(true)}
                  onKeyUp={() => setSliderActive(false)}
                  onBlur={() => setSliderActive(false)}
                  onChange={(e) => queueLocalValue(k, Number(e.target.value))}
                  className="h-1 min-w-0 flex-1 accent-[#ec5a3b]"
                  data-testid={`slider-${k}-${el.id}`}
                />
                <span className="w-9 text-right font-mono tabular-nums">{scope[k].toFixed(2)}</span>
              </label>
            ))}
            {Object.keys(local).length > 0 && (
              <button type="button" onClick={resetLocal} className="inline-flex items-center gap-1 text-[10px] opacity-60 hover:opacity-100" data-testid={`button-reset-sliders-${el.id}`}>
                <RotateCcw className="h-3 w-3" /> reset
              </button>
            )}
          </div>
        )}
      </div>
      <div className="relative min-w-0 flex-1">
        {mode === '3d' ? (
          <Plot3D exprs={exprs} compiled={compiled} scope={scope} interactive={interactive} dark={board.dark} adjusting={sliderActive} />
        ) : (
          <Plot2D exprs={exprs} compiled={compiled} scope={scope} interactive={interactive} dark={board.dark} />
        )}
      </div>
    </div>
  );
});
