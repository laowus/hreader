import "foliate-js/view.js";
import { makeBook } from "foliate-js/view.js";
import * as CFI from "foliate-js/epubcfi.js";
import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";

export interface TocItem {
  label?: string;
  href?: string;
  subitems?: TocItem[];
}

export async function chooseBookFiles(defaultPath?: string): Promise<string[]> {
  const result = await open({
    multiple: true,
    directory: false,
    defaultPath,
    filters: [
      {
        name: "电子书",
        extensions: ["epub", "mobi", "azw", "azw3", "fb2", "fbz", "cbz"],
      },
    ],
  });
  if (typeof result === "string") return [result];
  return Array.isArray(result) ? result : [];
}

export async function chooseEpubFile(defaultPath?: string): Promise<string | null> {
  const result = await open({
    multiple: false,
    directory: false,
    defaultPath,
    filters: [
      {
        name: "电子书",
        extensions: ["epub", "mobi", "azw", "azw3", "fb2", "fbz", "cbz"],
      },
    ],
  });
  return typeof result === "string" ? result : null;
}

const MIME_BY_EXT: Record<string, string> = {
  epub: "application/epub+zip",
  mobi: "application/x-mobipocket-ebook",
  azw: "application/vnd.amazon.ebook",
  azw3: "application/vnd.amazon.ebook",
  fb2: "application/fb2",
  fbz: "application/zip",
  cbz: "application/vnd.comicbook+zip",
};

function mimeForName(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

export async function openEpubInTauri(path: string, token: string): Promise<File> {
  const name = await invoke<string>("open_epub", { path, token });
  const raw = await invoke<ArrayBuffer | Uint8Array>("read_opened_file", { token });
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  return new File([bytes as BlobPart], name, { type: mimeForName(name) });
}

export async function releaseOpenedFile(token: string): Promise<void> {
  try {
    await invoke("release_opened_file", { token });
  } catch {
    /* 释放失败时忽略 */
  }
}

export interface BookMeta {
  title?: string;
  author?: string;
  cover?: string;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function readBookMeta(path: string): Promise<BookMeta> {
  const token = `meta-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    const file = await openEpubInTauri(path, token);
    const book = await makeBook(file);
    const meta: BookMeta = {
      title: formatLanguageMap(book.metadata?.title) || undefined,
      author: formatLanguageMap(book.metadata?.author) || undefined,
    };
    try {
      const cover = await book.getCover?.();
      if (cover) meta.cover = await blobToDataUrl(cover);
    } catch {
      /* 封面提取失败时忽略 */
    }
    return meta;
  } catch {
    return {};
  } finally {
    await releaseOpenedFile(token);
  }
}

export function formatLanguageMap(x?: string | Record<string, string>): string {
  if (!x) return "";
  if (typeof x === "string") return x;
  const keys = Object.keys(x);
  return keys.length ? x[keys[0]] : "";
}

export function readCfiFromDocument(doc: Document): string | null {
  const sel = doc.defaultView?.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  try {
    return CFI.fromRange(sel.getRangeAt(0));
  } catch {
    return null;
  }
}

export const readerCss = `
  @namespace epub "http://www.idpf.org/2007/ops";
  html { color-scheme: light; }
  html, body { scrollbar-width: thin; }
  body { background: #fbfaf6; color: #2b2b2b; }
  p, li, blockquote, dd {
    line-height: 1.7;
    text-align: justify;
    -webkit-hyphens: auto;
    hyphens: auto;
    widows: 2;
  }
  pre { white-space: pre-wrap !important; }
  a:link { color: #1e6bb8; }
  img { max-width: 100%; }
  aside[epub|type~="footnote"], aside[epub|type~="endnote"],
  aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: none; }
  [data-hreader-hl] { border-radius: 2px; }
  [data-hreader-hl] { -webkit-box-decoration-break: clone; box-decoration-break: clone; }
  [data-hreader-hl="past"] { background: rgba(120, 176, 255, 0.2); }
  [data-hreader-hl="next"] { background: rgba(120, 176, 255, 0.3); }
  [data-hreader-hl="now"] { background: rgba(52, 136, 245, 0.35); box-shadow: 0 0 0 2px rgba(52, 136, 245, 0.25); }
`;

export const READER_FONT_FAMILIES = {
  sans: "HReader Sans",
  serif: "HReader Serif",
  songti: "HReader Songti",
  heiti: "HReader Heiti",
  kaiti: "HReader Kaiti",
  mono: "HReader Mono",
} as const;

const READER_FONT_FACE_CSS = `
  @font-face {
    font-family: "HReader Sans";
    font-display: swap;
    src: local("Segoe UI"), local("Microsoft YaHei"), local("PingFang SC"),
         local("Helvetica Neue"), local("Roboto"), local("Noto Sans"),
         local("Arial");
  }
  @font-face {
    font-family: "HReader Serif";
    font-display: swap;
    src: local("Georgia"), local("Palatino Linotype"), local("Songti SC"),
         local("SimSun"), local("Noto Serif"), local("Times New Roman");
  }
  @font-face {
    font-family: "HReader Songti";
    font-display: swap;
    src: local("SimSun"), local("Songti SC"), local("Songti TC"),
         local("Noto Serif CJK SC"), local("Noto Serif SC"),
         local("Source Han Serif SC VF"), local("Source Han Serif SC"),
         url("https://db.onlinewebfonts.com/t/2ecbfe1d9bfc191c6f15c0ccc23cbd43.woff2") format("woff2"),
         local("Noto Serif CJK");
  }
  @font-face {
    font-family: "HReader Heiti";
    font-display: swap;
    src: local("Microsoft YaHei"), local("PingFang SC"), local("SimHei"),
         local("Noto Sans CJK SC"), local("Noto Sans SC"),
         local("Source Han Sans SC VF"), local("Source Han Sans SC"),
         url("https://db.onlinewebfonts.com/t/a4948b9d43a91468825a5251df1ec58d.woff2") format("woff2"),
         local("Noto Sans CJK"), local("WenQuanYi Micro Hei");
  }
  @font-face {
    font-family: "HReader Kaiti";
    font-display: swap;
    src: local("KaiTi"), local("STKaiti"), local("Kaiti SC"),
         local("Kai"), local("AR PL UKai"), local("LXGW WenKai GB Screen"),
         url("https://db.onlinewebfonts.com/t/1ee9941f1b8c128110ca4307dda59917.woff2") format("woff2");
  }
  @font-face {
    font-family: "HReader Mono";
    font-display: swap;
    src: local("Consolas"), local("Menlo"), local("Cascadia Mono"),
         local("DejaVu Sans Mono"), local("JetBrains Mono"),
         local("Noto Sans Mono");
  }
`;
export type ThemeMode = "light" | "dark" | "system";
export interface ReaderStyle {
  fontSize: number;
  fontColor: string;
  background: string;
  fontWeight: number;
  letterSpacing: number;
  lineHeight: number;
  paragraphSpacing: number;
  fontFamily: string;
  textIndent: number;
  marginTop: number;
  marginLeft: number;
  columns: number;
  themeMode: ThemeMode;
}

export const DEFAULT_READER_STYLE: ReaderStyle = {
  fontSize: 100,
  fontColor: "#2b2b2b",
  background: "#fbfaf6",
  fontWeight: 400,
  letterSpacing: 0,
  lineHeight: 1.7,
  paragraphSpacing: 0.6,
  fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif',
  textIndent: 2,
  marginTop: 48,
  marginLeft: 40,
  columns: 2,
  themeMode: "light",
};

export function readerCssFor(scrolled: boolean, style?: ReaderStyle): string {
  const s = style ?? DEFAULT_READER_STYLE;
  const pct = (v: number) => `${Math.max(50, Math.min(300, v))}%`;
  const styleCss = `

  html { background: ${s.background} !important; color-scheme: light only; }
  body { background: ${s.background} !important; color: ${s.fontColor} !important; font-weight: ${s.fontWeight}; background-image: none !important; }
  body * { color: inherit; }
  p, li, blockquote, dd { line-height: ${s.lineHeight}; }
  html, body { font-size: ${pct(s.fontSize)} !important; letter-spacing: ${s.letterSpacing}px !important; }
  body, body * { font-family: ${s.fontFamily} !important; }
  p, blockquote, dd { margin-block-end: ${s.paragraphSpacing}em !important; }
  p { text-indent: ${s.textIndent}em !important; }

  a:link { color: ${s.fontColor}; text-decoration: underline; opacity: 0.85; }
`;
  const scrollCss = scrolled
    ? "\n  html, body { scrollbar-width: none !important; }\n  ::-webkit-scrollbar { width: 0 !important; height: 0 !important; }"
    : "";
  return `${READER_FONT_FACE_CSS}\n${readerCss}\n${styleCss}${scrollCss}`;
}

const SCROLLBAR_CLIP_CSS = `
  #top, #container { scrollbar-width: none !important; -ms-overflow-style: none !important; }
  #top::-webkit-scrollbar, #container::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }
`;

export function clipRendererScrollbars(el: HTMLElement | null | undefined) {
  if (!el) return;
  const root = (el as HTMLElement & { shadowRoot?: ShadowRoot | null }).shadowRoot;
  if (!root || root.querySelector("style[data-hreader-scrollbar]")) return;
  const style = document.createElement("style");
  style.setAttribute("data-hreader-scrollbar", "");
  style.textContent = SCROLLBAR_CLIP_CSS;
  root.appendChild(style);
}

export function applyRendererTheme(el: HTMLElement | null | undefined, background: string) {
  if (!el) return;
  el.style.setProperty("--hreader-page-bg", background);
  const host = el.closest(".view-host") as HTMLElement | null;
  (host ?? el).style.setProperty("--hreader-page-bg", background);
}

export function destroyView(view: HTMLElement | null) {
  if (!view) return;
  try {
    (view as unknown as { close?: () => void }).close?.();
  } catch {
    /* ignore */
  }
  view.remove();
}

interface RendererLike {
  scrolled?: boolean;
  size?: number;
  pages?: number;
  page?: number;
  viewSize?: number;
  start?: number;
  end?: number;
  atEnd?: boolean;
  containerPosition?: number;
  lastCss?: string;
  setStyles?: (styles: string) => void;
  getContents?: () => { index?: number; doc: Document }[];
  snap?: (vx: number, vy: number) => Promise<void> | void;
  scrollToAnchor?: (anchor: Element | Range, select?: boolean) => Promise<void>;
}

let viewProvider: () => HTMLElement | null = () => null;
const lastCssByView = new WeakMap<HTMLElement, string>();

export function setRendererViewProvider(fn: () => HTMLElement | null) {
  viewProvider = fn;
}

function currentView(): HTMLElement | null {
  const view = viewProvider();
  return view ?? null;
}

export function getRendererView(): RendererLike | null {
  const view = currentView();
  if (!view) return null;
  const renderer = (view as unknown as { renderer?: RendererLike }).renderer;
  if (renderer && typeof renderer.setStyles === "function") return renderer;
  const elements = Array.from(view.querySelectorAll("*"));
  for (const el of elements) {
    const candidate = el as unknown as RendererLike;
    if (typeof candidate.setStyles === "function" && typeof candidate.getContents === "function")
      return candidate;
  }
  return null;
}

export function rendererContents(): {
  index: number;
  doc: Document;
}[] {
  const renderer = getRendererView();
  if (!renderer) return [];
  const contents = renderer.getContents?.() ?? [];
  return contents
    .filter((c) => c?.doc?.body)
    .map((c, i) => ({
      index: typeof c.index === "number" ? c.index : i,
      doc: c.doc,
    }));
}

export function rendererDocuments(): Document[] {
  const renderer = getRendererView();
  if (!renderer) return [];
  for (const { doc } of renderer.getContents?.() ?? []) {
    if (doc?.body) return [doc];
  }
  const out: Document[] = [];
  const frames = currentView()?.querySelectorAll("iframe") ?? [];
  frames.forEach((f) => {
    try {
      if (f.contentDocument?.body) out.push(f.contentDocument);
    } catch {
      /* 跨域时忽略 */
    }
  });
  return out;
}

export function setRendererCss(css: string) {
  const renderer = getRendererView();
  if (!renderer) return;
  const view = currentView();
  if (view) lastCssByView.set(view, css);
  renderer.setStyles?.(css);
}

export function rendererSize(): { size: number; viewSize: number; start: number; end: number } {
  const r = getRendererView();
  return {
    size: r?.size ?? 0,
    viewSize: r?.viewSize ?? 0,
    start: r?.start ?? 0,
    end: r?.end ?? 0,
  };
}

export function rendererDirection(): { vertical: boolean; rtl: boolean } {
  let vertical = false;
  let rtl = false;
  for (const doc of rendererDocuments()) {
    try {
      const win = doc.defaultView;
      const body = doc.body;
      if (!win || !body) continue;
      const cs = win.getComputedStyle(body);
      if (cs.writingMode.startsWith("vertical")) vertical = true;
      if (body.dir === "rtl" || cs.direction === "rtl" || doc.documentElement?.dir === "rtl")
        rtl = true;
    } catch {
      /* ignore */
    }
  }
  return { vertical, rtl };
}

export function scrollRendererBy(delta: number) {
  const renderer = getRendererView();
  if (!renderer || !renderer.scrolled) return;
  renderer.containerPosition = Math.max(0, (renderer.containerPosition ?? 0) + delta);
}

export function scrollRendererTo(position: number) {
  const renderer = getRendererView();
  if (!renderer || !renderer.scrolled) return;
  renderer.containerPosition = Math.max(0, position);
}
