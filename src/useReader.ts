import { ref, shallowRef } from "vue";
import type { FoliateBook, RelocateDetail, View } from "foliate-js/view.js";
import {
  chooseEpubFile,
  clipRendererScrollbars,
  destroyView,
  formatLanguageMap,
  getRendererView,
  openEpubInTauri,
  readerCssFor,
  readCfiFromDocument,
  rendererDocuments,
  scrollRendererTo,
  setRendererCss,
  setRendererViewProvider,
  type TocItem,
} from "./reader";

export const bookInfo = ref({ title: "", author: "", coverUrl: "" });
export const toc = ref<TocItem[]>([]);
export const loading = ref(false);
export const error = ref("");
export const progress = ref(0);
export const locationLabel = ref("");
export const chapterLabel = ref("");
export const pageLabel = ref("");
export const percentLabel = ref("");
export const locationCurrent = ref(0);
export const locationTotal = ref(0);
export const sectionIndex = ref(0);
export const viewRef = shallowRef<View | null>(null);
export const lastPath = ref(localStorage.getItem("hreader:last-path") ?? "");
export const scrollMode = ref(localStorage.getItem("hreader:scroll-mode") === "scrolled");

setRendererViewProvider(() => viewRef.value as unknown as HTMLElement | null);

const rememberPath = (path: string) => {
  lastPath.value = path;
  localStorage.setItem("hreader:last-path", path);
};

const revokeCover = () => {
  if (bookInfo.value.coverUrl) URL.revokeObjectURL(bookInfo.value.coverUrl);
  bookInfo.value = { title: "", author: "", coverUrl: "" };
};

let autoTurnUntil = 0;
let manualTurnSeq = 0;
let pageEventsSuppressed = false;
let lastRelocatedPage = 0;
let pageWatchTimer: ReturnType<typeof setInterval> | null = null;
const pageChangeListeners = new Set<(page: number, programmatic: boolean) => void>();

export function onPageChange(fn: (page: number, programmatic: boolean) => void): () => void {
  pageChangeListeners.add(fn);
  return () => pageChangeListeners.delete(fn);
}

function markAutoTurn(durationMs = 800) {
  autoTurnUntil = Date.now() + durationMs;
}

function emitPageChange(page: number) {
  if (page === lastRelocatedPage) return;
  lastRelocatedPage = page;
  if (pageEventsSuppressed) return;
  const programmatic = Date.now() < autoTurnUntil;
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

export function setPageEventsSuppressed(v: boolean) {
  pageEventsSuppressed = v;
  if (v) lastRelocatedPage = currentPageIndex();
}

function stopWatchPageChanges() {
  if (pageWatchTimer) {
    clearInterval(pageWatchTimer);
    pageWatchTimer = null;
  }
}

function onRelocate(e: Event) {
  const detail = (e as CustomEvent<RelocateDetail>).detail;
  if (detail?.fraction != null) progress.value = detail.fraction;
  if (detail?.location) {
    locationCurrent.value = detail.location.current;
    locationTotal.value = detail.location.total;
  }
  if (detail?.section) sectionIndex.value = detail.section.current;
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
}

export async function closeBook() {
  stopWatchPageChanges();
  destroyView(viewRef.value);
  viewRef.value = null;
  autoTurnUntil = 0;
  lastRelocatedPage = 0;
  revokeCover();
  toc.value = [];
  progress.value = 0;
  locationLabel.value = "";
  chapterLabel.value = "";
  pageLabel.value = "";
  percentLabel.value = "";
  locationCurrent.value = 0;
  locationTotal.value = 0;
  sectionIndex.value = 0;
  error.value = "";
}

function applyFlow() {
  const renderer = viewRef.value?.renderer;
  if (!renderer) return;
  const el = renderer as unknown as HTMLElement;
  el.setAttribute("flow", scrollMode.value ? "scrolled" : "paginated");
  setRendererCss(readerCssFor(scrollMode.value));
  clipRendererScrollbars(el);
}

export function setScrollMode(scrolled: boolean) {
  if (scrollMode.value === scrolled) return;
  scrollMode.value = scrolled;
  localStorage.setItem("hreader:scroll-mode", scrolled ? "scrolled" : "paginated");
  applyFlow();
}

export function toggleScrollMode() {
  setScrollMode(!scrollMode.value);
}

async function openBook(path: string, host: HTMLElement) {
  loading.value = true;
  await closeBook();
  try {
    const file = await openEpubInTauri(path);
    const cssAtOpen = readerCssFor(scrollMode.value);

    const view = document.createElement("foliate-view") as unknown as View;
    view.style.display = "block";
    view.style.width = "100%";
    view.style.height = "100%";
    host.appendChild(view);
    viewRef.value = view;

    view.addEventListener("relocate", onRelocate);
    await view.open(file);

    const initialRenderer = view.renderer as unknown as HTMLElement & {
      setStyles?: (styles: string) => void;
    };
    initialRenderer.setAttribute("flow", scrollMode.value ? "scrolled" : "paginated");
    initialRenderer.setStyles?.(cssAtOpen);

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

    await view.init({ lastLocation: null });
    watchPageChanges();
    rememberPath(path);
  } catch (e) {
    error.value = String(e);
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

function contentScrollMax(renderer: ScrollableRenderer): number {
  const doc = renderer.getContents?.().find((c) => c.doc)?.doc;
  const body = doc?.body;
  return Math.max(
    0,
    (body?.scrollWidth ?? 0) - (renderer.viewSize ?? 0),
    (body?.scrollHeight ?? 0) - (renderer.viewSize ?? 0),
  );
}

const WHEEL_TURN_THRESHOLD = 40;
const WHEEL_TURN_COOLDOWN = 420;
let wheelAccum = 0;
let wheelLastDir = 0;
let wheelCooldownUntil = 0;

function normalizeWheelDelta(e: WheelEvent): number {
  const unit =
    e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? (viewRef.value?.clientHeight ?? 600) : 1;
  const vertical = e.deltaY * unit;
  const horizontal = e.deltaX * unit;
  if (Math.abs(vertical) > Math.abs(horizontal)) return vertical;
  if (Math.abs(horizontal) > Math.abs(vertical) * 2) return horizontal;
  return 0;
}

function handleWheel(e: WheelEvent) {
  if (e.ctrlKey) return;
  const renderer = viewRef.value?.renderer as unknown as ScrollableRenderer | undefined;
  if (!renderer) return;
  const delta = normalizeWheelDelta(e);
  if (!delta) return;
  if (scrollMode.value && renderer.scrolled) {
    e.preventDefault();
    const step = Math.min(360, Math.max(48, Math.abs(delta)));
    const pos = renderer.containerPosition ?? 0;
    const max = contentScrollMax(renderer);
    const target = pos + (delta > 0 ? step : -step);
    if (target <= 0 || target >= max) {
      if (Date.now() < wheelCooldownUntil) return;
      wheelCooldownUntil = Date.now() + WHEEL_TURN_COOLDOWN;
      if (delta > 0) turnPage(true);
      else turnPage(false);
      return;
    }
    renderer.containerPosition = target;
    return;
  }
  e.preventDefault();
  if (Date.now() < wheelCooldownUntil) return;
  const dir = delta > 0 ? 1 : -1;
  if (dir !== wheelLastDir) {
    wheelLastDir = dir;
    wheelAccum = 0;
  }
  wheelAccum += Math.abs(delta);
  if (wheelAccum < WHEEL_TURN_THRESHOLD) return;
  wheelAccum = 0;
  wheelCooldownUntil = Date.now() + WHEEL_TURN_COOLDOWN;
  if (dir > 0) turnPage(true);
  else turnPage(false);
}

function bindWheelToDoc(doc: Document | undefined) {
  if (!doc || wheelDocs.has(doc)) return;
  wheelDocs.add(doc);
  doc.addEventListener("wheel", handleWheel as unknown as EventListener, { passive: false });
}

function panBy(delta: number) {
  const renderer = viewRef.value?.renderer as unknown as ScrollableRenderer | undefined;
  if (!renderer) return;
  if (scrollMode.value && renderer.scrolled) {
    const pos = renderer.containerPosition ?? 0;
    const max = contentScrollMax(renderer);
    const target = Math.max(0, Math.min(max, pos + delta));
    renderer.containerPosition = target;
    return;
  }
  if (Math.abs(delta) < 40) return;
  if (Date.now() < wheelCooldownUntil) return;
  wheelCooldownUntil = Date.now() + WHEEL_TURN_COOLDOWN;
  if (delta > 0) void turnPage(true);
  else void turnPage(false);
}

const panDocs = new WeakSet<Document>();
const panState = { active: false, x: 0, y: 0, moved: 0 };

function onPanMove(e: MouseEvent) {
  if (!panState.active) return;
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
  const doc = (e.target as Element | null)?.ownerDocument ?? document;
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

export async function turnPage(next: boolean, programmatic = false) {
  if (!viewRef.value) return;
  if (programmatic) {
    markAutoTurn();
  } else {
    autoTurnUntil = 0;
    manualTurnSeq += 1;
  }
  const r0 = getRendererView() as unknown as { page?: number; pages?: number; start?: number; size?: number } | null;
  const before = `${r0?.page}/${r0?.pages} x${Math.round(r0?.start ?? 0)} s${Math.round(r0?.size ?? 0)}`;
  try {
    if (next) await viewRef.value.next();
    else await viewRef.value.prev();
  } finally {
    /* 自动翻页窗口由 markAutoTurn 的定时过期控制 */
  }
  const r1 = getRendererView() as unknown as { page?: number; pages?: number; start?: number; size?: number } | null;
  const after = `${r1?.page}/${r1?.pages} x${Math.round(r1?.start ?? 0)} s${Math.round(r1?.size ?? 0)}`;
  if (typeof document !== "undefined") {
    document.title = `DBG turn next=${next} ${before} -> ${after}`;
  }
}

export function currentPageIndex(): number {
  const r = getRendererView() as unknown as { page?: number; pages?: number } | null;
  return r?.page ?? 0;
}

export function locationSignature(): string {
  const r = getRendererView() as unknown as
    | { page?: number; pages?: number; start?: number; scrolled?: boolean }
    | null;
  const idx = sectionIndex.value;
  const start = Math.round(r?.start ?? 0);
  const pos = Math.round(progress.value * 1_000_000);
  return r?.scrolled ? `${idx}:s${pos}` : `${idx}:p${r?.page ?? 0}:x${start}`;
}

export function totalPages(): number {
  const r = getRendererView() as unknown as { pages?: number } | null;
  return r?.pages ?? 0;
}

export function atBookEnd(): boolean {
  const r = getRendererView();
  return Boolean(r?.atEnd);
}

export async function goToHref(href: string) {
  await viewRef.value?.goTo(href);
}

export async function goToFraction(fraction: number) {
  await viewRef.value?.goToFraction(fraction);
}

export async function nextChapter() {
  await goToAdjacentSection(1);
}

export async function prevChapter() {
  await goToAdjacentSection(-1);
}

async function goToAdjacentSection(delta: 1 | -1) {
  const view = viewRef.value;
  if (!view) return;
  const fractions = view.getSectionFractions();
  if (fractions.length < 2) return;
  const lastIndex = fractions.length - 2;
  const index =
    sectionIndex.value >= 0 && sectionIndex.value <= lastIndex
      ? sectionIndex.value
      : findSectionIndex(fractions, progress.value, lastIndex);
  const target = index + delta;
  if (target < 0 || target > lastIndex) return;
  await view.goToFraction(fractions[target]);
}

function findSectionIndex(fractions: number[], fraction: number, lastIndex: number): number {
  let index = 0;
  for (let i = 0; i <= lastIndex; i += 1) {
    if (fractions[i] <= fraction) index = i;
    else break;
  }
  return index;
}

const BLOCK_SELECTOR = "p, li, blockquote, dd, h1, h2, h3, h4, h5, h6, div";
const HL_ATTR = "data-hreader-hl";
const SENT_SPLIT = /[^。！？…!?；;\n]+[。！？…!?；;\n]+[”’」』）)》】"'\)\]]*|[^。！？…!?；;\n]+/g;
const SENT_PUNCT_ONLY = /^[\s。！？…!?；;，、：:—”’「」『』（）()《》【】"'\-]*$/;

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

let chunkCache: { block: Element; count: number; picked: number[] }[] = [];

function collectBlocks(): Element[] {
  const docs = rendererDocuments();
  const out: Element[] = [];
  for (const doc of docs) {
    const list = Array.from(doc.body.querySelectorAll(BLOCK_SELECTOR));
    if (!list.length) list.push(doc.body);
    const set = new Set(list);
    for (const block of list) {
      const raw = (block.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!raw) continue;
      const nested = Array.from(block.querySelectorAll(BLOCK_SELECTOR)).some((c) => set.has(c));
      if (nested) continue;
      out.push(block);
    }
  }
  return out;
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
  const to = locate(found + (joined.startsWith(needle, found) ? needle.length : Math.min(20, needle.length)));
  const range = doc.createRange();
  try {
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    return range.getClientRects().length ? range : null;
  } catch {
    return null;
  }
}

export function adjacentBlock(from: Element | null, delta: 1 | -1): Element | null {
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
    const r0 = getRendererView() as unknown as { size?: number; scrolled?: boolean; start?: number } | null;
    if (r0?.scrolled) {
      const pos = r0.start ?? 0;
      if (delta > 0) {
        return blocks.find((b) => b.getBoundingClientRect().top + pos > 1) ?? blocks[0];
      }
      const above = blocks.filter((b) => b.getBoundingClientRect().top + pos <= 1);
      return above[above.length - 1] ?? blocks[0];
    }
    const size = r0?.size ?? 0;
    if (size > 0) {
      const axisStart = r0?.start ?? 0;
      const axisEnd = axisStart + size;
      const visible = blocks.filter((b) => {
        const rr = b.getBoundingClientRect();
        return rr.width > 0 && rr.right > axisStart && rr.left < axisEnd;
      });
      if (visible.length) return delta > 0 ? visible[0] : visible[visible.length - 1];
    }
    return blocks[0];
  }
  const r = current.getBoundingClientRect();
  if (delta > 0) {
    return blocks.find((b) => b.getBoundingClientRect().top > r.bottom + 1) ?? null;
  }
  const before = blocks.filter((b) => b.getBoundingClientRect().bottom < r.top - 1);
  return before[before.length - 1] ?? null;
}

export function pageSentenceChunks(): SentenceChunk[] {
  const blocks = collectBlocks();
  const r = getRendererView();
  const chunks: SentenceChunk[] = [];
  chunkCache = [];
  const scrolled = r?.scrolled ?? false;
  const size = r?.size || 0;
  const start = (r as unknown as { start?: number })?.start ?? 0;
  const axisStart = scrolled ? 0 : start;
  const axisEnd = scrolled ? size || Number.POSITIVE_INFINITY : start + size;
  for (const block of blocks) {
    const text = (block.textContent ?? "").replace(/\s+/g, " ").trim();
    const sentences = splitSentences(text);
    const rect = block.getBoundingClientRect();
    const picked: number[] = [];
    sentences.forEach((sentence, i) => {
      const range = locateSentence(block, sentence);
      const rects = range ? Array.from(range.getClientRects()) : [];
      const visible = scrolled
        ? rects.some((rr) => rr.height > 0 && rr.bottom > axisStart && rr.top < axisEnd)
        : rects.some((rr) => rr.width > 0 && rr.left < axisEnd && rr.right > axisStart);
      const fallback = scrolled
        ? rect.bottom > axisStart && rect.top < axisEnd
        : rect.left < axisEnd && rect.right > axisStart;
      if (visible || (!rects.length && fallback)) {
        chunks.push({ block, sentIndex: i, text: sentence });
        picked.push(i);
      }
    });
    chunkCache.push({ block, count: sentences.length, picked });
  }
  if (typeof document !== "undefined" && !scrolled) {
    const tail = chunks.slice(-2).map((c) => `${c.text.slice(0, 12)}@${Math.round(sentenceRect(c.block, c.sentIndex)?.left ?? -1)}`);
    document.title = `DBG page p=${(r as unknown as { page?: number })?.page} x=${Math.round(start)} s=${Math.round(size)} n=${chunks.length} tail=${tail.join("|")}`;
  }
  return chunks;
}

export function collectPageText(): string[] {
  return pageSentenceChunks().map((c) => c.text);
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

function sentenceRects(block: Element, sentIndex: number): DOMRect[] {
  const sentence = sentenceOf(block, sentIndex);
  if (!sentence) return [];
  const range = locateSentence(block, sentence);
  if (!range) return [];
  return Array.from(range.getClientRects()).filter((r) => r.width > 0);
}

function sentenceRect(block: Element, sentIndex: number): DOMRect | null {
  const rects = sentenceRects(block, sentIndex);
  if (!rects.length) return null;
  const size = getRendererView()?.size || 0;
  if (rects.length === 1 || !size) return rects[0];
  const visible = rects.find((r) => r.left >= -1 && r.right <= size + 1);
  return visible ?? rects[0];
}

export function cancelFollow() {
  manualTurnSeq += 1;
  followLock = null;
}

export function getManualTurnSeq(): number {
  return manualTurnSeq;
}

export function isScrolledMode(): boolean {
  const r = getRendererView() as unknown as { scrolled?: boolean } | null;
  if (r && typeof r.scrolled === "boolean") return r.scrolled;
  return scrollMode.value;
}

function sentenceVisibleOnPage(
  rects: DOMRect[],
  r: { size?: number; start?: number; scrolled?: boolean },
): boolean {
  if (r.scrolled) return true;
  const size = r.size || 0;
  if (!size) return true;
  const start = r.start ?? 0;
  return rects.some((rr) => rr.left < start + size && rr.right > start);
}

export async function followSentence(block: Element, sentIndex: number) {
  if (!block.isConnected) return;
  const seqAtStart = manualTurnSeq;
  if (followLock) await followLock;
  const task = (async () => {
    if (manualTurnSeq !== seqAtStart) return;
    const r = getRendererView() as unknown as {
      scrolled?: boolean;
      size?: number;
      start?: number;
      containerPosition?: number;
      page?: number;
      scrollToAnchor?: (anchor: Element | Range, select?: boolean) => Promise<void>;
    } | null;
    if (!r) return;
    if (r.scrolled) {
      if (manualTurnSeq !== seqAtStart) return;
      const rect = sentenceRect(block, sentIndex) ?? block.getBoundingClientRect();
      if (!rect.width) return;
      const current = r.containerPosition ?? 0;
      scrollRendererTo(Math.max(0, current + rect.top - 48));
      return;
    }
    if (!(r.size || 0)) return;
    const rects = sentenceRects(block, sentIndex);
    if (!rects.length) return;
    const vis = sentenceVisibleOnPage(rects, r);
    const lefts = rects.map((rr) => Math.round(rr.left)).join(",");
    if (typeof document !== "undefined") {
      document.title = `DBG follow i=${sentIndex} x=${Math.round(r.start ?? 0)} s=${Math.round(r.size ?? 0)} p=${r.page} lefts=${lefts} vis=${vis}`;
    }
    if (vis) return;
    const range = locateSentence(block, sentenceOf(block, sentIndex) ?? "");
    if (!range || typeof r.scrollToAnchor !== "function") return;
    if (manualTurnSeq !== seqAtStart) return;
    markAutoTurn(600);
    try {
      await r.scrollToAnchor(range, false);
    } catch {
      /* 忽略 */
    }
  })();
  followLock = task.finally(() => {
    followLock = null;
  });
  await followLock;
}

export async function scrollToBlock(block: Element | null) {
  if (!block || !block.isConnected) return;
  const r = getRendererView() as unknown as {
    scrolled?: boolean;
    size?: number;
    containerPosition?: number;
    scrollToAnchor?: (anchor: Element | Range, select?: boolean) => Promise<void>;
  } | null;
  if (!r) return;
  markAutoTurn(600);
  if (r.scrolled) {
    const rect = block.getBoundingClientRect();
    const current = r.containerPosition ?? 0;
    scrollRendererTo(Math.max(0, current + rect.top - 48));
    return;
  }
  if (typeof r.scrollToAnchor !== "function") return;
  try {
    await r.scrollToAnchor(block, false);
  } catch {
    /* 忽略 */
  }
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