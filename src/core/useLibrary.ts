import { ref } from "vue";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { readBookMeta } from "./reader";

export interface BookItem {
  id: string;
  name: string;
  path: string;
  format: string;
  addedAt: number;
  cover?: string;
  progress?: number;
  title?: string;
  author?: string;
  metaChecked?: boolean;
}

const BOOK_KEY = "hreader:books";

const SUPPORTED_EXT = ["epub", "mobi", "azw", "azw3", "fb2", "fbz", "cbz"];

export function extensionOf(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? "";
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toLowerCase() : "";
}

export function isBookPath(path: string): boolean {
  return SUPPORTED_EXT.includes(extensionOf(path));
}

export function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function loadBooks(): BookItem[] {
  try {
    const raw = localStorage.getItem(BOOK_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as BookItem[];
    if (!Array.isArray(list)) return [];
    return list.filter(
      (b) =>
        b && typeof b.path === "string" && typeof b.id === "string" && b.path !== "",
    );
  } catch {
    return [];
  }
}

const META_VERSION_KEY = "hreader:meta-version";
const META_VERSION = 2;

function migrateMetaVersion(list: BookItem[]): BookItem[] {
  const stored = Number(localStorage.getItem(META_VERSION_KEY) ?? "0");
  if (stored >= META_VERSION) return list;
  for (const b of list) delete b.metaChecked;
  localStorage.setItem(META_VERSION_KEY, String(META_VERSION));
  persistBooks(list);
  return list;
}

export function persistBooks(list: BookItem[]) {
  localStorage.setItem(BOOK_KEY, JSON.stringify(list));
  return list;
}

export function createBook(path: string): BookItem {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: fileNameOf(path),
    path,
    format: extensionOf(path),
    addedAt: Date.now(),
  };
}

export const books = ref<BookItem[]>(migrateMetaVersion(loadBooks()));

export function addBooks(paths: string[]): BookItem[] {
  const existingPaths = new Set(books.value.map((b) => b.path));
  const added: BookItem[] = [];
  for (const path of paths) {
    if (!path || !isBookPath(path)) continue;
    if (existingPaths.has(path)) continue;
    existingPaths.add(path);
    added.push(createBook(path));
  }
  if (added.length) books.value = persistBooks([...added, ...books.value]);
  return added;
}

export function reloadBooks() {
  const fresh = loadBooks();
  const prev = books.value;
  const same =
    fresh.length === prev.length &&
    fresh.every((b, i) => prev[i]?.id === b.id && JSON.stringify(prev[i]) === JSON.stringify(b));
  if (!same) books.value = fresh;
}

export function removeBook(id: string) {
  books.value = persistBooks(books.value.filter((b) => b.id !== id));
}

export function touchBook(id: string) {
  const item = books.value.find((b) => b.id === id);
  if (!item) return;
  item.addedAt = Date.now();
  books.value = persistBooks([...books.value]);
}

export function setBookCover(id: string, cover: string) {
  const item = books.value.find((b) => b.id === id);
  if (!item || item.cover === cover) return;
  item.cover = cover;
  books.value = persistBooks([...books.value]);
}

export function setBookMeta(id: string, meta: { title?: string; author?: string }) {
  const item = books.value.find((b) => b.id === id);
  if (!item) return;
  const title = meta.title?.trim();
  const author = meta.author?.trim();
  let changed = false;
  if (title && item.title !== title) {
    item.title = title;
    changed = true;
  }
  if (author && item.author !== author) {
    item.author = author;
    changed = true;
  }
  if (changed) books.value = persistBooks([...books.value]);
}

export async function enrichBookMeta(item: BookItem): Promise<void> {
  try {
    const meta = await readBookMeta(item.path);
    if (meta.title || meta.author) setBookMeta(item.id, meta);
    if (meta.cover) setBookCover(item.id, meta.cover);
  } catch {
    /* 元数据解析失败时保留文件名 */
  } finally {
    const current = books.value.find((b) => b.id === item.id);
    if (current && !current.metaChecked) {
      current.metaChecked = true;
      books.value = persistBooks([...books.value]);
    }
  }
}

export function enrichMissingMeta(): void {
  const pending = books.value.filter((b) => !b.cover && !b.metaChecked);
  for (const item of pending) void enrichBookMeta(item);
}

export function setBookProgress(id: string, progress: number) {
  const item = books.value.find((b) => b.id === id);
  if (!item) return;
  const next = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  if (item.progress === next) return;
  item.progress = next;
  books.value = persistBooks([...books.value]);
}

let unlistenDrag: (() => void) | null = null;

export interface DragState {
  dragging: boolean;
}

export const dragState = ref<DragState>({ dragging: false });

export async function listenFileDrop(onPaths: (paths: string[]) => void) {
  try {
    const webview = getCurrentWebview();
    unlistenDrag = await webview.onDragDropEvent((event) => {
      const payload = event.payload;
      if (payload.type === "enter" || payload.type === "over") {
        dragState.value = { dragging: true };
      } else if (payload.type === "leave") {
        dragState.value = { dragging: false };
      } else if (payload.type === "drop") {
        dragState.value = { dragging: false };
        const paths = (payload as { paths?: string[] }).paths ?? [];
        if (paths.length) onPaths(paths);
      }
    });
  } catch {
    unlistenDrag = null;
  }
}

export function stopListenFileDrop() {
  dragState.value = { dragging: false };
  if (unlistenDrag) {
    unlistenDrag();
    unlistenDrag = null;
  }
}