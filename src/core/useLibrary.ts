import { ref } from "vue";
import { getCurrentWebview } from "@tauri-apps/api/webview";

export interface BookItem {
  id: string;
  name: string;
  path: string;
  format: string;
  addedAt: number;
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

export const books = ref<BookItem[]>(loadBooks());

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

export function removeBook(id: string) {
  books.value = persistBooks(books.value.filter((b) => b.id !== id));
}

export function touchBook(id: string) {
  const item = books.value.find((b) => b.id === id);
  if (!item) return;
  item.addedAt = Date.now();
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