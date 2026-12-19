import { computed, ref, shallowRef } from "vue";
import type { FoliateBook, RelocateDetail, View } from "foliate-js/view.js";
import {
  chooseEpubFile,
  clipRendererScrollbars,
  applyRendererTheme,
  destroyView,
  formatLanguageMap,
  getRendererView,
  openEpubInTauri,

  readerCssFor,
  DEFAULT_READER_STYLE,
  readCfiFromDocument,
  releaseOpenedFile,
  rendererContents,
  rendererDirection,
  rendererDocuments,
  scrollRendererTo,
  setRendererCss,
  setRendererViewProvider,
  type ReaderStyle,
  type TocItem,
} from "./reader";
import { buildWindowToken } from "./windows";

export interface TocEntry {
  label: string;
  href?: string;
  depth: number;
  key: number;
}

export const bookInfo = ref({ title: "", author: "", coverUrl: "" });
export const toc = ref<TocItem[]>([]);
export const loading = ref(false);
export const error = ref("");
export const progress = ref(0);
export const locationLabel = ref("");
export const chapterLabel = ref("");
export const pageLabel = ref("");
export const percentLabel = ref("");
export const tocEntries = computed(() => {
  const out: TocEntry[] = [];
  const walk = (items: TocItem[], depth: number) => {
    for (const item of items) {
      const entry: TocEntry = {
        label: (item.label ?? "").trim() || "(无标题)",
        href: item.href,
        depth,
        key: out.length,
      };
      out.push(entry);
      if (item.subitems?.length) walk(item.subitems, depth + 1);
    }
  };
  walk(toc.value, 0);
  return out;
});
export const activeTocKey = ref(-1);
export const viewRef = shallowRef<View | null>(null);
export const lastPath = ref(localStorage.getItem("hreader:last-path") ?? "");
export const scrollMode = ref(
  localStorage.getItem("hreader:scroll-mode") === "scrolled",
);

setRendererViewProvider(() => viewRef.value as unknown as HTMLElement | null);

const STYLE_KEY = "hreader:reader-style";



function isDarkHex(hex: string) {
  const s = (hex || "").replace("#", "");
  const full = s.length === 3 ? s.split("").map((c) => c + c).join("") : s;
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return (r * 299 + g * 587 + b * 114) / 1000 < 128;
}

function readSavedStyle(): ReaderStyle {
  try {
    const raw = localStorage.getItem(STYLE_KEY);
    if (!raw) return { ...DEFAULT_READER_STYLE };
    const parsed = JSON.parse(raw) as Partial<ReaderStyle> & { pageMargin?: number };
    const legacy = parsed.pageMargin;
    const next: ReaderStyle = { ...DEFAULT_READER_STYLE, ...parsed };
    if (next.marginTop === undefined) next.marginTop = legacy ?? DEFAULT_READER_STYLE.marginTop;
    if (next.marginLeft === undefined) next.marginLeft = legacy ?? DEFAULT_READER_STYLE.marginLeft;
    if (parsed.themeMode === undefined) next.themeMode = isDarkHex(next.background) ? "dark" : "light";
    return next;
  } catch {
    return { ...DEFAULT_READER_STYLE };
  }
}

export const readerStyle = ref<ReaderStyle>(readSavedStyle());

let viewResizeObserver: ResizeObserver | null = null;
let reloadTimer: ReturnType<typeof setTimeout> | null = null;
let reloadInFlight = false;

function applyColumns(renderer: unknown) {
  const el = renderer as HTMLElement | undefined | null;
  if (!el) return;
  if (!("render" in el)) return;
  const st = readerStyle.value;
  const host = (viewRef.value as unknown as HTMLElement | undefined)?.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  const availH = host && host.height > 100 ? host.height : box.height;
  const availW = host && host.width > 100 ? host.width : box.width;
  const gapPct = Math.min(40, Math.max(0, (200 * st.marginLeft) / Math.max(200, availW)));
  let changed = false;
  const forceSet = (k: string, v: string) => {
    if (el.getAttribute(k) === v) return;
    el.setAttribute(k, v);
    changed = true;
  };
  forceSet("max-column-count", String(scrollMode.value ? 1 : st.columns));
  forceSet("gap", `${Math.round(gapPct * 100) / 100}%`);
  forceSet("max-block-size", `${Math.max(200, Math.round(availH - st.marginTop * 2))}px`);
  forceSet("margin", `${st.marginTop}px`);
  if (!changed) return;
  const r = el as unknown as { render?: () => void; scrollToAnchor?: unknown };
  if (typeof r.render === "function") r.render();
}

function readDocBackground(el: HTMLElement | null | undefined): string | undefined {
  const renderer = el as unknown as {
    getContents?: () => { doc?: Document }[];
  } | null;
  const doc = renderer?.getContents?.()?.[0]?.doc;
  if (!doc?.body || !doc.defaultView) return undefined;
  try {
    const bodyStyle = doc.defaultView.getComputedStyle(doc.body);
    const hasBody = bodyStyle.backgroundColor !== "rgba(0, 0, 0, 0)"
      || bodyStyle.backgroundImage !== "none";
    return hasBody
      ? bodyStyle.background
      : doc.defaultView.getComputedStyle(doc.documentElement).background;
  } catch {
    return undefined;
  }
}

function refreshRenderedBackground(el: HTMLElement | null | undefined) {
  const renderer = el as unknown as {
    docBackground?: string;
    render?: () => void;
  } | null;
  if (!renderer) return;
  const background = readDocBackground(el);
  if (background) renderer.docBackground = background;
  renderer.render?.();
}

function applyReaderStyle() {
  if (!viewRef.value) return;
  const css = readerCssFor(scrollMode.value, readerStyle.value);
  setRendererCss(css);
  const renderer = viewRef.value.renderer as unknown as {
    setStyles?: (styles: string) => void;
  } | null;
  const el = renderer as unknown as HTMLElement | null;
  applyRendererTheme(el, readerStyle.value.background);
  applyRendererTheme(viewRef.value as unknown as HTMLElement | null, readerStyle.value.background);
  refreshRenderedBackground(el);
  renderer?.setStyles?.(css);
  applyColumns(renderer);
}


export function setReaderStyle(patch: Partial<ReaderStyle>) {
  readerStyle.value = { ...readerStyle.value, ...patch };
  try {
    localStorage.setItem(STYLE_KEY, JSON.stringify(readerStyle.value));
  } catch {
    /* 存储失败时忽略 */
  }
  applyReaderStyle();
  scheduleReloadCurrentBook();
}

export function resetReaderStyle() {
  readerStyle.value = { ...DEFAULT_READER_STYLE };
  try {
    localStorage.setItem(STYLE_KEY, JSON.stringify(readerStyle.value));
  } catch {
    /* 存储失败时忽略 */
  }
  applyReaderStyle();
  scheduleReloadCurrentBook();
}

export function scheduleReloadCurrentBook(delay = 250) {
  if (!viewRef.value || reloadInFlight) return;
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    reloadTimer = null;
    void reloadCurrentBook();
  }, delay);
}

async function reloadCurrentBook() {
  const view = viewRef.value;
  const host = view?.parentElement;
  const path = lastPath.value;
  if (!view || !host || !path || reloadInFlight) return;
  const firstDoc = rendererDocuments()[0];
  const cfi = firstDoc ? readCfiFromDocument(firstDoc) : null;
  const lastLocation =
    (view as unknown as { lastLocation?: unknown }).lastLocation ?? null;
  reloadInFlight = true;
  try {
    const ok = await openBook(path, host, lastLocation);
    if (ok && cfi) {
      try {
        await viewRef.value?.goTo(cfi);
      } catch {
        /* 定位失败时保留 lastLocation 的位置 */
      }
    }
  } finally {
    reloadInFlight = false;
  }
}

const rememberPath = (path: string) => {
  lastPath.value = path;
  localStorage.setItem("hreader:last-path", path);
};

const revokeCover = () => {
  if (bookInfo.value.coverUrl) URL.revokeObjectURL(bookInfo.value.coverUrl);
  bookInfo.value = { title: "", author: "", coverUrl: "" };
};

let programmaticTurns = 0;
let autoFollowHold = 0;
let manualTurnSeq = 0;
let lastRelocatedPage = 0;
let pageWatchTimer: ReturnType<typeof setInterval> | null = null;
const pageChangeListeners = new Set<
  (page: number, programmatic: boolean) => void
>();

export function onPageChange(
  fn: (page: number, programmatic: boolean) => void,
): () => void {
  pageChangeListeners.add(fn);
  return () => pageChangeListeners.delete(fn);
}

function emitPageChange(page: number) {
  if (page === lastRelocatedPage) return;
  const programmatic = programmaticTurns > 0 || autoFollowHold > 0;
  lastRelocatedPage = page;
  for (const fn of pageChangeListeners) {
    try {
      fn(page, programmatic);
    } catch {
      /* 忽略回调异常 */
    }
  }
}

function watchPageChanges() {
  if (pageWatchTimer) return;
  lastRelocatedPage = currentPageIndex();
  pageWatchTimer = setInterval(() => {
    if (!viewRef.value) return;
    const r = getRendererView() as unknown as { scrolled?: boolean } | null;
    if (r?.scrolled) {
      lastRelocatedPage = 0;
      return;
    }
    const page = currentPageIndex();
    if (page > 0) emitPageChange(page);
  }, 300);
}

function stopWatchPageChanges() {
  if (pageWatchTimer) {
    clearInterval(pageWatchTimer);
    pageWatchTimer = null;
  }
}

function splitHref(href: string): { path: string; fragment: string } {
  const [rawPath = "", rawFragment = ""] = href.split("#");
  const decode = (v: string) => {
    try {
      return decodeURIComponent(v);
    } catch {
      return v;
    }
  };
  return { path: decode(rawPath).trim(), fragment: decode(rawFragment).trim() };
}

function pathToSection(path: string): number {
  const book = viewRef.value?.book as unknown as {
    sections?: { id?: string }[];
    resources?: { spine?: { href?: string }[] };
  };
  if (!path) return -1;
  const sections = book?.sections ?? [];
  const spine = book?.resources?.spine ?? [];
  for (let i = 0; i < spine.length; i++) {
    if (spine[i]?.href === path) return i;
  }
  for (let i = 0; i < sections.length; i++) {
    if (sections[i]?.id === path) return i;
  }
  return -1;
}

interface TocAnchor {
  key: number;
  section: number;
  domId: string;
}

function tocAnchors(): TocAnchor[] {
  const out: TocAnchor[] = [];
  const book = viewRef.value?.book as unknown as {
    sections?: { id?: string | number }[];
    resolveHref?: (href: string) => { index?: number } | null;
  };
  const sections = book?.sections ?? [];
  let lastSection = -1;
  let lastPath = "";
  const basePath = splitHref(tocEntries.value.find((e) => e.href)?.href ?? "").path;

  for (const e of tocEntries.value) {
    if (!e.href) continue;
    const raw = e.href.trim();
    const posMatch = raw.match(/filepos:([^\s#?]+)/i);
    if (posMatch) {
      const pos = posMatch[1];
      let section = lastSection;
      const resolved = book?.resolveHref?.(`filepos:${pos}`);
      if (typeof resolved?.index === "number") section = resolved.index;
      if (section < 0) section = 0;
      lastSection = section;
      out.push({ key: e.key, section, domId: `filepos${pos}` });
      continue;
    }
    const { path, fragment } = splitHref(raw);
    if (!path && !fragment) continue;
    const section = pathToSection(path || lastPath || basePath);
    if (section < 0) continue;
    if (path) lastPath = path;
    lastSection = section;
    const domId = fragment || (sections[section]?.id != null ? `hreader-sec-${section}` : "");
    out.push({ key: e.key, section, domId });
  }
  return out;
}

function findFragmentElement(doc: Document, id: string): Element | null {
  if (!id) return null;
  try {
    return doc.getElementById(id) ?? doc.querySelector(`[name="${CSS.escape(id)}"]`);
  } catch {
    return null;
  }
}

function visibleAnchor(contents: { index: number; doc: Document }[]): Range | null {
  const renderer = getRendererView() as unknown as {
    page?: number;
    pages?: number;
    scrolled?: boolean;
  } | null;
  if (renderer?.scrolled) {
    for (const c of contents) {
      const body = c.doc.body;
      if (!body) continue;
      const blocks = Array.from(
        body.querySelectorAll("p, li, blockquote, h1, h2, h3, h4, h5, h6, div"),
      );
      for (const el of blocks) {
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0) continue;
        if (rect.bottom > 60 && rect.top < window.innerHeight) {
          const r = c.doc.createRange();
          r.setStart(el, 0);
          r.setEnd(el, 0);
          return r;
        }
      }
    }
    return null;
  }
  return null;
}

function syncActiveToc(range: Range | null) {
  const contents = rendererContents();
  if (!contents.length || !tocEntries.value.length) {
    activeTocKey.value = -1;
    return;
  }
  const anchors = tocAnchors();
  if (!anchors.length) return;

  const active = contents.find((c) => {
    if (!range) return false;
    try {
      return c.doc === range.startContainer.getRootNode();
    } catch {
      return false;
    }
  });
  const cur = active ?? contents[0];
  const doc = cur.doc;
  const start = range?.startContainer ?? doc.body;

  let best = -1;
  for (const a of anchors) {
    if (a.section < cur.index) {
      best = a.key;
      continue;
    }
    if (a.section > cur.index) break;
    const el = findFragmentElement(doc, a.domId);
    if (!el || range == null) {
      best = a.key;
      continue;
    }
    try {
      const cmp = el.compareDocumentPosition(start);
      if (cmp & Node.DOCUMENT_POSITION_FOLLOWING) best = a.key;
    } catch {
      best = a.key;
    }
  }
  if (best === -1) best = anchors[0].key;
  activeTocKey.value = best;
}

export function refreshActiveToc() {
  pendingRange = visibleAnchor(rendererContents()) ?? pendingRange;
  syncActiveToc(pendingRange);
}

function onRelocate(e: Event) {
  const detail = (e as CustomEvent<RelocateDetail>).detail;
  if (detail?.fraction != null) progress.value = detail.fraction;
  const parts: string[] = [];
  const tocLabel = detail?.tocItem?.label ?? detail?.label;
  if (tocLabel) parts.push(tocLabel);
  if (detail?.pageItem?.label) parts.push(detail.pageItem.label);
  if (typeof detail?.fraction === "number")
    parts.push(`${(detail.fraction * 100).toFixed(1)}%`);
  chapterLabel.value = tocLabel ?? "";
  pageLabel.value = detail?.pageItem?.label ?? "";
  percentLabel.value =
    typeof detail?.fraction === "number"
      ? `${(detail.fraction * 100).toFixed(1)}%`
      : "";
  locationLabel.value = parts.join(" · ");
  pendingRange = detail?.range ?? null;
  scheduleSyncActiveToc();
}

let pendingRange: Range | null = null;
let activeTocTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSyncActiveToc() {
  if (activeTocTimer) return;
  activeTocTimer = setTimeout(() => {
    activeTocTimer = null;
    syncActiveToc(pendingRange);
  }, 80);
}

let activeToken = "";

export async function closeBook() {
  if (viewResizeObserver) {
    viewResizeObserver.disconnect();
    viewResizeObserver = null;
  }
  stopWatchPageChanges();
  destroyView(viewRef.value);
  viewRef.value = null;
  if (activeToken) {
    void releaseOpenedFile(activeToken);
    activeToken = "";
  }
  programmaticTurns = 0;
  lastRelocatedPage = 0;
  revokeCover();
  toc.value = [];
  progress.value = 0;
  locationLabel.value = "";
  chapterLabel.value = "";
  pageLabel.value = "";
  percentLabel.value = "";
  error.value = "";
  activeTocKey.value = -1;
  pendingRange = null;
  if (activeTocTimer) {
    clearTimeout(activeTocTimer);
    activeTocTimer = null;
  }
}

function applyFlow() {
  const renderer = viewRef.value?.renderer;
  if (!renderer) return;
  const el = renderer as unknown as HTMLElement;
  el.setAttribute("flow", scrollMode.value ? "scrolled" : "paginated");
  applyColumns(el);
  setRendererCss(readerCssFor(scrollMode.value, readerStyle.value));
  clipRendererScrollbars(el);
}

export function setScrollMode(scrolled: boolean) {
  if (scrollMode.value === scrolled) return;
  scrollMode.value = scrolled;
  localStorage.setItem(
    "hreader:scroll-mode",
    scrolled ? "scrolled" : "paginated",
  );
  applyFlow();
}

export function toggleScrollMode() {
  setScrollMode(!scrollMode.value);
}

export async function openBook(
  path: string,
  host: HTMLElement,
  lastLocation: unknown = null,
  token: string = buildWindowToken("reader"),
): Promise<boolean> {
  loading.value = true;
  await closeBook();
  try {
    activeToken = token;
    const file = await openEpubInTauri(path, token);
    const cssAtOpen = readerCssFor(scrollMode.value, readerStyle.value);

    const view = document.createElement("foliate-view") as unknown as View;
    view.style.display = "block";
    view.style.width = "100%";
    view.style.height = "100%";
    host.appendChild(view);
    viewRef.value = view;

    if (viewResizeObserver) viewResizeObserver.disconnect();
    viewResizeObserver = new ResizeObserver(() => {
      const r = view.renderer;
      if (r) applyColumns(r);
    });
    viewResizeObserver.observe(host);

    view.addEventListener("relocate", onRelocate);
    await view.open(file);

    const initialRenderer = view.renderer as unknown as HTMLElement & {
      setStyles?: (styles: string) => void;
    };
    initialRenderer.setAttribute(
      "flow",
      scrollMode.value ? "scrolled" : "paginated",
    );
    initialRenderer.setStyles?.(cssAtOpen);
    applyRendererTheme(view as unknown as HTMLElement | null, readerStyle.value.background);
    applyColumns(initialRenderer);

    if (view.isFixedLayout) error.value = "该书籍为固定版式（暂未渲染）";
    else applyFlow();

    clipRendererScrollbars(view.renderer as unknown as HTMLElement);
    installWheelTurn(view);

    const book: FoliateBook | undefined = view.book;
    bookInfo.value.title =
      formatLanguageMap(book?.metadata?.title) || "未命名书籍";
    bookInfo.value.author = formatLanguageMap(book?.metadata?.author) || "";
    toc.value = (book?.toc ?? []) as TocItem[];

    book?.getCover?.().then((blob) => {
      if (blob) bookInfo.value.coverUrl = URL.createObjectURL(blob);
    });

    await view.init({ lastLocation });
    watchPageChanges();
    rememberPath(path);

    return true;
  } catch (e) {
    error.value = String(e);
    return false;
  } finally {
    loading.value = false;
  }
}

export async function pickAndOpen(host: HTMLElement) {
  const base = lastPath.value.replace(/[^\\/]+$/, "");
  const path = await chooseEpubFile(base || undefined);
  if (path) await openBook(path, host);
}

export async function reopenLast(host: HTMLElement) {
  if (lastPath.value) await openBook(lastPath.value, host);
}

type ScrollableRenderer = HTMLElement & {
  scrolled?: boolean;
  size?: number;
  viewSize?: number;
  containerPosition?: number;
  getContents?: () => { doc: Document; index: number }[];
};

const wheelDocs = new WeakSet<Document>();
let wheelFlowLock: ReturnType<typeof setTimeout> | null = null;

function contentScrollMax(renderer: ScrollableRenderer): number {
  const doc = renderer.getContents?.().find((c) => c.doc)?.doc;
  const body = doc?.body;
  return Math.max(
    0,
    (body?.scrollWidth ?? 0) - (renderer.viewSize ?? 0),
    (body?.scrollHeight ?? 0) - (renderer.viewSize ?? 0),
  );
}

function handleWheel(e: WheelEvent) {
  if (e.ctrlKey) return;
  const renderer = viewRef.value?.renderer as unknown as
    | ScrollableRenderer
    | undefined;
  if (!renderer) return;
  const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  if (!delta) return;
  if (scrollMode.value && renderer.scrolled) {
    e.preventDefault();
    const step = Math.min(360, Math.max(48, Math.abs(delta)));
    const pos = renderer.containerPosition ?? 0;
    const max = contentScrollMax(renderer);
    const target = pos + (delta > 0 ? step : -step);
    if (target <= 0 || target >= max) {
      if (wheelFlowLock) return;
      wheelFlowLock = setTimeout(() => (wheelFlowLock = null), 220);
      if (delta > 0) turnPage(true);
      else turnPage(false);
      return;
    }
    renderer.containerPosition = target;
    return;
  }
  e.preventDefault();
  if (wheelFlowLock) return;
  wheelFlowLock = setTimeout(() => (wheelFlowLock = null), 180);
  if (delta > 0) turnPage(true);
  else turnPage(false);
}

function bindWheelToDoc(doc: Document | undefined) {
  if (!doc || wheelDocs.has(doc)) return;
  wheelDocs.add(doc);
  doc.addEventListener("wheel", handleWheel as unknown as EventListener, {
    passive: false,
  });
}

function panBy(delta: number) {
  const renderer = viewRef.value?.renderer as unknown as
    | ScrollableRenderer
    | undefined;
  if (!renderer) return;
  if (scrollMode.value && renderer.scrolled) {
    const pos = renderer.containerPosition ?? 0;
    const max = contentScrollMax(renderer);
    const target = Math.max(0, Math.min(max, pos + delta));
    renderer.containerPosition = target;
    return;
  }
  if (Math.abs(delta) < 40) return;
  if (wheelFlowLock) return;
  wheelFlowLock = setTimeout(() => (wheelFlowLock = null), 220);
  if (delta > 0) void turnPage(true);
  else void turnPage(false);
}

const panDocs = new WeakSet<Document>();
const panState = { active: false, x: 0, y: 0, moved: 0 };

function onPanMove(e: MouseEvent) {
  if (!panState.active) return;
  if (!(e.buttons & 1)) {
    onPanEnd();
    return;
  }
  if (e.button !== 0 && e.buttons !== 1) {
    onPanEnd();
    return;
  }
  const dx = e.clientX - panState.x;
  const dy = e.clientY - panState.y;
  const delta = Math.abs(dy) > Math.abs(dx) ? dy : dx;
  panState.moved += Math.abs(delta);
  panState.x = e.clientX;
  panState.y = e.clientY;
  panBy(-delta);
}

function onPanEnd() {
  if (!panState.active) return;
  panState.active = false;
  panState.moved = 0;
  document.removeEventListener("mousemove", onPanMove);
  document.removeEventListener("mouseup", onPanEnd);
}

function onPanStart(e: MouseEvent) {
  if (e.button !== 0) return;
  const target = e.target as Element | null;
  if (
    target?.closest?.("a, button, input, textarea, select, [contenteditable]")
  )
    return;
  const doc = target?.ownerDocument ?? document;
  const sel = doc.defaultView?.getSelection?.();
  if (sel && !sel.isCollapsed) return;
  panState.active = true;
  panState.x = e.clientX;
  panState.y = e.clientY;
  panState.moved = 0;
  document.addEventListener("mousemove", onPanMove);
  document.addEventListener("mouseup", onPanEnd);
  doc.addEventListener("mouseup", onPanEnd, { once: true });
}

function bindPanToDoc(doc: Document | undefined) {
  if (!doc || panDocs.has(doc)) return;
  panDocs.add(doc);
  doc.addEventListener("mousedown", onPanStart as unknown as EventListener);
}

function installWheelTurn(view: View) {
  const renderer = view.renderer as unknown as ScrollableRenderer | undefined;
  if (!renderer) return;

  const bindAll = () => {
    renderer.getContents?.().forEach(({ doc }) => {
      bindWheelToDoc(doc);
      bindWheelToDoc(doc.defaultView?.document);
      bindPanToDoc(doc);
    });
  };
  renderer.addEventListener("load", (e: Event) => {
    const doc = (e as CustomEvent<{ doc?: Document }>).detail?.doc;
    bindWheelToDoc(doc);
    bindPanToDoc(doc);
    setTimeout(bindAll, 0);
  });
  renderer.addEventListener("wheel", handleWheel as unknown as EventListener, {
    passive: false,
  });
  bindPanToDoc(renderer.ownerDocument);
  bindAll();
}

let followLock: Promise<void> | null = null;

export function holdAutoFollow(): () => void {
  autoFollowHold += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    autoFollowHold = Math.max(0, autoFollowHold - 1);
  };
}

export async function turnPage(next: boolean, programmatic = false) {
  if (!viewRef.value) return;
  if (programmatic) programmaticTurns += 1;
  else manualTurnSeq += 1;
  try {
    if (next) await viewRef.value.next();
    else await viewRef.value.prev();
  } finally {
    if (programmatic) {
      setTimeout(() => {
        programmaticTurns = Math.max(0, programmaticTurns - 1);
      }, 500);
    }
  }
}

export function currentPageIndex(): number {
  const r = getRendererView() as unknown as {
    page?: number;
    pages?: number;
  } | null;
  return r?.page ?? 0;
}

export function totalPages(): number {
  const r = getRendererView() as unknown as { pages?: number } | null;
  return r?.pages ?? 0;
}

export function atBookEnd(): boolean {
  const r = getRendererView();
  return Boolean(r?.atEnd);
}

export async function goToBlock(loc: BlockLocation): Promise<Element | null> {
  const view = viewRef.value;
  if (!view) return null;
  const index = loc.section >= 0 ? loc.section : 0;
  const anchor = (doc: Document) => {
    const list = Array.from(doc.body.querySelectorAll(BLOCK_SELECTOR));
    if (!list.length) return doc.body;
    const nonEmpty = list.filter((b) =>
      (b.textContent ?? "").replace(/\s+/g, " ").trim(),
    );
    return nonEmpty[Math.min(loc.index, nonEmpty.length - 1)] ?? doc.body;
  };
  const current = sectionIndexOf(rendererDocuments()[0]);
  if (index === current) {
    const blocks = collectPageBlocks().filter((p) => p.section === index);
    const target = blocks[Math.min(loc.index, blocks.length - 1)]?.block;
    if (!target) return null;
    programmaticTurns += 1;
    try {
      await followSentence(target, loc.sentIndex ?? 0);
    } finally {
      setTimeout(() => {
        programmaticTurns = Math.max(0, programmaticTurns - 1);
      }, 500);
    }
    return target;
  }
  try {
    await view.renderer?.goTo?.({ index, anchor });
  } catch {
    return null;
  }
  return null;
}

export async function goToHref(href: string) {
  await viewRef.value?.goTo(href);
}

export function currentSectionIndex(): number {
  const doc = rendererDocuments()[0];
  return doc ? sectionIndexOf(doc) : -1;
}

export function sectionCount(): number {
  const book = viewRef.value?.book as unknown as
    | { sections?: unknown[] }
    | undefined;
  return book?.sections?.length ?? 0;
}

export function hasPrevSection(): boolean {
  return currentSectionIndex() > 0;
}

export function hasNextSection(): boolean {
  const idx = currentSectionIndex();
  const count = sectionCount();
  return idx >= 0 && count > 0 && idx < count - 1;
}

export async function goToSection(delta: 1 | -1) {
  const view = viewRef.value;
  if (!view) return;
  const idx = currentSectionIndex();
  const count = sectionCount();
  if (idx < 0 || count <= 0) return;
  const target = idx + delta;
  if (target < 0 || target >= count) return;
  await view.renderer?.goTo?.({ index: target });
}

export function pagePair(): { page: number; pages: number } {
  const r = getRendererView() as unknown as {
    page?: number;
    pages?: number;
  } | null;
  return { page: (r?.page ?? 0) + 1, pages: r?.pages ?? 0 };
}

export async function goToFraction(fraction: number) {
  await viewRef.value?.goToFraction(fraction);
}

const BLOCK_SELECTOR = "p, li, blockquote, dd, h1, h2, h3, h4, h5, h6, div";
const HL_ATTR = "data-hreader-hl";
const SENT_SPLIT =
  /[^。！？…!?；;\n]+[。！？…!?；;\n]+[”’」』）)》】"'\)\]]*|[^。！？…!?；;\n]+/g;
const SENT_PUNCT_ONLY =
  /^[\s。！？…!?；;，、：:—”’「」『』（）()《》【】"'\-]*$/;

function splitSentences(text: string): string[] {
  const parts = text.match(SENT_SPLIT) ?? [];
  const out: string[] = [];
  for (const part of parts) {
    const t = part.trim();
    if (!t) continue;
    if (SENT_PUNCT_ONLY.test(t) && out.length) {
      out[out.length - 1] += part;
      continue;
    }
    if (SENT_PUNCT_ONLY.test(t) && !out.length) continue;
    out.push(part);
  }
  return out;
}

export interface SentenceChunk {
  block: Element;
  sentIndex: number;
  text: string;
}

export interface PageBlock {
  block: Element;
  section: number;
  index: number;
}

export interface BlockLocation {
  section: number;
  index: number;
  text: string;
  sentIndex?: number;
}

let chunkCache: { block: Element; count: number; picked: number[] }[] = [];

function collectBlocks(): Element[] {
  return collectPageBlocks().map((p) => p.block);
}

function collectPageBlocks(): PageBlock[] {
  const contents = rendererDocuments();
  const out: PageBlock[] = [];
  for (const doc of contents) {
    const section = sectionIndexOf(doc);
    const list = Array.from(doc.body.querySelectorAll(BLOCK_SELECTOR));
    if (!list.length) list.push(doc.body);
    let index = 0;
    for (const block of list) {
      const raw = (block.textContent ?? "").replace(/\s+/g, " ").trim();
      if (raw) out.push({ block, section, index: index++ });
    }
  }
  return out;
}

function sectionIndexOf(doc: Document): number {
  const contents = (
    viewRef.value?.renderer as unknown as {
      getContents?: () => { index: number; doc: Document }[];
    }
  )?.getContents?.();
  const found = contents?.find((c) => c.doc === doc);
  return found?.index ?? -1;
}

export function currentBlockInfo(block: Element | null): PageBlock | null {
  if (!block || !block.isConnected) return null;
  return collectPageBlocks().find((p) => p.block === block) ?? null;
}

function locateSentence(block: Element, sentence: string): Range | null {
  const doc = block.ownerDocument;
  if (!block.getBoundingClientRect().width) return null;
  const needle = sentence.trim();
  if (!needle) return null;

  const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if ((n as Text).nodeValue) nodes.push(n as Text);
  }
  if (!nodes.length) return null;

  const joined = nodes.map((n) => n.nodeValue ?? "").join("");
  let found = joined.indexOf(needle);
  if (found < 0) {
    for (let len = Math.min(20, needle.length); len >= 4; len -= 2) {
      found = joined.indexOf(needle.slice(0, len));
      if (found >= 0) break;
    }
  }
  if (found < 0) return null;

  const locate = (pos: number) => {
    let acc = 0;
    for (const node of nodes) {
      const len = (node.nodeValue ?? "").length;
      if (pos <= acc + len) return { node, offset: pos - acc };
      acc += len;
    }
    const last = nodes[nodes.length - 1];
    return { node: last, offset: (last.nodeValue ?? "").length };
  };

  const from = locate(found);
  const to = locate(
    found +
      (joined.startsWith(needle, found)
        ? needle.length
        : Math.min(20, needle.length)),
  );
  const range = doc.createRange();
  try {
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    return range.getClientRects().length ? range : null;
  } catch {
    return null;
  }
}

export function docOrderBlocks(): Element[] {
  return collectBlocks();
}

export function adjacentBlock(
  from: Element | null,
  delta: 1 | -1,
): Element | null {
  const blocks = collectBlocks();
  if (!blocks.length) return null;
  const current = from && from.isConnected ? from : null;
  const index = current ? blocks.indexOf(current) : -1;
  if (index >= 0) {
    const next = index + delta;
    if (next >= 0 && next < blocks.length) return blocks[next];
    return null;
  }
  if (!current) {
    const r0 = getRendererView() as unknown as {
      size?: number;
      scrolled?: boolean;
      start?: number;
    } | null;
    if (r0?.scrolled) {
      const pos = r0.start ?? 0;
      if (delta > 0) {
        return (
          blocks.find((b) => b.getBoundingClientRect().top + pos > 1) ??
          blocks[0]
        );
      }
      const above = blocks.filter(
        (b) => b.getBoundingClientRect().top + pos <= 1,
      );
      return above[above.length - 1] ?? blocks[0];
    }
    const size = r0?.size ?? 0;
    const width =
      size > 0
        ? size
        : window.innerWidth || document.documentElement.clientWidth;
    const visible = blocks.filter((b) => {
      const rr = b.getBoundingClientRect();
      return rr.width > 0 && rr.right > 0 && rr.left < width;
    });
    if (visible.length)
      return delta > 0 ? visible[0] : visible[visible.length - 1];
    const onScreen = blocks
      .filter((b) => {
        const rr = b.getBoundingClientRect();
        return rr.width > 0 && rr.bottom > 0 && rr.right > 0;
      })
      .sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return ra.left - rb.left || ra.top - rb.top;
      });
    if (onScreen.length) {
      return delta > 0 ? onScreen[0] : onScreen[onScreen.length - 1];
    }
    return delta > 0 ? blocks[0] : blocks[blocks.length - 1];
  }
  const r = current.getBoundingClientRect();
  if (delta > 0) {
    return (
      blocks.find((b) => b.getBoundingClientRect().top > r.bottom + 1) ?? null
    );
  }
  const before = blocks.filter(
    (b) => b.getBoundingClientRect().bottom < r.top - 1,
  );
  return before[before.length - 1] ?? null;
}

interface PageFrame {
  scrolled: boolean;
  vertical: boolean;
  lo: number;
  hi: number;
  axis: (rr: { left: number; right: number; top: number; bottom: number }) => {
    a: number;
    b: number;
  };
  inPage: (rr: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
  }) => boolean;
}

function pageFrame(): PageFrame {
  const r = getRendererView();
  const scrolled = r?.scrolled ?? false;
  const size = r?.size ?? 0;
  const start = r?.start ?? 0;
  const end = r?.end ?? start + size;
  const pages = r?.pages ?? 0;
  const counted = Math.round(size * Math.max(1, pages));
  let vertical = false;
  let rtl = false;
  try {
    const dir = rendererDirection();
    vertical = dir.vertical;
    rtl = dir.rtl;
  } catch {
    /* ignore */
  }
  type RR = { left: number; right: number; top: number; bottom: number };
  const map: (rr: RR) => { a: number; b: number } = scrolled
    ? vertical
      ? (rr) => ({ a: counted - rr.right, b: counted - rr.left })
      : (rr) => ({ a: rr.top, b: rr.bottom })
    : vertical
      ? (rr) => ({ a: rr.top, b: rr.bottom })
      : rtl
        ? (rr) => ({ a: counted - rr.right, b: counted - rr.left })
        : (rr) => ({ a: rr.left, b: rr.right });
  const lo = scrolled ? start : start - size;
  const hi = scrolled ? end : start;
  const inPage = (rr: RR & { width: number }) => {
    if (rr.width <= 0) return false;
    const { a, b } = map(rr);
    return b > lo && a < hi;
  };
  return { scrolled, vertical, lo, hi, axis: map, inPage };
}

function viewportFrame(): PageFrame {
  const f: PageFrame = {
    scrolled: true,
    vertical: true,
    lo: 0,
    hi: window.innerHeight || document.documentElement.clientHeight,
    axis: (rr) => ({ a: rr.top, b: rr.bottom }),
    inPage: () => false,
  };
  f.inPage = (rr) => rr.width > 0 && rr.bottom > f.lo && rr.top < f.hi;
  return f;
}

export function pageSentenceChunks(): SentenceChunk[] {
  const blocks = collectBlocks();
  const r = getRendererView();
  const chunks: SentenceChunk[] = [];
  chunkCache = [];
  let frame = pageFrame();
  const scrolled = r?.scrolled ?? false;
  if (blocks.length) {
    const first = blocks[0].getBoundingClientRect();
    const last = blocks[blocks.length - 1].getBoundingClientRect();
    console.debug("[tts] page", {
      scrolled,
      lo: Math.round(frame.lo),
      hi: Math.round(frame.hi),
      vertical: frame.vertical,
      blocks: blocks.length,
      firstLeft: Math.round(first.left),
      firstTop: Math.round(first.top),
      firstBottom: Math.round(first.bottom),
      lastLeft: Math.round(last.left),
      lastTop: Math.round(last.top),
      lastBottom: Math.round(last.bottom),
    });
    const inF = blocks.filter((b) => {
      const rr = b.getBoundingClientRect();
      return rr.width > 0 && rr.height > 0 && frame.inPage(rr);
    }).length;
    if (!inF) frame = viewportFrame();
    console.debug("[tts] frame", {
      inFrame: inF,
      fallback: !inF,
      lo: Math.round(frame.lo),
      hi: Math.round(frame.hi),
    });
  }
  for (const block of blocks) {
    const text = (block.textContent ?? "").replace(/\s+/g, " ").trim();
    const sentences = splitSentences(text);
    const rect = block.getBoundingClientRect();
    const picked: number[] = [];
    sentences.forEach((sentence, i) => {
      const range = locateSentence(block, sentence);
      const rects = range
        ? Array.from(range.getClientRects()).filter((rr) => rr.width > 0)
        : [];
      let visible: boolean;
      if (rects.length) visible = rects.some(frame.inPage);
      else visible = frame.inPage(rect);
      if (visible) {
        chunks.push({ block, sentIndex: i, text: sentence });
        picked.push(i);
      }
    });
    chunkCache.push({ block, count: sentences.length, picked });
  }
  return chunks;
}

export function pageStartChunk(): SentenceChunk | null {
  const blocks = collectBlocks();
  if (!blocks.length) return null;
  const r = getRendererView();
  let frame = pageFrame();
  const scrolled = r?.scrolled ?? false;
  const inF = blocks.filter((b) => {
    const rr = b.getBoundingClientRect();
    return rr.width > 0 && rr.height > 0 && frame.inPage(rr);
  }).length;
  if (!inF) frame = viewportFrame();
  const useAxis = frame.axis;
  let candidate: { block: Element; score: number } | null = null;
  for (const block of blocks) {
    const rr = block.getBoundingClientRect();
    if (rr.width <= 0 || rr.height <= 0) continue;
    if (!frame.inPage(rr)) continue;
    const score = useAxis(rr).a;
    if (!candidate || score < candidate.score) candidate = { block, score };
  }
  console.debug("[tts] start", {
    scrolled,
    found: Boolean(candidate),
    inFrame: inF,
    score: candidate ? Math.round(candidate.score) : null,
  });
  if (!candidate) return null;
  const text = (candidate.block.textContent ?? "").replace(/\s+/g, " ").trim();
  const sentences = splitSentences(text);
  if (!sentences.length)
    return { block: candidate.block, sentIndex: 0, text: "" };
  for (let i = 0; i < sentences.length; i += 1) {
    const range = locateSentence(candidate.block, sentences[i]);
    const rects = range
      ? Array.from(range.getClientRects()).filter((rr) => rr.width > 0)
      : [];
    if (rects.length) {
      if (rects.some(frame.inPage))
        return { block: candidate.block, sentIndex: i, text: sentences[i] };
    } else {
      return { block: candidate.block, sentIndex: i, text: sentences[i] };
    }
  }
  return { block: candidate.block, sentIndex: 0, text: sentences[0] };
}

export function collectPageText(): string[] {
  return pageSentenceChunks().map((c) => c.text);
}

export function sentenceCountOf(block: Element): number {
  const text = (block.textContent ?? "").replace(/\s+/g, " ").trim();
  return splitSentences(text).length;
}

export function chunksFrom(
  block: Element,
  sentIndex: number,
  limit = 24,
): SentenceChunk[] {
  const blocks = collectBlocks();
  const start = blocks.indexOf(block);
  if (start < 0) return [];
  const out: SentenceChunk[] = [];
  for (let b = start; b < blocks.length && out.length < limit; b += 1) {
    const item = blocks[b];
    const text = (item.textContent ?? "").replace(/\s+/g, " ").trim();
    const sentences = splitSentences(text);
    const from = b === start ? sentIndex : 0;
    for (let i = from; i < sentences.length && out.length < limit; i += 1) {
      out.push({ block: item, sentIndex: i, text: sentences[i] });
    }
  }
  return out;
}

function sentenceOf(block: Element, sentIndex: number): string | null {
  const text = (block.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const sentences = splitSentences(text);
  return sentences[sentIndex] ?? null;
}

export function clearHighlight() {
  for (const doc of rendererDocuments()) {
    doc.querySelectorAll(`[${HL_ATTR}]`).forEach((el) => {
      const parent = el.parentNode;
      if (!parent) return;
      while (el.firstChild) parent.insertBefore(el.firstChild, el);
      parent.removeChild(el);
      parent.normalize();
    });
  }
}

export async function revealBlock(loc: BlockLocation): Promise<Element | null> {
  if (!viewRef.value) return null;
  const index = loc.section >= 0 ? loc.section : 0;
  const current = sectionIndexOf(rendererDocuments()[0]);
  manualTurnSeq += 1;
  programmaticTurns += 1;
  setTimeout(() => {
    programmaticTurns = Math.max(0, programmaticTurns - 1);
  }, 500);
  if (current !== index) {
    try {
      const target = await viewRef.value.renderer?.goTo?.({
        index,
        anchor: (doc: Document) => blockAt(doc, loc.index),
      });
      return target ?? null;
    } catch {
      return null;
    }
  }
  const blocks = collectPageBlocks().filter((p) => p.section === index);
  const target = blocks[Math.min(loc.index, blocks.length - 1)]?.block;
  if (!target) return null;
  await followSentence(target, loc.sentIndex ?? 0);
  return target;
}

function blockAt(doc: Document, index: number): Element {
  const list = Array.from(doc.body.querySelectorAll(BLOCK_SELECTOR));
  const nonEmpty = list.filter((b) =>
    (b.textContent ?? "").replace(/\s+/g, " ").trim(),
  );
  return nonEmpty[Math.min(index, nonEmpty.length - 1)] ?? doc.body;
}

export function highlightSentence(block: Element | null, sentIndex: number) {
  clearHighlight();
  if (!block || !block.isConnected) return;
  const sentence = sentenceOf(block, sentIndex);
  if (!sentence) return;
  const range = locateSentence(block, sentence);
  if (!range) return;
  try {
    const span = block.ownerDocument.createElement("span");
    span.className = "hr-hl-now";
    span.setAttribute(HL_ATTR, "now");
    range.surroundContents(span);
  } catch {
    /* 跨节点时忽略 */
  }
}

function sentenceRect(block: Element, sentIndex: number): DOMRect | null {
  const sentence = sentenceOf(block, sentIndex);
  if (!sentence) return null;
  const range = locateSentence(block, sentence);
  if (!range) return null;
  const size =
    (getRendererView() as unknown as { viewSize?: number })?.viewSize ||
    getRendererView()?.size ||
    0;
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0);
  if (!rects.length) return null;
  if (rects.length === 1 || !size) return rects[0];
  const visible = rects.find((r) => r.left >= -1 && r.right <= size + 1);
  return visible ?? rects[0];
}

export function cancelFollow() {
  manualTurnSeq += 1;
  followLock = null;
}

function anchorForSentence(block: Element, sentIndex: number): Element | Range {
  if (sentIndex > 0) {
    const sentence = sentenceOf(block, sentIndex);
    const range = sentence ? locateSentence(block, sentence) : null;
    if (range) {
      const col = columnBounds();
      const rects = Array.from(range.getClientRects()).filter(
        (r) => r.width > 0,
      );
      const split =
        rects.length > 1 ||
        (col &&
          rects.some(
            (r) => r.right > col.right + 1 || r.bottom > col.bottom + 1,
          ));
      if (split) {
        const tail = range.cloneRange();
        tail.collapse(false);
        if (tail.getClientRects().length) return tail;
        return range;
      }
    }
  }
  return block;
}

interface ColumnBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function columnBounds(): ColumnBounds | null {
  const r = getRendererView() as unknown as {
    scrolled?: boolean;
    size?: number;
    vertical?: boolean;
    margin?: number;
  } | null;
  if (!r?.scrolled || !r.size) return null;
  const view = rendererDocuments()[0]?.defaultView;
  if (!view) return null;
  const size = r.size;
  const margin = r.margin ?? 0;
  const winW = view.innerWidth;
  const winH = view.innerHeight;
  const vertical =
    Boolean(r.vertical) ||
    view
      .getComputedStyle(view.document.body)
      .writingMode.startsWith("vertical");
  return vertical
    ? { left: winW - size + margin, right: winW - margin, top: 0, bottom: winH }
    : { left: 0, right: size - margin, top: 0, bottom: winH };
}

export async function followSentence(block: Element, sentIndex: number) {
  if (!block.isConnected) return;
  if (followLock) await followLock;
  const seqAtStart = manualTurnSeq;
  const task = (async () => {
    const r = getRendererView() as unknown as {
      scrolled?: boolean;
      size?: number;
      viewSize?: number;
      start?: number;
      containerPosition?: number;
      scrollToAnchor?: (
        anchor: Element | Range,
        select?: boolean,
      ) => Promise<void>;
      pages?: number;
      page?: number;
    } | null;
    if (!r) return;
    if (r.scrolled) {
      const rect =
        sentenceRect(block, sentIndex) ?? block.getBoundingClientRect();
      if (!rect.width) return;
      const current = r.containerPosition ?? 0;
      programmaticTurns += 1;
      scrollRendererTo(Math.max(0, current + rect.top - 48));
      setTimeout(() => {
        programmaticTurns = Math.max(0, programmaticTurns - 1);
      }, 500);
      return;
    }
    if (typeof r.scrollToAnchor !== "function") return;
    if (manualTurnSeq !== seqAtStart) return;
    try {
      programmaticTurns += 1;
      await r.scrollToAnchor(anchorForSentence(block, sentIndex), false);
    } catch {
      /* 忽略 */
    } finally {
      setTimeout(() => {
        programmaticTurns = Math.max(0, programmaticTurns - 1);
      }, 500);
    }
  })();
  followLock = task.finally(() => {
    followLock = null;
  });
  await followLock;
}

export async function copyCfiOfSelection(): Promise<string | null> {
  const contents = (
    viewRef.value?.renderer as unknown as {
      getContents?: () => { doc: Document }[];
    }
  )?.getContents?.();
  if (!contents?.length) return null;
  for (const { doc } of contents) {
    const cfi = readCfiFromDocument(doc);
    if (cfi) {
      try {
        await navigator.clipboard.writeText(cfi);
      } catch {
        /* 剪贴板不可用时忽略 */
      }
      return cfi;
    }
  }
  return null;
}
