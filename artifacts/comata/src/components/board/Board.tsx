import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X, MousePointer2, PenLine, Highlighter, Minus, Plus, Maximize } from 'lucide-react';
import { generateElement, getListGeneratedElementsQueryKey, type GeneratedElement, type Profile } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { elementMap, type ComataElement, type ComataPage, useNotebookDoc } from '@/lib/notebook';
import { uploadImage } from '@/lib/uploads';
import type { PdfImportProgress } from '@/lib/pdf-import';
import { canvasPdfPageBox, presentationPdfPageBox } from '@/lib/pdf-layout';
import {
  PAGE_W, PAGE_H, aabbOf, bboxOf, boxesTouch, canRotate, defaultInkFor, hitTest, inkPath, isDarkSurface, isLine,
  lassoHits, pointInBox, pointsBounds, rotatePt, screenToWorld, surfaceColor, unionBox, worldToScreen,
  type Box, type Camera, type Pt,
} from '@/lib/geometry';
import { errorMessage, errorStatus } from '@/lib/api-errors';
import { useToast } from '@/hooks/use-toast';
import { BoardContext, type BoardCtx, type CodeFocusRequest } from './board-context';
import { ElementView, STICKY_FILL } from './ElementView';
import { Dock } from './Dock';
import { PropertiesBar } from './PropertiesBar';
import { PageSidebar } from './PageSidebar';
import { GenerateDialog } from './GenerateDialog';
import { INITIAL_DEFAULTS, borderInset, TOOL_KEYS, type Tool, type ToolDefaults } from './tools';
import { cn } from '@/lib/utils';
import { layerPatches } from '@/lib/layer-order';
import { commitGeometry, type GeometryPatch } from '@/lib/geometry-preview';
import { cameraForTouchGesture } from '@/lib/touch-navigation';

type NB = ReturnType<typeof useNotebookDoc>;

export type BoardProps = {
  nb: NB;
  notebookId: string;
  kind: 'canvas' | 'presentation';
  background: 'light' | 'dark';
  role: 'OWNER' | 'EDITOR' | 'VIEWER';
  demo: boolean;
  allowViewerRuns: boolean;
  signedIn: boolean;
  profile: Profile | null;
  presenting: boolean;
  onExitPresent: () => void;
};

type Interaction =
  | { type: 'idle' }
  | { type: 'press'; target: 'element' | 'selbg' | 'empty'; hitId?: string; startS: Pt; startW: Pt; shift: boolean; detail: number }
  | { type: 'drag'; startW: Pt; origins: Map<string, { x: number; y: number }> }
  | { type: 'marquee'; startW: Pt; curW: Pt; lasso: Pt[]; base: string[] }
  | { type: 'pan'; startS: Pt; cam: Camera }
  | { type: 'ink'; points: number[]; lastS: Pt }
  | { type: 'create'; tool: Tool; startS: Pt; startW: Pt; curW: Pt; curS: Pt }
  | { type: 'resize'; handle: [number, number]; origins: Map<string, ComataElement>; box: Box; single: boolean }
  | { type: 'rotate'; id: string; center: Pt; orig: number }
  | { type: 'endpoint'; id: string; which: 'start' | 'end'; origin: ComataElement };
type TouchGesture = { ids: [number, number]; camera: Camera; distance: number; midpoint: Pt };

const THRESHOLD = 5;
const HANDLES: [number, number][] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
const INTERACTIVE_KINDS = new Set(['code', 'math', 'custom']);

let clipboard: { els: ComataElement[]; pastes: number } = { els: [], pastes: 0 };

function isTypingTarget(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' ||
    el.isContentEditable || !!el.closest?.('.cm-editor,[role="separator"]');
}

export function Board(props: BoardProps) {
  const { nb, notebookId, kind, background, role, demo, presenting, profile } = props;
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const isDeck = kind === 'presentation';
  const canEdit = role !== 'VIEWER';
  const viewportRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [tool, setToolState] = useState<Tool>('select');
  const [shapeKind, setShapeKind] = useState<'rect' | 'ellipse'>('rect');
  const [selectMode, setSelectMode] = useState<'rect' | 'lasso'>('rect');
  const [defaults, setDefaults] = useState<ToolDefaults>(INITIAL_DEFAULTS);
  const [selected, setSelected] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [enteredId, setEnteredId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<CodeFocusRequest | null>(null);
  const focusToken = useRef(0);
  const [cam, setCam] = useState<Camera>({ ox: 80, oy: 80, zoom: 1 });
  const [pageId, setPageId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Interaction>({ type: 'idle' });
  const [transient, setTransient] = useState<Map<string, GeometryPatch>>(new Map());
  const transientRef = useRef(transient);
  const previewGeometry = (patches: Map<string, GeometryPatch>) => {
    transientRef.current = patches;
    setTransient(patches);
  };
  const previewOne = (id: string, patch: GeometryPatch) => previewGeometry(new Map([[id, patch]]));
  const [menu, setMenu] = useState<{ x: number; y: number; onElement: boolean } | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const [pdfProgress, setPdfProgress] = useState<{ fileName: string; detail: PdfImportProgress | null } | null>(null);
  const [presentTool, setPresentTool] = useState<'interact' | 'pen' | 'highlighter'>('interact');
  const [vp, setVp] = useState({ w: 1000, h: 700 });
  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: PointerEvent) => {
      if (!(event.target as Element).closest('[data-testid="context-menu"]')) setMenu(null);
    };
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [menu]);

  const ix = useRef<Interaction>({ type: 'idle' });
  const camRef = useRef(cam); camRef.current = cam;
  const touchPointers = useRef(new Map<number, Pt>());
  const touchGesture = useRef<TouchGesture | null>(null);
  const suppressedTouchPointers = useRef(new Set<number>());

  // ---------- pages / surface ----------
  const pages = nb.pages;
  useEffect(() => {
    if (!isDeck) return;
    if (!pages.length) return;
    if (!pageId || !pages.some((p) => p.id === pageId)) setPageId(pages[0].id);
  }, [isDeck, pages, pageId]);
  const page = isDeck ? pages.find((p) => p.id === pageId) ?? null : null;
  const surface = isDeck ? (page?.background ?? '#f6f1e6') : background;
  const defaultInk = defaultInkFor(surface);
  const dark = isDarkSurface(surface);

  const visible = useMemo(() => {
    const list = isDeck ? nb.elements.filter((e) => e.pageId === pageId) : nb.elements.filter((e) => !e.pageId);
    return list.map(el => transient.has(el.id) ? { ...el, ...transient.get(el.id) } : el).sort((a, b) => a.z - b.z);
  }, [nb.elements, isDeck, pageId, transient]);
  const visRef = useRef(visible); visRef.current = visible;
  const byId = useMemo(() => new Map(nb.elements.map((e) => [e.id, transient.has(e.id) ? { ...e, ...transient.get(e.id) } : e])), [nb.elements, transient]);
  const byIdRef = useRef(byId); byIdRef.current = byId;
  const selRef = useRef(selected); selRef.current = selected;
  const selection = useMemo(() => selected.map((id) => byId.get(id)).filter(Boolean) as ComataElement[], [selected, byId]);

  // drop selection of vanished elements
  useEffect(() => {
    const live = selected.filter((id) => visible.some((e) => e.id === id));
    if (live.length !== selected.length) setSelected(live);
    if (enteredId && !visible.some((e) => e.id === enteredId)) setEnteredId(null);
  }, [visible, selected, enteredId]);

  const presentLocked = presenting;
  const inkToolActive = presenting ? presentTool !== 'interact' : tool === 'pen' || tool === 'highlighter';
  const effectiveTool: Tool = presenting ? (presentTool === 'interact' ? 'select' : presentTool) : tool;

  const setTool = useCallback((t: Tool) => {
    setToolState(t);
    setEnteredId(null);
    setEditingId(null);
    if (t !== 'select') setSelected([]);
  }, []);

  // ---------- viewport & camera ----------
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setVp({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setVp({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [presenting]);

  const fitPage = useCallback(() => {
    const m = presenting ? 0 : 48;
    const zoom = Math.min((vp.w - m * 2) / PAGE_W, (vp.h - m * 2) / PAGE_H);
    setCam({ zoom, ox: (vp.w - PAGE_W * zoom) / 2, oy: (vp.h - PAGE_H * zoom) / 2 });
  }, [vp.w, vp.h, presenting]);

  const fitContent = useCallback(() => {
    if (isDeck) return fitPage();
    const box = unionBox(visRef.current.map(aabbOf));
    if (!box) return setCam({ ox: vp.w / 2 - 400, oy: 120, zoom: 1 });
    const zoom = Math.min(1.2, Math.max(0.15, Math.min((vp.w - 160) / box.w, (vp.h - 200) / box.h)));
    setCam({ zoom, ox: (vp.w - box.w * zoom) / 2 - box.x * zoom, oy: (vp.h - box.h * zoom) / 2 - box.y * zoom });
  }, [isDeck, fitPage, vp.w, vp.h]);

  useEffect(() => { if (isDeck) fitPage(); }, [isDeck, pageId, fitPage]);
  const fittedOnce = useRef(false);
  useEffect(() => {
    if (isDeck || fittedOnce.current || !visible.length || vp.w < 50) return;
    fittedOnce.current = true;
    fitContent();
  }, [isDeck, visible.length, vp.w, fitContent]);

  const zoomAt = useCallback((factor: number, sx: number, sy: number) => {
    setCam((c) => {
      const zoom = Math.min(8, Math.max(0.08, c.zoom * factor));
      const w = screenToWorld(c, sx, sy);
      return { zoom, ox: sx - w.x * zoom, oy: sy - w.y * zoom };
    });
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        if (!presenting) {
          const r = el.getBoundingClientRect();
          zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
        }
        return;
      }
      if (t.closest('[data-element-id]')) return; // interactive element owns it
      e.preventDefault();
      if (presenting) return;
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else setCam((c) => ({ ...c, ox: c.ox - e.deltaX, oy: c.oy - e.deltaY }));
    };
    // Capture before CodeMirror, graphs, and output panes stop propagation.
    el.addEventListener('wheel', onWheel, { passive: false, capture: true });
    let previousScale = 1;
    const gesture = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale?: number; clientX?: number; clientY?: number };
      if (e.type === 'gesturestart') previousScale = 1;
      const scale = g.scale || 1;
      const r = el.getBoundingClientRect();
      if (!presenting) zoomAt(scale / previousScale, (g.clientX ?? r.left + r.width / 2) - r.left, (g.clientY ?? r.top + r.height / 2) - r.top);
      previousScale = scale;
    };
    const widgetZoom = (e: Event) => {
      const { factor, clientX, clientY, reset } = (e as CustomEvent).detail;
      const r = el.getBoundingClientRect();
      if (!presenting) {
        if (reset) setCam(c => { const w = screenToWorld(c, r.width / 2, r.height / 2); return { zoom: 1, ox: r.width / 2 - w.x, oy: r.height / 2 - w.y }; });
        else zoomAt(factor, clientX - r.left, clientY - r.top);
      }
    };
    const widgetMenu = (e: Event) => {
      if (presenting || !canEdit) return;
      const { clientX, clientY } = (e as CustomEvent).detail;
      const id = (e.target as Element).closest('[data-element-id]')?.getAttribute('data-element-id');
      if (!id) return;
      if (!selRef.current.includes(id)) setSelected([id]);
      const r = el.getBoundingClientRect();
      setMenu({ x: Math.max(4, Math.min(clientX - r.left, r.width - 224)), y: Math.max(4, Math.min(clientY - r.top, r.height - 380)), onElement: true });
    };
    el.addEventListener('comata:zoom', widgetZoom);
    el.addEventListener('comata:contextmenu', widgetMenu);
    el.addEventListener('gesturestart', gesture, { passive: false });
    el.addEventListener('gesturechange', gesture, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel, true);
      el.removeEventListener('comata:zoom', widgetZoom);
      el.removeEventListener('comata:contextmenu', widgetMenu);
      el.removeEventListener('gesturestart', gesture);
      el.removeEventListener('gesturechange', gesture);
    };
  }, [presenting, canEdit, zoomAt]);

  // ---------- helpers ----------
  const maxZ = () => visRef.current.reduce((m, e) => Math.max(m, e.z), 0);
  const requestCodeFocus = (id: string, target: CodeFocusRequest["target"], point?: { clientX: number; clientY: number }) => {
    setFocusRequest({ id, target, token: ++focusToken.current, ...point });
  };
  const localPt = (e: { clientX: number; clientY: number }): Pt => {
    const r = viewportRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const topHit = (w: Pt): ComataElement | null => {
    const list = visRef.current;
    for (let i = list.length - 1; i >= 0; i--) if (hitTest(list[i], w, camRef.current.zoom)) return list[i];
    return null;
  };
  const selBox = (): Box | null => unionBox(selRef.current.map((id) => byIdRef.current.get(id)).filter(Boolean).map((e) => aabbOf(e!)));

  const makeShell = (
    k: ComataElement['kind'],
    box: Box,
    payload: Record<string, unknown>,
    options: { pageId?: string | null; z?: number } = {},
  ): ComataElement => ({
    id: crypto.randomUUID(), kind: k, x: box.x, y: box.y, w: box.w, h: box.h, rotation: 0, z: options.z ?? maxZ() + 1,
    pageId: isDeck ? options.pageId ?? pageId : null, payload,
  });

  const commitCreated = (el: ComataElement, opts: { edit?: boolean; enter?: boolean } = {}) => {
    nb.addElement(el);
    setSelected([el.id]);
    setToolState('select');
    if (opts.edit) setEditingId(el.id);
    if (opts.enter) {
      setEnteredId(el.id);
      if (el.kind === 'code') requestCodeFocus(el.id, 'editor');
    }
  };

  const viewportCenterWorld = () => screenToWorld(camRef.current, vp.w / 2, vp.h / 2);

  // ---------- operations ----------
  const deleteSelection = useCallback(() => {
    if (!selRef.current.length) return;
    nb.deleteElements(selRef.current);
    setSelected([]);
    setEnteredId(null);
  }, [nb]);

  const pasteEls = useCallback((src: ComataElement[], offset: number) => {
    if (!src.length) return;
    const base = visRef.current.reduce((m, e) => Math.max(m, e.z), 0) + 1;
    const ordered = [...src].sort((a, b) => a.z - b.z);
    const ids: string[] = [];
    nb.transact(() => {
      ordered.forEach((s, i) => {
        const id = crypto.randomUUID();
        ids.push(id);
        nb.addElement({
          ...s, id, x: s.x + offset, y: s.y + offset, z: base + i, pageId: isDeck ? pageId : null,
          payload: structuredClone(s.payload ?? {}),
        });
      });
    });
    setSelected(ids);
    setToolState('select');
  }, [nb, isDeck, pageId]);

  const copy = useCallback(() => {
    const els = selRef.current.map((id) => byIdRef.current.get(id)).filter(Boolean) as ComataElement[];
    if (els.length) clipboard = { els: els.map((e) => structuredClone(e)), pastes: 0 };
  }, []);
  const paste = useCallback(() => {
    clipboard.pastes += 1;
    pasteEls(clipboard.els, 24 * clipboard.pastes);
  }, [pasteEls]);
  const duplicate = useCallback(() => {
    const els = selRef.current.map((id) => byIdRef.current.get(id)).filter(Boolean) as ComataElement[];
    pasteEls(els, 24);
  }, [pasteEls]);

  const zOrder = useCallback((op: 'forward' | 'backward' | 'front' | 'back') => {
    if (selRef.current.length !== 1) return;
    const patches = layerPatches(visRef.current, selRef.current[0], op);
    if (!patches.length) return;
    nb.beginGesture();
    nb.transact(() => {
      patches.forEach(({ id, z }) => nb.patchElement(id, { z }));
    });
    nb.endGesture();
  }, [nb]);

  const applyPayload = useCallback((fn: (el: ComataElement) => Record<string, unknown> | null) => {
    nb.beginGesture();
    nb.transact(() => {
      for (const id of selRef.current) {
        const el = byIdRef.current.get(id);
        if (!el) continue;
        const patch = fn(el);
        if (patch) nb.patchElement(id, { payload: patch });
      }
    });
    nb.endGesture();
  }, [nb]);

  // ---------- generation ----------
  const runGeneration = useCallback((elId: string, prompt: string, previousHtml?: string, changeRequest?: string, repairError?: string) => {
    const element = byIdRef.current.get(elId);
    generateElement({ notebookId, prompt, previousHtml, changeRequest, repairError,
      width: Math.min(10000, Math.max(120, element?.w ?? 560)),
      height: Math.min(10000, Math.max(120, (element?.h ?? 400) - 32)), dark })
      .then((g) => {
        nb.patchElement(elId, {
          payload: { title: g.title, description: g.description, spec: { html: g.html, specVersion: g.specVersion }, status: 'ready', errorMessage: null, libraryId: g.id, pendingChange: null, pendingRepair: null },
        });
        queryClient.invalidateQueries({ queryKey: getListGeneratedElementsQueryKey() });
      })
      .catch((err) => {
        const st = errorStatus(err);
        const msg = st === 429 ? 'Generation limit reached. Wait a minute and retry.' : st === 403 ? 'Your account is not on the AI allowlist.' : errorMessage(err, 'Generation failed.');
        nb.patchElement(elId, { payload: { status: 'error', errorMessage: msg } });
      });
  }, [nb.patchElement, notebookId, queryClient, dark]);

  const startGeneration = (prompt: string) => {
    const c = viewportCenterWorld();
    const el = makeShell('custom', { x: c.x - 280, y: c.y - 200, w: 560, h: 400 }, {
      title: 'Generating', prompt, description: '', spec: null, status: 'generating', errorMessage: null, libraryId: null, generatorId: profile?.id ?? null,
    });
    commitCreated(el);
    runGeneration(el.id, prompt);
  };
  const spawnFromLibrary = (g: GeneratedElement) => {
    const c = viewportCenterWorld();
    commitCreated(makeShell('custom', { x: c.x - 280, y: c.y - 200, w: 560, h: 400 }, {
      title: g.title, prompt: g.prompt, description: g.description, spec: { html: g.html, specVersion: g.specVersion }, status: 'ready', errorMessage: null, libraryId: g.id, generatorId: profile?.id ?? null,
    }));
  };
  const onRegenerate = useCallback((el: ComataElement, changeRequest?: string, repairError?: string) => {
    const prompt = String(el.payload?.prompt ?? '').trim();
    if (!prompt) return;
    const change = changeRequest?.trim() || undefined;
    nb.patchElement(el.id, { payload: { status: 'generating', pendingChange: change ?? null, pendingRepair: repairError ?? null, errorMessage: null } });
    runGeneration(el.id, prompt, el.payload?.spec?.html, change, repairError);
  }, [nb.patchElement, runGeneration]);

  // ---------- images ----------
  const insertImageFile = async (file: File, at?: Pt) => {
    if (demo) {
      toast({ title: 'Images need an account', description: 'Sign in to upload images to your own notebooks.' });
      return;
    }
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
      toast({ title: 'Unsupported image', description: 'Use PNG, JPEG, WebP or GIF.', variant: 'destructive' });
      return;
    }
    const dims = await new Promise<{ w: number; h: number }>((res) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { res({ w: img.naturalWidth, h: img.naturalHeight }); URL.revokeObjectURL(url); };
      img.onerror = () => { res({ w: 480, h: 320 }); URL.revokeObjectURL(url); };
      img.src = url;
    });
    const t = toast({ title: 'Uploading image', description: file.name });
    try {
      const { src, assetHash } = await uploadImage(file, notebookId);
      const s = Math.min(1, 640 / Math.max(dims.w, dims.h));
      const c = at ?? viewportCenterWorld();
      const w = dims.w * s, h = dims.h * s;
      commitCreated(makeShell('image', { x: c.x - w / 2, y: c.y - h / 2, w, h }, { src, assetHash, caption: '' }));
      t.dismiss();
    } catch (err) {
      t.dismiss();
      toast({ title: 'Upload failed', description: errorMessage(err), variant: 'destructive' });
    }
  };

  const importPdfFile = async (file: File) => {
    if (demo || !canEdit) {
      toast({ title: 'PDF import needs an editable notebook', description: 'Sign in as an owner or editor to import PDF pages.' });
      return;
    }
    if (pdfProgress) return;

    setPdfProgress({ fileName: file.name, detail: null });
    try {
      const { processPdfFile } = await import('@/lib/pdf-import');
      const uploaded: Array<{ pageNumber: number; pageWidth: number; pageHeight: number; src: string; assetHash: string }> = [];
      await processPdfFile(file, async (page) => {
        const asset = await uploadImage(page.file, notebookId);
        uploaded.push({
          pageNumber: page.pageNumber,
          pageWidth: page.pageWidth,
          pageHeight: page.pageHeight,
          src: asset.src,
          assetHash: asset.assetHash,
        });
      }, (detail) => setPdfProgress({ fileName: file.name, detail }));

      const originCenter = viewportCenterWorld();
      const canvasOrigin = { x: originCenter.x - PAGE_W / 2, y: originCenter.y - PAGE_H / 2 };
      const pages: ComataPage[] = isDeck
        ? uploaded.map(() => ({ id: crypto.randomUUID(), background: '#ffffff' }))
        : [];
      const elements = uploaded.map((page, index) => {
        const box = isDeck
          ? presentationPdfPageBox(page.pageWidth, page.pageHeight)
          : canvasPdfPageBox(index, canvasOrigin, page.pageWidth, page.pageHeight);
        return makeShell('image', box, { src: page.src, assetHash: page.assetHash, caption: '' }, {
          pageId: isDeck ? pages[index].id : undefined,
          z: maxZ() + index + 1,
        });
      });
      if (!elements.length) throw new Error('This PDF did not contain any pages.');

      nb.beginGesture();
      try {
        nb.transact(() => {
          if (pages.length) nb.doc.getArray<ComataPage>('pages').push(pages);
          const elementStore = nb.doc.getMap('elements');
          elements.forEach((element) => elementStore.set(element.id, elementMap(element)));
        });
      } finally {
        nb.endGesture();
      }

      if (isDeck) setPageId(pages[0].id);
      setSelected([elements[0].id]);
      setToolState('select');
      toast({
        title: 'PDF imported',
        description: isDeck
          ? `Added ${elements.length} PDF page${elements.length === 1 ? '' : 's'} as presentation slides.`
          : `Added ${elements.length} PDF page${elements.length === 1 ? '' : 's'} to the canvas.`,
      });
    } catch (err) {
      toast({ title: 'PDF import failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setPdfProgress(null);
    }
  };

  // ---------- pointer machine ----------
  const setIx = (v: Interaction) => { ix.current = v; setDraft(v); };

  const onPointerDown = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-element-id]') || target.closest('[data-chrome]')) return;
    if (e.button === 2) return;
    setMenu(null);
    const s = localPt(e);
    const w = screenToWorld(camRef.current, s.x, s.y);
    viewportRef.current!.setPointerCapture(e.pointerId);
    if (editingId) (document.activeElement as HTMLElement | null)?.blur?.();
    if (enteredId) setEnteredId(null);

    if (e.button === 1 || (e.button === 0 && spaceHeld)) {
      if (presenting) return;
      e.preventDefault();
      return setIx({ type: 'pan', startS: s, cam: camRef.current });
    }
    if (e.button !== 0) return;

    if (inkToolActive && canEdit) {
      return setIx({ type: 'ink', points: [w.x, w.y], lastS: s });
    }
    if (presentLocked || !canEdit) return;

    if (effectiveTool !== 'select') {
      return setIx({ type: 'create', tool: effectiveTool, startS: s, startW: w, curW: w, curS: s });
    }
    const hit = topHit(w);
    if (hit) {
      if (e.shiftKey) {
        setSelected((sel) => (sel.includes(hit.id) ? sel.filter((x) => x !== hit.id) : [...sel, hit.id]));
      }
      return setIx({ type: 'press', target: 'element', hitId: hit.id, startS: s, startW: w, shift: e.shiftKey, detail: e.detail });
    }
    const sb = selRef.current.length > 1 ? selBox() : null;
    if (sb && pointInBox(w, sb)) return setIx({ type: 'press', target: 'selbg', startS: s, startW: w, shift: e.shiftKey, detail: e.detail });
    return setIx({ type: 'press', target: 'empty', startS: s, startW: w, shift: e.shiftKey, detail: e.detail });
  };

  const lastPresence = useRef(0);
  const onPointerMove = (e: React.PointerEvent) => {
    const s = localPt(e);
    const w = screenToWorld(camRef.current, s.x, s.y);
    const now = performance.now();
    if (now - lastPresence.current > 40 && !demo) {
      lastPresence.current = now;
      nb.setPresence({ x: w.x, y: w.y, pageId: isDeck ? pageId : null } as never);
    }
    const cur = ix.current;
    switch (cur.type) {
      case 'idle': return;
      case 'pan':
        return setCam({ ...cur.cam, ox: cur.cam.ox + s.x - cur.startS.x, oy: cur.cam.oy + s.y - cur.startS.y });
      case 'press': {
        if (Math.hypot(s.x - cur.startS.x, s.y - cur.startS.y) < THRESHOLD) return;
        if (cur.target === 'empty') {
          return setIx({ type: 'marquee', startW: cur.startW, curW: w, lasso: [cur.startW, w], base: cur.shift ? selRef.current : [] });
        }
        let sel = selRef.current;
        if (cur.target === 'element' && cur.hitId && !sel.includes(cur.hitId)) {
          sel = cur.shift ? [...sel, cur.hitId] : [cur.hitId];
          setSelected(sel);
        }
        const origins = new Map<string, { x: number; y: number }>();
        sel.forEach((id) => { const el = byIdRef.current.get(id); if (el) origins.set(id, { x: el.x, y: el.y }); });
        setIx({ type: 'drag', startW: cur.startW, origins });
        previewGeometry(new Map([...origins].map(([id, o]) => [id, { x: o.x + w.x - cur.startW.x, y: o.y + w.y - cur.startW.y }])));
        return;
      }
      case 'drag': {
        const dx = w.x - cur.startW.x, dy = w.y - cur.startW.y;
        previewGeometry(new Map([...cur.origins].map(([id, o]) => [id, { x: o.x + dx, y: o.y + dy }])));
        return;
      }
      case 'marquee': {
        const lasso = selectMode === 'lasso' ? [...cur.lasso, w] : cur.lasso;
        const next = { ...cur, curW: w, lasso };
        ix.current = next;
        setDraft(next);
        const rect: Box = { x: Math.min(cur.startW.x, w.x), y: Math.min(cur.startW.y, w.y), w: Math.abs(w.x - cur.startW.x), h: Math.abs(w.y - cur.startW.y) };
        const hits = visRef.current.filter((el) => (selectMode === 'lasso' ? lasso.length > 2 && lassoHits(el, lasso) : boxesTouch(aabbOf(el), rect))).map((el) => el.id);
        setSelected([...new Set([...cur.base, ...hits])]);
        return;
      }
      case 'ink': {
        if (Math.hypot(s.x - cur.lastS.x, s.y - cur.lastS.y) < 1.5) return;
        const next = { ...cur, points: [...cur.points, w.x, w.y], lastS: s };
        ix.current = next;
        setDraft(next);
        return;
      }
      case 'create': {
        const next = { ...cur, curW: w, curS: s };
        ix.current = next;
        setDraft(next);
        return;
      }
      case 'resize': {
        doResize(cur, w, e.shiftKey);
        return;
      }
      case 'rotate': {
        const element = byIdRef.current.get(cur.id);
        if (!element || !canRotate(element)) return;
        let deg = (Math.atan2(w.y - cur.center.y, w.x - cur.center.x) * 180) / Math.PI + 90;
        if (e.shiftKey) deg = Math.round(deg / 15) * 15;
        deg = ((deg % 360) + 360) % 360;
        previewOne(cur.id, { rotation: deg });
        return;
      }
      case 'endpoint': {
        const el = cur.origin;
        if (cur.which === 'start') previewOne(cur.id, { x: w.x, y: w.y, w: el.x + el.w - w.x, h: el.y + el.h - w.y });
        else previewOne(cur.id, { w: w.x - el.x, h: w.y - el.y });
        return;
      }
    }
  };

  const doResize = (cur: Extract<Interaction, { type: 'resize' }>, w: Pt, shift: boolean) => {
    const [hx, hy] = cur.handle;
    const MIN = 8;
    if (cur.single) {
      const o = [...cur.origins.values()][0];
      const b = bboxOf(o);
      const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      const rotation = canRotate(o) ? o.rotation || 0 : 0;
      const lp = rotatePt(w, c, -rotation);
      const lx = lp.x - c.x, ly = lp.y - c.y;
      let l = -b.w / 2, r = b.w / 2, t = -b.h / 2, bt = b.h / 2;
      if (hx === -1) l = Math.min(lx, r - MIN);
      if (hx === 1) r = Math.max(lx, l + MIN);
      if (hy === -1) t = Math.min(ly, bt - MIN);
      if (hy === 1) bt = Math.max(ly, t + MIN);
      if (shift && hx && hy) {
        const k = Math.max((r - l) / b.w, (bt - t) / b.h);
        const nw = b.w * k, nh = b.h * k;
        if (hx === -1) l = r - nw; else r = l + nw;
        if (hy === -1) t = bt - nh; else bt = t + nh;
      }
      const nw = r - l, nh = bt - t;
      const lc = rotatePt({ x: c.x + (l + r) / 2, y: c.y + (t + bt) / 2 }, c, rotation);
      previewOne(o.id, { x: lc.x - nw / 2, y: lc.y - nh / 2, w: nw, h: nh });
      return;
    }
    const B = cur.box;
    let x1 = B.x, y1 = B.y, x2 = B.x + B.w, y2 = B.y + B.h;
    if (hx === -1) x1 = Math.min(w.x, x2 - MIN);
    if (hx === 1) x2 = Math.max(w.x, x1 + MIN);
    if (hy === -1) y1 = Math.min(w.y, y2 - MIN);
    if (hy === 1) y2 = Math.max(w.y, y1 + MIN);
    const sx = (x2 - x1) / B.w, sy = (y2 - y1) / B.h;
    previewGeometry(new Map([...cur.origins].map(([id, o]) => [
      id, { x: x1 + (o.x - B.x) * sx, y: y1 + (o.y - B.y) * sy, w: o.w * sx, h: o.h * sy },
    ])));
  };

  const finishInk = (cur: Extract<Interaction, { type: 'ink' }>) => {
    const hl = effectiveTool === 'highlighter';
    const d = hl ? defaults.highlighter : defaults.pen;
    const sw = d.strokeWidth;
    const pb = pointsBounds(cur.points);
    const pad = sw / 2;
    const ox = pb.x - pad, oy = pb.y - pad;
    const rel = cur.points.map((v, i) => +(v - (i % 2 === 0 ? ox : oy)).toFixed(2));
    nb.addElement(makeShell('ink', { x: ox, y: oy, w: pb.w + sw, h: pb.h + sw }, {
      points: rel, color: hl ? defaults.highlighter.color : defaults.pen.color ?? defaultInk, strokeWidth: sw, opacity: hl ? defaults.highlighter.opacity : 1,
    }));
  };

  const finishCreate = (cur: Extract<Interaction, { type: 'create' }>) => {
    const moved = Math.hypot(cur.curS.x - cur.startS.x, cur.curS.y - cur.startS.y) >= THRESHOLD;
    const a = cur.startW, b = cur.curW;
    const rect: Box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
    switch (cur.tool) {
      case 'line':
      case 'arrow': {
        if (Math.hypot(cur.curS.x - cur.startS.x, cur.curS.y - cur.startS.y) <= 8) return setToolState('select');
        return commitCreated(makeShell('shape', { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }, {
          shape: cur.tool, color: defaults.line.color ?? defaultInk, strokeWidth: defaults.line.strokeWidth, fill: 'transparent',
        }));
      }
      case 'shape': {
        if (!moved) return setToolState('select');
        return commitCreated(makeShell('shape', rect, { shape: shapeKind, fill: defaults.shape.fill, color: defaults.shape.color ?? defaultInk, strokeWidth: defaults.shape.strokeWidth, borderAlign: defaults.shape.borderAlign }));
      }
      case 'text': {
        const box = moved ? rect : { x: a.x, y: a.y - 20, w: 360, h: 64 };
        const t = defaults.text;
        return commitCreated(makeShell('text', box, {
          text: '', color: t.color ?? defaultInk, fontSize: t.fontSize, bold: t.bold, italic: t.italic, align: t.align, verticalAlign: 'top', fill: 'transparent',
        }), { edit: true });
      }
      case 'sticky': {
        const box = moved ? rect : { x: a.x - 120, y: a.y - 120, w: 240, h: 240 };
        return commitCreated(makeShell('sticky', box, {
          text: '', color: '#2b2414', fontSize: defaults.sticky.fontSize, bold: false, italic: false, align: 'left', verticalAlign: 'top', fill: defaults.sticky.fill,
        }), { edit: true });
      }
      case 'code': {
        const box = moved && rect.w > 120 ? rect : { x: a.x, y: a.y, w: 540, h: 340 };
        let fileNumber = 1;
        const filenames = new Set(nb.elements.filter(e => e.kind === 'code').map(e => e.payload.filename));
        while (filenames.has(`Untitled-${fileNumber}.py`)) fileNumber++;
        return commitCreated(makeShell('code', box, { source: '', filename: `Untitled-${fileNumber}.py`, language: 'python' }), { enter: true });
      }
      case 'math': {
        const box = moved && rect.w > 200 ? rect : { x: a.x, y: a.y, w: 620, h: 380 };
        return commitCreated(makeShell('math', box, {
          expressions: [{ id: crypto.randomUUID(), expression: '', color: '#e4572e', visible: true }], sliders: {}, mode: '2d',
        }), { enter: true });
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const cur = ix.current;
    try { viewportRef.current?.releasePointerCapture(e.pointerId); } catch { /* noop */ }
    setIx({ type: 'idle' });
    switch (cur.type) {
      case 'press': {
        if (cur.target === 'empty') { if (!cur.shift) setSelected([]); return; }
        if (cur.target === 'selbg') return;
        if (cur.shift || !cur.hitId) return;
        const sel = selRef.current;
        if (sel.length > 1 && sel.includes(cur.hitId)) return setSelected([cur.hitId]);
        if (sel.length === 1 && sel[0] === cur.hitId && cur.detail < 2) {
          // deep-select: cycle to the next element under the pointer
          const stack = visRef.current.filter((el) => hitTest(el, cur.startW, camRef.current.zoom)).reverse();
          if (stack.length > 1) {
            const i = stack.findIndex((el) => el.id === cur.hitId);
            return setSelected([stack[(i + 1) % stack.length].id]);
          }
          return;
        }
        return setSelected([cur.hitId]);
      }
      case 'drag':
      case 'resize':
      case 'rotate':
      case 'endpoint':
        nb.beginGesture();
        commitGeometry(transientRef.current, nb.transact, (id, patch) => {
          if (nb.doc.getMap('elements').has(id)) nb.patchElement(id, patch);
        });
        nb.endGesture();
        previewGeometry(new Map());
        return;
      case 'ink':
        return finishInk(cur);
      case 'create':
        return finishCreate(cur);
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-chrome]')) return;
    if (presentLocked || !canEdit || effectiveTool !== 'select') return;
    const s = localPt(e);
    const w = screenToWorld(camRef.current, s.x, s.y);
    const targetId = (e.target as HTMLElement).closest('[data-element-id]')?.getAttribute('data-element-id');
    const hit = (targetId && byIdRef.current.get(targetId)) || topHit(w);
    if (hit) {
      if (hit.kind === 'text' || hit.kind === 'sticky') { setSelected([hit.id]); setEditingId(hit.id); }
      else if (INTERACTIVE_KINDS.has(hit.kind)) {
        setSelected([hit.id]);
        setEnteredId(hit.id);
        if (hit.kind === 'code') {
          const topLeft = worldToScreen(camRef.current, { x: hit.x, y: hit.y });
          const screenHeight = Math.abs(hit.h * camRef.current.zoom);
          const stdinHit = (e.target as HTMLElement).closest(`[data-testid="input-stdin-${hit.id}"]`);
          const target = stdinHit || s.y > topLeft.y + screenHeight * 0.78 ? 'stdin' : 'editor';
          requestCodeFocus(hit.id, target, { clientX: e.clientX, clientY: e.clientY });
        }
      }
      return;
    }
  };

  const exitEntered = useCallback(() => {
    setEnteredId(null);
    setFocusRequest(null);
    (document.activeElement as HTMLElement | null)?.blur?.();
  }, []);

  const onContextMenu = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-chrome]')) return;
    e.preventDefault();
    if (presentLocked || !canEdit) return;
    const s = localPt(e);
    const w = screenToWorld(camRef.current, s.x, s.y);
    const targetId = (e.target as HTMLElement).closest('[data-element-id]')?.getAttribute('data-element-id');
    const hit = targetId ? byIdRef.current.get(targetId) : topHit(w);
    if (hit && !selRef.current.includes(hit.id)) setSelected([hit.id]);
    const sb = selRef.current.length > 1 ? selBox() : null;
    setMenu({ x: Math.max(4, Math.min(s.x, vp.w - 224)), y: Math.max(4, Math.min(s.y, vp.h - 380)), onElement: !!hit || !!(sb && pointInBox(w, sb)) });
  };

  const startHandle = (e: React.PointerEvent, v: Interaction) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    viewportRef.current!.setPointerCapture(e.pointerId);
    setIx(v);
  };

  // ---------- keyboard ----------
  const cancelDraft = useCallback(() => {
    const cur = ix.current;
    if (cur.type === 'idle') return false;
    transientRef.current = new Map();
    setTransient(new Map());
    ix.current = { type: 'idle' };
    setDraft({ type: 'idle' });
    return true;
  }, []);

  const onTouchPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return;
    const points = touchPointers.current;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchGesture.current) {
      suppressedTouchPointers.current.add(e.pointerId);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (points.size < 2) return;
    const ids = [...points.keys()].slice(0, 2) as [number, number];
    const [a, b] = ids.map((id) => points.get(id)!);
    const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    touchGesture.current = {
      ids,
      camera: camRef.current,
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      midpoint,
    };
    ids.forEach((id) => suppressedTouchPointers.current.add(id));
    // A second finger always switches to viewport navigation, even if the first
    // finger had started drawing, selecting, or interacting with a widget.
    cancelDraft();
    setMenu(null);
    ids.forEach((id) => {
      try { viewportRef.current?.setPointerCapture(id); } catch { /* pointer may already have ended */ }
    });
    e.preventDefault();
    e.stopPropagation();
  };

  const onTouchPointerMoveCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch' || !touchPointers.current.has(e.pointerId)) return;
    touchPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const gesture = touchGesture.current;
    if (!gesture || !gesture.ids.includes(e.pointerId)) {
      if (suppressedTouchPointers.current.has(e.pointerId)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    const a = touchPointers.current.get(gesture.ids[0]);
    const b = touchPointers.current.get(gesture.ids[1]);
    if (!a || !b) return;
    const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    setCam(cameraForTouchGesture(
      gesture.camera,
      gesture.distance,
      distance,
      { x: gesture.midpoint.x - rect.left, y: gesture.midpoint.y - rect.top },
      { x: midpoint.x - rect.left, y: midpoint.y - rect.top },
    ));
    e.preventDefault();
    e.stopPropagation();
  };

  const onTouchPointerEndCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch' || !touchPointers.current.has(e.pointerId)) return;
    const wasNavigating = touchGesture.current !== null || suppressedTouchPointers.current.has(e.pointerId);
    touchPointers.current.delete(e.pointerId);
    suppressedTouchPointers.current.delete(e.pointerId);
    if (touchGesture.current?.ids.includes(e.pointerId)) {
      touchGesture.current = null;
      touchPointers.current.forEach((_point, id) => suppressedTouchPointers.current.add(id));
    }
    if (touchPointers.current.size === 0) suppressedTouchPointers.current.clear();
    if (wasNavigating) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onTouchPointerCancelCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch' || !touchPointers.current.has(e.pointerId)) return;
    if (touchGesture.current || suppressedTouchPointers.current.has(e.pointerId)) {
      cancelDraft();
      touchGesture.current = null;
      touchPointers.current.clear();
      suppressedTouchPointers.current.clear();
      e.preventDefault();
      e.stopPropagation();
    } else {
      touchPointers.current.delete(e.pointerId);
    }
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as Element)?.closest?.('[role="menu"],[role="dialog"]')) return;
      if ((e.metaKey || e.ctrlKey) && ['+', '=', '-', '0'].includes(e.key)) {
        e.preventDefault();
        if (!presenting) {
          if (e.key === '0') setCam(c => { const w = screenToWorld(c, vp.w / 2, vp.h / 2); return { zoom: 1, ox: vp.w / 2 - w.x, oy: vp.h / 2 - w.y }; });
          else zoomAt(e.key === '-' ? 1 / 1.2 : 1.2, vp.w / 2, vp.h / 2);
        }
        return;
      }
      if (isTypingTarget(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (e.key === ' ' && !presenting) { e.preventDefault(); setSpaceHeld(true); return; }
      if (e.key === 'Escape') {
        if (cancelDraft()) return;
        if (menu) return setMenu(null);
        if (presenting) return props.onExitPresent();
        if (enteredId) return exitEntered();
        if (selRef.current.length) return setSelected([]);
        return setToolState('select');
      }
      if (presenting) {
        if (k === 'arrowright' || k === 'pagedown' || k === ' ') goPage(1);
        if (k === 'arrowleft' || k === 'pageup') goPage(-1);
        if (canEdit && k === 'p') setPresentTool('pen');
        if (canEdit && k === 'h') setPresentTool('highlighter');
        if (k === 'v') setPresentTool('interact');
        if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) nb.redo(); else nb.undo(); }
        return;
      }
      if (!canEdit) {
        if (isDeck && (k === 'arrowright' || k === 'pagedown')) goPage(1);
        if (isDeck && (k === 'arrowleft' || k === 'pageup')) goPage(-1);
        return;
      }
      if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomAt(1.2, vp.w / 2, vp.h / 2); return; }
      if (mod && e.key === '-') { e.preventDefault(); zoomAt(1 / 1.2, vp.w / 2, vp.h / 2); return; }
      if (mod && e.key === '0') { e.preventDefault(); fitContent(); return; }
      if (e.key === 'Enter' && !mod && selRef.current.length === 1) {
        const el = byIdRef.current.get(selRef.current[0]);
        if (el && INTERACTIVE_KINDS.has(el.kind)) {
          e.preventDefault();
          setEnteredId(el.id);
          if (el.kind === 'code') requestCodeFocus(el.id, 'editor');
          return;
        }
      }
      if (mod) {
        if (k === 'z') { e.preventDefault(); if (e.shiftKey) nb.redo(); else nb.undo(); return; }
        if (k === 'y') { e.preventDefault(); nb.redo(); return; }
        if (k === 'd') { e.preventDefault(); duplicate(); return; }
        if (k === 'c') { copy(); return; }
        if (k === 'x') { copy(); deleteSelection(); return; }
        if (k === 'v') { paste(); return; }
        if (k === 'a') { e.preventDefault(); setSelected(visRef.current.map((x) => x.id)); return; }
        if (e.key === ']') { e.preventDefault(); zOrder('front'); return; }
        if (e.key === '[') { e.preventDefault(); zOrder('back'); return; }
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
      if (e.key === ']') return zOrder('forward');
      if (e.key === '[') return zOrder('backward');
      if (k.startsWith('arrow') && selRef.current.length) {
        e.preventDefault();
        const d = e.shiftKey ? 10 : 1;
        const dx = k === 'arrowleft' ? -d : k === 'arrowright' ? d : 0;
        const dy = k === 'arrowup' ? -d : k === 'arrowdown' ? d : 0;
        nb.transact(() => selRef.current.forEach((id) => { const el = byIdRef.current.get(id); if (el) nb.patchElement(id, { x: el.x + dx, y: el.y + dy }); }));
        return;
      }
      if (e.altKey || e.shiftKey) return;
      const t = TOOL_KEYS[k];
      if (t === 'rect' || t === 'ellipse') { setShapeKind(t); setTool('shape'); }
      else if (t) setTool(t);
    };
    const up = (e: KeyboardEvent) => { if (e.key === ' ') setSpaceHeld(false); };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up); };
  });

  const goPage = (d: number) => {
    if (!isDeck || !pages.length) return;
    const i = pages.findIndex((p) => p.id === pageId);
    const n = pages[Math.max(0, Math.min(pages.length - 1, i + d))];
    if (n) { setPageId(n.id); setSelected([]); setEnteredId(null); }
  };

  // paste images from system clipboard
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isTypingTarget(e.target) || !canEdit || presenting) return;
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
      if (f) { e.preventDefault(); void insertImageFile(f); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  // ---------- context ----------
  let runBlockedReason: string | null = null;
  if (demo || !props.signedIn) runBlockedReason = 'Sign in to run code. The demo runs nothing on a server.';
  else if (role === 'VIEWER' && !props.allowViewerRuns) runBlockedReason = 'The owner has not allowed viewers to run code.';
  const ctx = useMemo<BoardCtx>(() => ({
    notebookId, demo, canEdit, presenting, canRun: !runBlockedReason, runBlockedReason, signedIn: props.signedIn,
    profileId: profile?.id ?? null, canGenerate: !!profile?.canGenerate, dark,
    peers: nb.peers, getText: nb.getText, editText: nb.editText, setSelectionPresence: nb.setSelectionPresence,
    exitEntered, undo: nb.undo, redo: nb.redo,
    patchElement: nb.patchElement as BoardCtx['patchElement'], onRegenerate,
  }), [notebookId, demo, canEdit, presenting, runBlockedReason, props.signedIn, profile?.id, profile?.canGenerate, dark, nb.peers, nb.getText, nb.editText, nb.setSelectionPresence, nb.patchElement, nb.undo, nb.redo, onRegenerate, exitEntered]);

  // ---------- render ----------
  const onTextChange = useCallback((id: string, edit: (text: import('yjs').Text) => void) => nb.editText(id, 'text', edit), [nb.editText]);
  const onHeightChange = useCallback((id: string, h: number) => {
    // Auto-growing text must not turn a local resize preview into saved writes.
    if (ix.current.type !== 'idle' && ix.current.type !== 'press') return;
    nb.patchElement(id, { h });
  }, [nb.patchElement]);
  const onEditEnd = useCallback((id: string) => {
    setEditingId(null);
    const cur = byIdRef.current.get(id);
    if (cur && cur.kind === 'text' && !String(cur.payload?.text ?? '').trim()) { nb.deleteElements([id]); setSelected([]); }
  }, [nb.deleteElements]);
  const isInteractive = (el: ComataElement) =>
    INTERACTIVE_KINDS.has(el.kind) && !inkToolActive && (el.id === enteredId || presenting || !canEdit);

  const singleSel = selection.length === 1 ? selection[0] : null;
  const showHandles = !presentLocked && canEdit && selection.length > 0 && draft.type !== 'drag' && draft.type !== 'marquee';
  const toS = (p: Pt) => worldToScreen(cam, p);

  const handleOverlay = (() => {
    if (!showHandles) return null;
    if (singleSel && isLine(singleSel)) {
      const a = toS({ x: singleSel.x, y: singleSel.y });
      const b = toS({ x: singleSel.x + singleSel.w, y: singleSel.y + singleSel.h });
      return (
        <>
          <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#ec5a3b" strokeWidth={1.5} strokeDasharray="5 4" className="marching" />
          </svg>
          {(['start', 'end'] as const).map((which) => {
            const p = which === 'start' ? a : b;
            return (
              <div key={which} onPointerDown={(e) => startHandle(e, { type: 'endpoint', id: singleSel.id, which, origin: singleSel })}
                className="pointer-events-auto absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-[#ec5a3b] bg-[#fbf6ea] shadow"
                style={{ left: p.x, top: p.y }} data-testid={`handle-${which}`} />
            );
          })}
        </>
      );
    }
    const single = !!singleSel;
    const box = single ? bboxOf(singleSel!) : selBox();
    if (!box) return null;
    const rot = single && canRotate(singleSel!) ? singleSel!.rotation || 0 : 0;
    const tl = toS({ x: box.x, y: box.y });
    const W = box.w * cam.zoom, H = box.h * cam.zoom;
    const origins = () => new Map(selection.map((el) => [el.id, { ...el }]));
    return (
      <>
        {selection.length > 1 && selection.map((el) => {
          const b = aabbOf(el);
          const p = toS({ x: b.x, y: b.y });
          return <div key={el.id} className="pointer-events-none absolute border border-dashed border-[#ec5a3b]/60" style={{ left: p.x, top: p.y, width: b.w * cam.zoom, height: b.h * cam.zoom }} />;
        })}
        <div className="pointer-events-none absolute" style={{ left: tl.x, top: tl.y, width: W, height: H, transform: `rotate(${rot}deg)`, transformOrigin: 'center' }}>
          <div className={cn('absolute inset-0 border-[1.5px] border-[#ec5a3b]', singleSel?.kind === 'ink' && 'border-dashed')} />
          {HANDLES.map(([hx, hy]) => (
            <div key={`${hx}${hy}`}
              onPointerDown={(e) => startHandle(e, { type: 'resize', handle: [hx, hy], origins: origins(), box: box, single })}
              className="pointer-events-auto absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[3px] border-[1.5px] border-[#ec5a3b] bg-[#fbf6ea]"
              style={{ left: `${(hx + 1) * 50}%`, top: `${(hy + 1) * 50}%`, cursor: hx && hy ? (hx === hy ? 'nwse-resize' : 'nesw-resize') : hx ? 'ew-resize' : 'ns-resize' }}
              data-testid={`handle-resize-${hx}${hy}`} />
          ))}
          {single && canRotate(singleSel!) && (
            <>
              <div className="absolute left-1/2 top-[-22px] h-[20px] w-px bg-[#ec5a3b]" />
              <div
                onPointerDown={(e) => startHandle(e, { type: 'rotate', id: singleSel!.id, center: { x: box.x + box.w / 2, y: box.y + box.h / 2 }, orig: rot })}
                className="pointer-events-auto absolute left-1/2 top-[-30px] h-3.5 w-3.5 -translate-x-1/2 cursor-grab rounded-full border-[1.5px] border-[#ec5a3b] bg-[#fbf6ea]"
                data-testid="handle-rotate" />
            </>
          )}
        </div>
        {single && INTERACTIVE_KINDS.has(singleSel!.kind) && enteredId !== singleSel!.id && (
          <div className="pointer-events-none absolute rounded-full bg-[#1d2638] px-2 py-0.5 text-[10px] text-[#fbf6ea]" style={{ left: tl.x, top: tl.y + H + 8 }}>
            Double-click to interact
          </div>
        )}
      </>
    );
  })();

  const draftWorld = (() => {
    if (draft.type === 'ink') {
      const hl = effectiveTool === 'highlighter';
      return (
        <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1} style={{ zIndex: 100000 }}>
          <path d={inkPath(draft.points)} fill="none" stroke={hl ? defaults.highlighter.color : defaults.pen.color ?? defaultInk}
            strokeOpacity={hl ? defaults.highlighter.opacity : 1} strokeWidth={hl ? defaults.highlighter.strokeWidth : defaults.pen.strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    }
    if (draft.type === 'create') {
      const a = draft.startW, b = draft.curW;
      const r = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
      const sw = 1.5 / cam.zoom;
      return (
        <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1} style={{ zIndex: 100000 }}>
          {draft.tool === 'line' || draft.tool === 'arrow' ? (
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={defaults.line.color ?? defaultInk} strokeWidth={defaults.line.strokeWidth} strokeLinecap="round" />
          ) : draft.tool === 'shape' && shapeKind === 'ellipse' ? (
            <ellipse cx={r.x + r.w / 2} cy={r.y + r.h / 2} rx={Math.max(0, r.w / 2 - borderInset(defaults.shape.borderAlign, defaults.shape.strokeWidth))} ry={Math.max(0, r.h / 2 - borderInset(defaults.shape.borderAlign, defaults.shape.strokeWidth))} fill={defaults.shape.fill === 'transparent' ? 'none' : defaults.shape.fill} stroke={defaults.shape.color ?? defaultInk} strokeWidth={defaults.shape.strokeWidth} />
          ) : draft.tool === 'shape' ? (
            <rect {...(() => { const i = borderInset(defaults.shape.borderAlign, defaults.shape.strokeWidth); return { x: r.x + i, y: r.y + i, width: Math.max(0, r.w - 2 * i), height: Math.max(0, r.h - 2 * i) }; })()} rx={6} fill={defaults.shape.fill === 'transparent' ? 'none' : defaults.shape.fill} stroke={defaults.shape.color ?? defaultInk} strokeWidth={defaults.shape.strokeWidth} />
          ) : (
            <rect {...{ x: r.x, y: r.y, width: r.w, height: r.h }} fill="rgba(236,90,59,.06)" stroke="#ec5a3b" strokeDasharray={`${4 / cam.zoom} ${3 / cam.zoom}`} strokeWidth={sw} />
          )}
        </svg>
      );
    }
    return null;
  })();

  const marqueeOverlay = draft.type === 'marquee' ? (
    selectMode === 'lasso' ? (
      <svg className="pointer-events-none absolute inset-0 h-full w-full">
        <polygon points={draft.lasso.map((p) => { const s = toS(p); return `${s.x},${s.y}`; }).join(' ')} fill="rgba(31,138,125,.08)" stroke="#1f8a7d" strokeWidth={1.5} strokeDasharray="5 4" />
      </svg>
    ) : (() => {
      const a = toS(draft.startW), b = toS(draft.curW);
      return <div className="pointer-events-none absolute border border-[#1f8a7d] bg-[#1f8a7d]/[.08]" style={{ left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }} />;
    })()
  ) : null;

  const cursor = draft.type === 'pan' || spaceHeld ? (draft.type === 'pan' ? 'grabbing' : 'grab')
    : inkToolActive ? 'crosshair'
    : !presentLocked && canEdit && effectiveTool !== 'select' ? (effectiveTool === 'text' ? 'text' : 'crosshair') : 'default';

  const gridStyle: React.CSSProperties = isDeck
    ? { background: presenting ? '#0f141d' : 'hsl(40 25% 88%)' }
    : {
        backgroundColor: surfaceColor(background),
        backgroundImage: `radial-gradient(circle, ${dark ? 'rgba(238,240,230,.13)' : 'rgba(29,38,56,.16)'} ${Math.max(0.8, cam.zoom)}px, transparent 0)`,
        backgroundSize: `${24 * cam.zoom}px ${24 * cam.zoom}px`,
        backgroundPosition: `${cam.ox}px ${cam.oy}px`,
      };

  const pageIndex = pages.findIndex((p) => p.id === pageId);
  const peers = nb.peers.filter((p) => p.x != null && p.y != null && (isDeck ? p.pageId === pageId : !p.pageId));

  const viewport = (
    <div
      ref={viewportRef}
      className="relative h-full w-full touch-none select-none overflow-hidden outline-none"
      style={{ ...gridStyle, cursor }}
      onPointerDownCapture={onTouchPointerDownCapture}
      onPointerMoveCapture={onTouchPointerMoveCapture}
      onPointerUpCapture={onTouchPointerEndCapture}
      onPointerCancelCapture={onTouchPointerCancelCapture}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => { cancelDraft(); }}
      onDoubleClickCapture={onDoubleClick}
      onContextMenuCapture={onContextMenu}
      onDragOver={(e) => { if (canEdit && !presenting) e.preventDefault(); }}
      onDrop={(e) => {
        if (!canEdit || presenting) return;
        e.preventDefault();
        const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
        if (f) { const s = localPt(e); void insertImageFile(f, screenToWorld(camRef.current, s.x, s.y)); }
      }}
      data-testid="board-viewport"
    >
      <div className="absolute left-0 top-0" style={{ transform: `translate(${cam.ox}px, ${cam.oy}px) scale(${cam.zoom})`, transformOrigin: '0 0' }}>
        {isDeck && page && (
          <div className="pointer-events-none absolute left-0 top-0" style={{ width: PAGE_W, height: PAGE_H, background: surfaceColor(page.background), boxShadow: presenting ? 'none' : '0 30px 80px -40px rgba(29,38,56,.55), 0 0 0 1px rgba(29,38,56,.06)' }} />
        )}
        {visible.map((el, i) => (
          <ElementView
            key={el.id}
            el={el}
            rank={i + 1}
            interactive={isInteractive(el)}
            editing={editingId === el.id && canEdit && !presenting}
            defaultInk={defaultInk}
            onTextChange={onTextChange}
            text={el.kind === 'text' || el.kind === 'sticky' ? nb.getText(el.id, 'text') : null}
            peers={nb.peers}
            onSelectionChange={nb.setSelectionPresence}
            focusRequest={focusRequest?.id === el.id ? focusRequest : null}
            onUndo={nb.undo}
            onRedo={nb.redo}
            onHeightChange={canEdit ? onHeightChange : undefined}
            onEditEnd={onEditEnd}
          />
        ))}
        {draftWorld}
      </div>
      <div className="pointer-events-none absolute inset-0" style={{ zIndex: 5 }}>
        {handleOverlay}
        {marqueeOverlay}
        {peers.map((p) => {
          const s = toS({ x: p.x!, y: p.y! });
          return (
            <div key={p.clientId} className="absolute transition-transform duration-75" style={{ transform: `translate(${s.x}px, ${s.y}px)` }}>
              <svg width="16" height="18" viewBox="0 0 16 18"><path d="M1 1 L14 9 L8 10 L5 16 Z" fill={p.color} stroke="#fff" strokeWidth="1.2" /></svg>
              <span className="ml-3 rounded-full px-1.5 py-0.5 text-[10px] font-semibold text-white" style={{ background: p.color }}>{p.name}</span>
            </div>
          );
        })}
      </div>
      {menu && (
        <ContextMenu
          x={menu.x} y={menu.y} onElement={menu.onElement} single={selection.length === 1}
          pages={isDeck ? pages.map((p, i) => ({ id: p.id, n: i + 1, current: p.id === pageId })) : null}
          onClose={() => setMenu(null)}
          actions={{
            copy, cut: () => { copy(); deleteSelection(); }, paste, duplicate, del: deleteSelection,
            selectAll: () => setSelected(visRef.current.map((x) => x.id)),
            z: zOrder,
            moveTo: (pid) => { nb.moveToPage(selRef.current, pid); setSelected([]); toast({ title: `Moved to page ${pages.findIndex((p) => p.id === pid) + 1}` }); },
            canPaste: clipboard.els.length > 0,
          }}
        />
      )}
    </div>
  );

  if (presenting) {
    return (
      <BoardContext.Provider value={ctx}>
        <div className="fixed inset-0 z-50 bg-[#0f141d]" data-testid="present-mode">
          {viewport}
          <div data-chrome className="absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-2xl bg-[#1d2638]/90 p-1.5 text-[#fbf6ea] shadow-2xl backdrop-blur">
            <PBtn active={presentTool === 'interact'} onClick={() => setPresentTool('interact')} label="Interact" testId="present-tool-interact"><MousePointer2 className="h-4 w-4" /></PBtn>
            {canEdit && <PBtn active={presentTool === 'pen'} onClick={() => setPresentTool('pen')} label="Pen" testId="present-tool-pen"><PenLine className="h-4 w-4" /></PBtn>}
            {canEdit && <PBtn active={presentTool === 'highlighter'} onClick={() => setPresentTool('highlighter')} label="Highlighter" testId="present-tool-highlighter"><Highlighter className="h-4 w-4" /></PBtn>}
            <span className="mx-1 h-5 w-px bg-white/20" />
            <PBtn onClick={() => goPage(-1)} label="Previous" testId="button-present-prev" disabled={pageIndex <= 0}><ChevronLeft className="h-4 w-4" /></PBtn>
            <span className="min-w-[56px] text-center font-mono text-sm tabular-nums" data-testid="text-page-counter">{pageIndex + 1} / {pages.length}</span>
            <PBtn onClick={() => goPage(1)} label="Next" testId="button-present-next" disabled={pageIndex >= pages.length - 1}><ChevronRight className="h-4 w-4" /></PBtn>
            <span className="mx-1 h-5 w-px bg-white/20" />
            <PBtn onClick={props.onExitPresent} label="Exit" testId="button-present-exit"><X className="h-4 w-4" /></PBtn>
          </div>
        </div>
      </BoardContext.Provider>
    );
  }

  return (
    <BoardContext.Provider value={ctx}>
      <div className="flex h-full w-full overflow-hidden">
        {isDeck && (
          <PageSidebar
            pages={pages} elements={nb.elements} current={pageId}
            onSelect={(id) => { setPageId(id); setSelected([]); setEnteredId(null); }}
            canEdit={canEdit} addPage={nb.addPage} duplicatePage={nb.duplicatePage} deletePage={nb.deletePage}
            reorderPages={nb.reorderPages} setPageBackground={nb.setPageBackground}
          />
        )}
        <div className="relative min-w-0 flex-1">
          {viewport}
          {canEdit && (
            <div data-chrome className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2">
              <PropertiesBar selection={selection} tool={tool} defaults={defaults} setDefaults={setDefaults} applyPayload={applyPayload} defaultInk={defaultInk} />
            </div>
          )}
          {canEdit && (
            <div data-chrome className="pointer-events-none absolute bottom-4 left-1/2 z-10 -translate-x-1/2">
              <Dock
                tool={tool} setTool={setTool} shapeKind={shapeKind} setShapeKind={setShapeKind}
                selectMode={selectMode} setSelectMode={setSelectMode}
                onImage={() => (demo ? toast({ title: 'Images need an account', description: 'Sign in to upload images to your own notebooks.' }) : fileRef.current?.click())}
                onGenerate={() => setGenOpen(true)}
                undo={nb.undo} redo={nb.redo} canUndo={nb.canUndo} canRedo={nb.canRedo}
                imageNote={demo ? 'Image or PDF (sign in to upload)' : null}
                imageDisabled={!!pdfProgress}
              />
            </div>
          )}
          {pdfProgress && (
            <div data-chrome role="status" aria-live="polite" className="pointer-events-none absolute bottom-[4.5rem] left-1/2 z-20 flex max-w-[min(92vw,30rem)] -translate-x-1/2 items-center gap-2 rounded-xl border border-[#1d2638]/10 bg-[#fbf6ea]/95 px-3 py-2 text-xs text-[#1d2638] shadow-lg">
              <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-[#1d2638]/20 border-t-[#ec5a3b]" />
              <span className="truncate">{pdfProgress.fileName}</span>
              <span className="shrink-0 text-[#1d2638]/60">
                {pdfProgress.detail
                  ? `${pdfProgress.detail.phase === 'rendering' ? 'Rendering' : 'Uploading'} ${pdfProgress.detail.pageNumber}/${pdfProgress.detail.totalPages}`
                  : 'Preparing PDF…'}
              </span>
            </div>
          )}
          {!canEdit && (
            <div data-chrome className="absolute bottom-4 left-1/2 z-10 -translate-x-1/2 rounded-full bg-[#1d2638] px-4 py-1.5 text-xs text-[#fbf6ea] shadow-lg">
              View only. Code, graphs and widgets stay interactive.
            </div>
          )}
          <div data-chrome className="absolute bottom-4 right-4 z-10 flex items-center gap-0.5 rounded-xl border border-[#1d2638]/10 bg-[#fbf6ea]/95 p-1 text-[#1d2638] shadow">
            <button type="button" onClick={() => zoomAt(1 / 1.2, vp.w / 2, vp.h / 2)} className="grid h-7 w-7 place-items-center rounded-lg hover:bg-[#1d2638]/10" data-testid="button-zoom-out"><Minus className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => setCam((c) => { const w = screenToWorld(c, vp.w / 2, vp.h / 2); return { zoom: 1, ox: vp.w / 2 - w.x, oy: vp.h / 2 - w.y }; })} className="w-12 font-mono text-[11px] tabular-nums" data-testid="button-zoom-reset">{Math.round(cam.zoom * 100)}%</button>
            <button type="button" onClick={() => zoomAt(1.2, vp.w / 2, vp.h / 2)} className="grid h-7 w-7 place-items-center rounded-lg hover:bg-[#1d2638]/10" data-testid="button-zoom-in"><Plus className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={fitContent} className="grid h-7 w-7 place-items-center rounded-lg hover:bg-[#1d2638]/10" title="Fit" data-testid="button-zoom-fit"><Maximize className="h-3.5 w-3.5" /></button>
          </div>
          {!visible.length && canEdit && draft.type === 'idle' && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <div className={cn('text-center rise', dark ? 'text-[#eef0e6]/70' : 'text-[#1d2638]/60')}>
                <div className="font-display text-3xl italic">A blank surface.</div>
                <p className="mt-2 text-sm">Press <kbd className="font-mono">P</kbd> to draw, <kbd className="font-mono">T</kbd> for text, or pick code and math from the dock.</p>
              </div>
            </div>
          )}
        </div>
      </div>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.pdf" className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) void importPdfFile(f);
          else void insertImageFile(f);
        }} data-testid="input-image-file" />
      <GenerateDialog open={genOpen} onOpenChange={setGenOpen} demo={demo} canGenerate={!!profile?.canGenerate} onGenerate={startGeneration} onSpawn={spawnFromLibrary} />
    </BoardContext.Provider>
  );
}

function PBtn({ active, onClick, label, children, testId, disabled }: { active?: boolean; onClick: () => void; label: string; children: React.ReactNode; testId: string; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={label}
      className={cn('grid h-9 w-9 place-items-center rounded-xl transition active:scale-90 disabled:opacity-30', active ? 'bg-[#ec5a3b] text-white' : 'hover:bg-white/10')}
      data-testid={testId}>
      {children}
    </button>
  );
}

type MenuActions = {
  copy: () => void; cut: () => void; paste: () => void; duplicate: () => void; del: () => void; selectAll: () => void;
  z: (op: 'forward' | 'backward' | 'front' | 'back') => void; moveTo: (pageId: string) => void; canPaste: boolean;
};

function MenuItem({ label, kbd, onClick, disabled, danger, testId }: { label: string; kbd?: string; onClick: () => void; disabled?: boolean; danger?: boolean; testId: string }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick}
      className={cn('flex w-full items-center justify-between gap-6 rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-[#1d2638]/[.07] focus-visible:bg-[#1d2638]/[.07] focus-visible:outline-none disabled:opacity-35', danger && 'text-[#c13a20]')}
      data-testid={testId}>
      {label}{kbd && <span className="font-mono text-[10px] opacity-50">{kbd}</span>}
    </button>
  );
}

const Item = MenuItem;

function ContextMenu({ x, y, onElement, single, pages, actions, onClose }: {
  x: number; y: number; onElement: boolean; single: boolean; pages: { id: string; n: number; current: boolean }[] | null; actions: MenuActions; onClose: () => void;
}) {
  const [sub, setSub] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => { menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus(); }, [x, y]);
  return (
    <div ref={menuRef} role="menu" aria-label="Canvas actions" data-chrome className="absolute z-30 min-w-[210px] rounded-xl border border-[#1d2638]/10 bg-[#fbf6ea] p-1 text-[#1d2638] shadow-[0_20px_40px_-18px_rgba(29,38,56,.55)]"
      onClick={(e) => { if ((e.target as Element).closest('[role="menuitem"]')) onClose(); }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); onClose(); }
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
          e.preventDefault();
          const buttons = Array.from(menuRef.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
          buttons[next]?.focus();
        }
      }}
      style={{ left: x, top: y, maxHeight: 'min(380px, calc(100% - 8px))', overflowY: 'auto' }} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} data-testid="context-menu">
      {onElement ? (
        <>
          <Item label="Copy" kbd="Ctrl C" onClick={actions.copy} testId="menu-copy" />
          <Item label="Cut" kbd="Ctrl X" onClick={actions.cut} testId="menu-cut" />
          <Item label="Paste" kbd="Ctrl V" onClick={actions.paste} disabled={!actions.canPaste} testId="menu-paste" />
          <Item label="Duplicate" kbd="Ctrl D" onClick={actions.duplicate} testId="menu-duplicate" />
          <div className="my-1 h-px bg-[#1d2638]/10" />
          <Item label="Bring forward" kbd="]" onClick={() => actions.z('forward')} disabled={!single} testId="menu-forward" />
          <Item label="Send backward" kbd="[" onClick={() => actions.z('backward')} disabled={!single} testId="menu-backward" />
          <Item label="Bring to front" kbd="Ctrl ]" onClick={() => actions.z('front')} disabled={!single} testId="menu-front" />
          <Item label="Send to back" kbd="Ctrl [" onClick={() => actions.z('back')} disabled={!single} testId="menu-back" />
          {pages && pages.length > 1 && (
            <div className="relative">
              <div className="my-1 h-px bg-[#1d2638]/10" />
              <button type="button" onClick={() => setSub(v => !v)} aria-expanded={sub} className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[13px] hover:bg-[#1d2638]/[.07]" data-testid="menu-move-to-page">
                Move to page <ChevronRight className="h-3.5 w-3.5" />
              </button>
              {sub && (
                <div className="ml-2 max-h-40 overflow-y-auto border-l border-[#1d2638]/15 pl-1">
                  {pages.map((p) => (
                    <Item key={p.id} label={`Page ${p.n}`} disabled={p.current} onClick={() => actions.moveTo(p.id)} testId={`menu-move-page-${p.n}`} />
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="my-1 h-px bg-[#1d2638]/10" />
          <Item label="Delete" kbd="Del" onClick={actions.del} danger testId="menu-delete" />
        </>
      ) : (
        <>
          <Item label="Paste" kbd="Ctrl V" onClick={actions.paste} disabled={!actions.canPaste} testId="menu-paste" />
          <Item label="Select all" kbd="Ctrl A" onClick={actions.selectAll} testId="menu-select-all" />
        </>
      )}
    </div>
  );
}
