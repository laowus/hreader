<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from "vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Headphones,
  ListTree,
  Pause,
  Play,
  RotateCcw,
  ScrollText,
  SkipBack,
  SkipForward,
  Square,
  TriangleAlert,
  Type,
  Volume2,
} from "lucide-vue-next";
import WindowControls from "./components/WindowControls.vue";
import { useTts } from "./core/useTts";
import { rendererDocuments, READER_FONT_FAMILIES } from "./core/reader";
import { loadSystemFonts, type SystemFontEntry } from "./core/fonts";
import { touchBook, setBookCover, setBookProgress, setBookMeta } from "./core/useLibrary";
import {
  bookInfo,
  chapterLabel,
  closeBook,
  copyCfiOfSelection,
  error,
  goToFraction,
  goToHref,
  loading,
  openBook,
  percentLabel,
  progress,
  scrollMode,
  setScrollMode,
  tocEntries,
  activeTocKey,
  refreshActiveToc,
  turnPage,
  viewRef,
  goToSection,
  hasNextSection,
  hasPrevSection,
  pagePair,
  readerStyle,
  setReaderStyle,
  resetReaderStyle,
  clearHighlight,
} from "./core/useReader";
import { buildWindowToken, destroyCurrentWindow, readerBookParams } from "./core/windows";

const params = readerBookParams();
const bookPath = params?.path ?? "";
const bookId = params?.id ?? "";
const token = buildWindowToken("reader-state");

const host = ref<HTMLElement | null>(null);
const showSidebar = ref(false);
const cfiTip = ref("");
const ttsPanelOpen = ref(false);
const ttsVoiceOpen = ref(false);
const {
  ttsVoicesList,
  ttsVoice,
  ttsRate,
  ttsSpeaking,
  ttsPlaying,
  ttsError,
  ttsCurrentText,
  ttsProgress,
  ttsRateOptions,
  ttsReminder,
  ttsReminderText,
  startSpeak,
  pauseSpeak,
  stopSpeak,
  speakFromBlock,
  resumeSpeak,
  setTtsVoice,
  setTtsRate,
  loadSystemVoices,
} = useTts();
const ttsVoiceLabel = computed(
  () => ttsVoicesList.value.find((v) => v.short === ttsVoice.value)?.label ?? "声音",
);
const ttsRateIndex = computed(() => {
  const i = ttsRateOptions.findIndex((r) => r.value === ttsRate.value);
  return i >= 0 ? i : 2;
});
const ttsErrorOpen = ref(false);
watch(ttsError, (val) => {
  ttsErrorOpen.value = !!val;
});
function onVoiceChange() {
  setTtsVoice(ttsVoice.value);
}
function onRateInput(e: Event) {
  const value = ttsRateOptions[Number((e.target as HTMLInputElement).value)]?.value;
  if (!value) return;
  ttsRate.value = value;
  setTtsRate(value);
}
function onTtsToggle() {
  if (ttsSpeaking.value) {
    pauseSpeak();
    return;
  }
  ttsPanelOpen.value = true;
  if (!ttsVoice.value) ttsVoice.value = ttsVoicesList.value[0]?.short ?? "";
  void startSpeak();
}
const toolbarVisible = ref(false);
const toolbarPinned = ref(false);
const footerVisible = ref(false);
const stylePanelOpen = ref(false);
const styleTab = ref<"theme" | "layout">("theme");

interface ThemeItem {
  id: string;
  label: string;
  value: string;
  fg: string;
  darkBg: string;
  darkFg: string;
  primary: string;
  darkPrimary: string;
  custom?: boolean;
}

const BACKGROUNDS: ThemeItem[] = [
  { id: 'default', label: '默认', value: '#ffffff', fg: '#171717', darkBg: '#222222', darkFg: '#e0e0e0', primary: '#0066cc', darkPrimary: '#77bbee' },
  { id: 'gray', label: '素雅', value: '#e0e0e0', fg: '#222222', darkBg: '#444444', darkFg: '#c6c6c6', primary: '#4488cc', darkPrimary: '#88ccee' },
  { id: 'sepia', label: '旧韵', value: '#f1e8d0', fg: '#5b4636', darkBg: '#342e25', darkFg: '#ffd595', primary: '#008b8b', darkPrimary: '#48d1cc' },
  { id: 'grass', label: '青草', value: '#d7dbbd', fg: '#232c16', darkBg: '#333627', darkFg: '#d8deba', primary: '#177b4d', darkPrimary: '#a6d608' },
  { id: 'cherry', label: '樱粉', value: '#f0d1d5', fg: '#4e1609', darkBg: '#462f32', darkFg: '#e5c4c8', primary: '#de3838', darkPrimary: '#ff646e' },
  { id: 'sky', label: '天青', value: '#cedef5', fg: '#262d48', darkBg: '#282e47', darkFg: '#babee1', primary: '#2d53e5', darkPrimary: '#ff646e' },
  { id: 'solarized', label: '日光', value: '#fdf6e3', fg: '#586e75', darkBg: '#002b36', darkFg: '#93a1a1', primary: '#268bd2', darkPrimary: '#268bd2' },
  { id: 'gruvbox', label: '暖橘', value: '#fbf1c7', fg: '#3c3836', darkBg: '#282828', darkFg: '#ebdbb2', primary: '#076678', darkPrimary: '#83a598' },
  { id: 'nord', label: '极光', value: '#eceff4', fg: '#2e3440', darkBg: '#2e3440', darkFg: '#d8dee9', primary: '#5e81ac', darkPrimary: '#88c0d0' },
  { id: 'contrast', label: '对比', value: '#ffffff', fg: '#000000', darkBg: '#000000', darkFg: '#ffffff', primary: '#4488cc', darkPrimary: '#88ccee' },
  { id: 'sunset', label: '日落', value: '#fff7f0', fg: '#423126', darkBg: '#3c2b25', darkFg: '#f6e1d7', primary: '#fe6b64', darkPrimary: '#ff9c94' },
];

const CUSTOM_THEME_KEY = "hreader:custom-theme";

interface CustomTheme {
  name: string;
  value: string;
  fg: string;
  darkBg: string;
  darkFg: string;
  primary: string;
  darkPrimary: string;
}

function readCustomTheme(): CustomTheme | null {
  try {
    const raw = localStorage.getItem(CUSTOM_THEME_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<CustomTheme>;
    if (!p.value || !p.fg) return null;
    return {
      name: p.name || "自定义",
      value: p.value,
      fg: p.fg,
      darkBg: p.darkBg || "#222222",
      darkFg: p.darkFg || "#e0e0e0",
      primary: p.primary || "#0066cc",
      darkPrimary: p.darkPrimary || "#77bbee",
    };
  } catch {
    return null;
  }
}

const customTheme = ref<CustomTheme | null>(readCustomTheme());

const allThemes = computed<ThemeItem[]>(() => {
  const base = BACKGROUNDS.slice();
  const c = customTheme.value;
  if (c) {
    base.push({
      id: "custom",
      label: c.name,
      value: c.value,
      fg: c.fg,
      darkBg: c.darkBg,
      darkFg: c.darkFg,
      primary: c.primary,
      darkPrimary: c.darkPrimary,
      custom: true,
    });
  }
  return base;
});

const customEditorOpen = ref(false);
const customDraft = ref({
  name: "自定义",
  value: "#fbfaf6",
  fg: "#2b2b2b",
  darkBg: "#222222",
  darkFg: "#e0e0e0",
});

function openCustomEditor() {
  const cur = customTheme.value;
  customDraft.value = {
    name: cur?.name ?? "自定义",
    value: cur?.value ?? readerStyle.value.background,
    fg: cur?.fg ?? readerStyle.value.fontColor,
    darkBg: cur?.darkBg ?? "#222222",
    darkFg: cur?.darkFg ?? "#e0e0e0",
  };
  customEditorOpen.value = true;
}

function saveCustomTheme() {
  const d = customDraft.value;
  const theme: CustomTheme = {
    name: d.name.trim() || "自定义",
    value: d.value,
    fg: d.fg,
    darkBg: d.darkBg,
    darkFg: d.darkFg,
    primary: customTheme.value?.primary ?? "#0066cc",
    darkPrimary: customTheme.value?.darkPrimary ?? "#77bbee",
  };
  customTheme.value = theme;
  localStorage.setItem(CUSTOM_THEME_KEY, JSON.stringify(theme));
  customEditorOpen.value = false;
  const item = allThemes.value.find((t) => t.id === "custom");
  if (item) applyBackground(item);
}

function removeCustomTheme() {
  customTheme.value = null;
  localStorage.removeItem(CUSTOM_THEME_KEY);
  customEditorOpen.value = false;
}


const BASE_FONTS: { label: string; value: string; desc: string }[] = [
  { label: "系统默认", value: `"${READER_FONT_FAMILIES.sans}", "Segoe UI", "Microsoft YaHei", sans-serif`, desc: "Aa" },
  { label: "衬线", value: `"${READER_FONT_FAMILIES.serif}", Georgia, "Songti SC", "SimSun", serif`, desc: "Aa" },
  { label: "宋体", value: `"${READER_FONT_FAMILIES.songti}", "SimSun", "Songti SC", serif`, desc: "宋" },
  { label: "黑体", value: `"${READER_FONT_FAMILIES.heiti}", "Microsoft YaHei", "PingFang SC", sans-serif`, desc: "黑" },
  { label: "楷体", value: `"${READER_FONT_FAMILIES.kaiti}", "KaiTi", "STKaiti", serif`, desc: "楷" },
  { label: "等宽", value: `"${READER_FONT_FAMILIES.mono}", "Consolas", "Menlo", monospace`, desc: "等" },
];

const systemFonts = ref<SystemFontEntry[]>([]);
const fontsLoading = ref(false);

const currentFontValue = computed(() => {
  const cur = readerStyle.value.fontFamily;
  const inBase = BASE_FONTS.some((f) => f.value === cur);
  if (inBase) return cur;
  const hit = systemFonts.value.find((f) => f.value === cur);
  return hit ? hit.value : cur;
});
const currentFontLabel = computed(() => {
  const cur = readerStyle.value.fontFamily;
  const base = BASE_FONTS.find((f) => f.value === cur);
  if (base) return base.label;
  const sys = systemFonts.value.find((f) => f.value === cur);
  return sys ? sys.label : "选择字体";
});

function onFontSelectChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  if (!v) return;
  setReaderStyle({ fontFamily: v });
}

function toggleStylePanel() {
  stylePanelOpen.value = !stylePanelOpen.value;
  if (stylePanelOpen.value) refreshSystemFonts();
}

async function refreshSystemFonts() {
  fontsLoading.value = true;
  try {
    systemFonts.value = await loadSystemFonts();
  } finally {
    fontsLoading.value = false;
  }
}

const FONT_SIZES = [80, 90, 100, 115, 130, 150, 175, 200];
const LINE_HEIGHTS = [
  { label: "紧凑", value: 1.4 },
  { label: "标准", value: 1.7 },
  { label: "宽松", value: 2 },
];
const LETTER_SPACINGS = [
  { label: "标准", value: 0 },
  { label: "微宽", value: 0.5 },
  { label: "较宽", value: 1 },
  { label: "宽松", value: 1.8 },
];
const PARA_SPACINGS = [
  { label: "紧凑", value: 0.2 },
  { label: "标准", value: 0.6 },
  { label: "宽松", value: 1 },
];
const INDENTS = [
  { label: "无缩进", value: 0 },
  { label: "1 字", value: 1 },
  { label: "2 字", value: 2 },
];
const COLUMNS = [
  { label: "单列", value: 1 },
  { label: "双列", value: 2 },
];

const MARGIN_VERTICAL = [
  { label: "紧凑", value: 24 },
  { label: "适中", value: 48 },
  { label: "宽松", value: 72 },
  { label: "很宽", value: 96 },
];

const MARGIN_HORIZONTAL = [
  { label: "紧凑", value: 20 },
  { label: "适中", value: 40 },
  { label: "宽松", value: 64 },
  { label: "很宽", value: 88 },
];

function applyFontSize(percent: number) {
  setReaderStyle({ fontSize: percent });
}

function stepFontSize(dir: number) {
  const cur = readerStyle.value.fontSize;
  const exact = FONT_SIZES.indexOf(cur);
  let next: number;
  if (exact >= 0) {
    next = FONT_SIZES[Math.min(FONT_SIZES.length - 1, Math.max(0, exact + dir))];
  } else {
    const lower = FONT_SIZES.filter((v) => v < cur);
    const upper = FONT_SIZES.filter((v) => v > cur);
    next = dir > 0 ? (upper[0] ?? FONT_SIZES[FONT_SIZES.length - 1]) : (lower[lower.length - 1] ?? FONT_SIZES[0]);
  }
  applyFontSize(next);
}

const systemPrefersDark = ref(false);
let systemDarkQuery: MediaQueryList | null = null;

function syncSystemPrefersDark() {
  systemPrefersDark.value = !!systemDarkQuery?.matches;
}

onMounted(() => {
  systemDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  syncSystemPrefersDark();
  systemDarkQuery.addEventListener("change", syncSystemPrefersDark);
});

onBeforeUnmount(() => {
  systemDarkQuery?.removeEventListener("change", syncSystemPrefersDark);
});

const resolvedDark = computed(() => {
  const mode = readerStyle.value.themeMode;
  if (mode === "dark") return true;
  if (mode === "light") return false;
  return systemPrefersDark.value;
});

const activeTheme = computed(() => {
  const bg = readerStyle.value.background.toLowerCase();
  return allThemes.value.find(
    (b) => b.value.toLowerCase() === bg || b.darkBg.toLowerCase() === bg,
  );
});

const themeForMode = (item: ThemeItem) =>
  resolvedDark.value
    ? { background: item.darkBg, fontColor: item.darkFg }
    : { background: item.value, fontColor: item.fg };

const accentForMode = (item?: ThemeItem) =>
  resolvedDark.value ? item?.darkPrimary : item?.primary;

function applyBackground(item: ThemeItem) {
  setReaderStyle(themeForMode(item));
}

function setThemeMode(mode: "light" | "dark" | "system") {
  const cur = activeTheme.value ?? allThemes.value[0];
  const next = mode === "dark" || (mode === "system" && systemPrefersDark.value);
  const colors = next
    ? { background: cur.darkBg, fontColor: cur.darkFg }
    : { background: cur.value, fontColor: cur.fg };
  setReaderStyle({ themeMode: mode, ...colors });
}

function isThemeActive(item: ThemeItem) {
  return activeTheme.value?.id === item.id;
}

function hexToRgba(hex: string, alpha: number): string {
  const s = hex.replace("#", "");
  const full = s.length === 3 ? s.split("").map((c) => c + c).join("") : s;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return `rgba(0,0,0,${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const isDarkTheme = resolvedDark;

const themeVars = computed(() => {
  const bg = readerStyle.value.background;
  const dark = isDarkTheme.value;
  const accent = accentForMode(activeTheme.value) ?? (dark ? "#a9c8ff" : "#2f6feb");
  return {
    "--ui-bg": bg,
    "--ui-fg": dark ? "#e6e6e4" : "#3a3a3a",
    "--ui-fg-strong": dark ? "#f5f5f3" : "#1e1e1e",
    "--ui-fg-muted": dark ? "#9a9a98" : "#6f6f6f",
    "--ui-hover": dark ? "rgba(255, 255, 255, 0.12)" : "rgba(0, 0, 0, 0.05)",
    "--ui-active-bg": hexToRgba(accent, dark ? 0.2 : 0.12),
    "--ui-active-border": hexToRgba(accent, dark ? 0.55 : 0.45),
    "--ui-active-fg": accent,
    "--ui-panel": dark ? "rgba(40, 43, 48, 0.97)" : "rgba(250, 250, 248, 0.97)",
    "--ui-panel-fg": dark ? "#e8e8e6" : "#2b2b2b",
    "--ui-border": dark ? "rgba(255, 255, 255, 0.14)" : "#dcdad2",
    "--ui-input-bg": dark ? "rgba(255, 255, 255, 0.08)" : "#ffffff",
    "--ui-sep": dark ? "rgba(255, 255, 255, 0.16)" : "#e2e0d8",
    "--ui-shadow": hexToRgba(bg, dark ? 0.5 : 0.16),
    "--ui-pill": hexToRgba(bg, 0.85),
  } as Record<string, string>;
});

const viewerBackground = computed(() => readerStyle.value.background);

let hideTimer: ReturnType<typeof setTimeout> | null = null;
let footerHideTimer: ReturnType<typeof setTimeout> | null = null;

const HOT_ZONE = 66;
const TOOL_ZONE = 220;
const FOOTER_HOT_ZONE = 66;

function showFooter() {
  if (footerHideTimer) {
    clearTimeout(footerHideTimer);
    footerHideTimer = null;
  }
  footerVisible.value = true;
}

function scheduleHideFooter() {
  if (footerHideTimer) clearTimeout(footerHideTimer);
  footerHideTimer = setTimeout(() => {
    footerVisible.value = false;
    footerHideTimer = null;
  }, 260);
}

function nearViewerBottom(clientX: number, clientY: number) {
  const rect = viewerEl.value?.getBoundingClientRect();
  if (!rect) return false;
  return (
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.bottom - FOOTER_HOT_ZONE &&
    clientY <= rect.bottom + 6
  );
}

function showToolbar() {
  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
  toolbarVisible.value = true;
}

function scheduleHideToolbar() {
  if (toolbarPinned.value) return;
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    toolbarVisible.value = false;
    hideTimer = null;
  }, 260);
}

const toolbarEl = ref<HTMLElement | null>(null);
const footerEl = ref<HTMLElement | null>(null);
const viewerEl = ref<HTMLElement | null>(null);

let lastMouseX = 0;
let lastMouseY = 0;

function nearViewerTop(clientX: number, clientY: number) {
  const rect = viewerEl.value?.getBoundingClientRect();
  if (!rect) return false;
  return (
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.top - 6 &&
    clientY <= rect.top + HOT_ZONE
  );
}

function onWindowMouseMove(e: MouseEvent) {
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;

  const target = e.target as Node | null;
  const inFooter = footerEl.value?.contains(target) === true;
  const atBottom = inFooter || nearViewerBottom(e.clientX, e.clientY);
  const atTop = nearViewerTop(e.clientX, e.clientY);
  const inToolbarButtons =
    toolbarEl.value?.querySelector(".tb-left")?.contains(target) === true ||
    toolbarEl.value?.querySelector(".window-controls")?.contains(target) === true;
  const rect = viewerEl.value?.getBoundingClientRect();
  const nearLeftOrRight =
    !!rect &&
    e.clientY >= rect.top - 6 &&
    e.clientY <= rect.top + HOT_ZONE &&
    ((e.clientX >= rect.left && e.clientX <= rect.left + TOOL_ZONE) ||
      (e.clientX >= rect.right - TOOL_ZONE && e.clientX <= rect.right));

  if (atTop || atBottom || inToolbarButtons || nearLeftOrRight) {
    showToolbar();
    showFooter();
    return;
  }

  scheduleHideToolbar();
  scheduleHideFooter();
}

function onReaderMouseMove(e: MouseEvent) {
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
  onWindowMouseMove(e);
}

function onWindowMouseOut(e: MouseEvent) {
  if (!e.relatedTarget) scheduleHideToolbar();
}

function onWindowBlur() {
  toolbarVisible.value = false;
  footerVisible.value = false;
}

const listeningDocs = new Set<Document>();

function onReaderPointerDown(e?: Event) {
  const target = e?.target as Node | null;
  const path = e?.composedPath?.() ?? [];
  const inSidebar = !!(target && sidebarEl.value?.contains(target));
  const inControl = path.some(
    (n) => Boolean((n as Element)?.closest?.(".tb, .style-panel, .tts-dock, .tts-reminder, .tts-voice-panel")),
  );
  if (inSidebar) {
    if (showSidebar.value) showSidebar.value = false;
    return;
  }
  if (inControl) return;
  if (showSidebar.value) showSidebar.value = false;
  if (stylePanelOpen.value) stylePanelOpen.value = false;
  if (ttsPanelOpen.value) {
    ttsVoiceOpen.value = false;
    ttsErrorOpen.value = false;
    if (ttsSpeaking.value) ttsPanelOpen.value = false;
  }
  const viewer = viewerEl.value;
  const ownerDoc = target ? target.ownerDocument : null;
  const fromDoc = !!ownerDoc && rendererDocuments().includes(ownerDoc);
  const inViewer = fromDoc || !!(target && viewer?.contains(target)) || path.some(
    (n) => n === viewer,
  );
  if (!inViewer) return;
  const hl = target && (target as Element).closest?.(".hr-hl-now");
  if (!hl && !ttsSpeaking.value) clearHighlight();
}


function bindReaderEvents(doc: Document | null) {
  if (!doc || listeningDocs.has(doc)) return;
  listeningDocs.add(doc);
  doc.addEventListener("mousemove", onReaderMouseMove);
  doc.addEventListener("mouseleave", scheduleHideToolbar);
  doc.addEventListener("pointerdown", onReaderPointerDown);
}

function unbindReaderEvents() {
  for (const doc of listeningDocs) {
    doc.removeEventListener("mousemove", onReaderMouseMove);
    doc.removeEventListener("mouseleave", scheduleHideToolbar);
    doc.removeEventListener("pointerdown", onReaderPointerDown);
  }
  listeningDocs.clear();
}

let readerWatchTimer: ReturnType<typeof setInterval> | null = null;

function watchReaderDocs() {
  if (readerWatchTimer) return;
  readerWatchTimer = setInterval(() => {
    if (!host.value) return;
    const docs: Document[] = [];
    for (const doc of rendererDocuments()) {
      if (doc) docs.push(doc);
    }
    try {
      const inside = document.elementFromPoint(lastMouseX, lastMouseY);
      const doc = inside?.getRootNode();
      if (doc instanceof Document && doc !== document) docs.push(doc);
    } catch {
      /* 忽略 */
    }
    const total = host.value.querySelectorAll("iframe");
    total.forEach((f) => {
      try {
        if (f.contentDocument) docs.push(f.contentDocument);
      } catch {
        /* 跨域时忽略 */
      }
    });
    docs.forEach(bindReaderEvents);
  }, 400);
}

const tauriWindow = getCurrentWindow();

async function startDragging(e: MouseEvent) {
  if (e.button !== 0) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest("button, input, a, .no-drag")) return;
  e.preventDefault();
  try {
    await tauriWindow.startDragging();
  } catch {
    /* 拖动不可用（如浏览器调试环境）时忽略 */
  }
}

async function onToolbarDoubleClick(e: MouseEvent) {
  const target = e.target as HTMLElement | null;
  if (target?.closest("button, input, a, .no-drag")) return;
  try {
    await tauriWindow.toggleMaximize();
  } catch {
    /* 忽略 */
  }
}

function handleKey(e: KeyboardEvent) {
  if (e.key === "Escape" && showSidebar.value) {
    e.preventDefault();
    showSidebar.value = false;
    return;
  }
  if (!viewRef.value) return;
  if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "PageDown" || e.key === " ") {
    e.preventDefault();
    turnPage(true);
  } else if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "PageUp") {
    e.preventDefault();
    turnPage(false);
  }
}

function readSavedLocation(id: string): unknown | null {
  try {
    const raw = localStorage.getItem(`hreader:loc:${id}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

let savingId: string | null = null;

async function loadBook() {
  if (!bookPath) return;
  if (!host.value) await nextTick();
  if (!host.value) return;
  const loc = readSavedLocation(bookId);
  const ok = await openBook(bookPath, host.value, loc, token);
  if (ok) {
    savingId = bookId;
    touchBook(bookId);
    syncLibraryProgress();
    syncLibraryMeta();
  }
}

function syncLibraryMeta() {
  if (!bookId) return;
  setBookMeta(bookId, {
    title: bookInfo.value.title,
    author: bookInfo.value.author,
  });
}

async function captureCover() {
  if (!bookId) return;
  const blobUrl = bookInfo.value.coverUrl;
  if (!blobUrl) return;
  try {
    const blob = await (await fetch(blobUrl)).blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    if (dataUrl) setBookCover(bookId, dataUrl);
  } catch {
    /* 封面读取失败时忽略 */
  }
}

function syncLibraryProgress() {
  if (!savingId) return;
  setBookProgress(savingId, progress.value);
}

watch(
  () => bookInfo.value.coverUrl,
  (url) => {
    if (url) void captureCover();
  },
);

watch(
  () => progress.value,
  () => {
    if (savingId) setBookProgress(savingId, progress.value);
  },
);

function closeTtsPanel() {
  ttsPanelOpen.value = false;
  ttsVoiceOpen.value = false;
  stopSpeak();
}

async function onReadingClose() {
  flushToLibrary();
  await destroyCurrentWindow();
}

async function onCopyCfi() {
  const cfi = await copyCfiOfSelection();
  cfiTip.value = cfi ? `已复制 CFI：${cfi}` : "请先在正文中选中一段文字";
  setTimeout(() => (cfiTip.value = ""), 3000);
}

async function onSeek(e: Event) {
  const value = Number((e.target as HTMLInputElement).value) / 1000;
  await goToFraction(value);
}

const pageText = ref("");
let pageTicker: ReturnType<typeof setInterval> | null = null;

let saveTicker: ReturnType<typeof setInterval> | null = null;

function saveCurrentLocation() {
  if (!savingId || !viewRef.value) return;
  const view = viewRef.value as unknown as { lastLocation?: unknown };
  const loc = view.lastLocation;
  if (!loc) return;
  try {
    localStorage.setItem(`hreader:loc:${savingId}`, JSON.stringify(loc));
  } catch {
    /* 存储失败时忽略 */
  }
}

function flushToLibrary() {
  saveCurrentLocation();
  if (savingId) setBookProgress(savingId, progress.value);
  void getCurrentWindow().emitTo("main", "hreader:library-changed", {
    id: savingId ?? "",
    progress: progress.value,
  });
}

function syncPageText() {
  if (!viewRef.value) {
    pageText.value = "";
    return;
  }
  const { page, pages } = pagePair();
  pageText.value = pages > 0 ? `${page} / ${pages}` : "";
}

watch(viewRef, () => {
  syncPageText();
}, { immediate: true });

const sidebarEl = ref<HTMLElement | null>(null);

async function scrollActiveTocIntoView() {
  if (!showSidebar.value) return;
  await nextTick();
  const root = sidebarEl.value;
  if (!root) return;
  const item = root.querySelector<HTMLElement>(".toc-item.active");
  if (!item) return;
  item.scrollIntoView({ block: "center", behavior: "smooth" });
}

watch(activeTocKey, () => {
  void scrollActiveTocIntoView();
});

watch(showSidebar, (open) => {
  if (open) {
    refreshActiveToc();
    void scrollActiveTocIntoView();
  }
});

let tocTicker: ReturnType<typeof setInterval> | null = null;

let unlistenClose: (() => void) | null = null;

onMounted(() => {
  window.addEventListener("keydown", handleKey);
  window.addEventListener("mousemove", onWindowMouseMove);
  window.addEventListener("mouseout", onWindowMouseOut);
  document.addEventListener("pointerdown", onReaderPointerDown, true);
  window.addEventListener("blur", onWindowBlur);
  watchReaderDocs();
  pageTicker = setInterval(syncPageText, 400);
  tocTicker = setInterval(() => {
    if (showSidebar.value) refreshActiveToc();
  }, 700);
  saveTicker = setInterval(saveCurrentLocation, 1500);
  void getCurrentWindow()
    .onCloseRequested(() => {
      flushToLibrary();
    })
    .then((un) => {
      unlistenClose = un;
    });
  loadSystemVoices();
  void loadBook();
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKey);
  window.removeEventListener("mousemove", onWindowMouseMove);
  window.removeEventListener("mouseout", onWindowMouseOut);
  document.removeEventListener("pointerdown", onReaderPointerDown, true);
  window.removeEventListener("blur", onWindowBlur);
  unlistenClose?.();
  unlistenClose = null;
  saveCurrentLocation();
  if (savingId) setBookProgress(savingId, progress.value);
  closeTtsPanel();
  if (readerWatchTimer) {
    clearInterval(readerWatchTimer);
    readerWatchTimer = null;
  }
  unbindReaderEvents();
  if (hideTimer) clearTimeout(hideTimer);
  if (pageTicker) {
    clearInterval(pageTicker);
    pageTicker = null;
  }
  if (saveTicker) {
    clearInterval(saveTicker);
    saveTicker = null;
  }
  if (tocTicker) {
    clearInterval(tocTicker);
    tocTicker = null;
  }
  closeBook();
});
</script>

<template>
  <div class="app" :class="{ dark: isDarkTheme }" :style="themeVars">
    <div class="body">
      <aside v-if="viewRef" ref="sidebarEl" class="sidebar" :class="{ open: showSidebar }">
        <header class="sb-head">
          <div v-if="bookInfo.coverUrl" class="sb-cover">
            <img :src="bookInfo.coverUrl" alt="cover" />
          </div>
          <div class="sb-meta">
            <h2 class="sb-title">{{ bookInfo.title || "HReader" }}</h2>
            <p class="sb-author">{{ bookInfo.author }}</p>
          </div>
        </header>
        <div class="sb-tools">
          <span class="sb-tools-label">目录</span>
          <span class="sb-tools-count">{{ tocEntries.length }} 章</span>
        </div>
        <nav v-if="tocEntries.length" class="toc" aria-label="目录">
          <ul>
            <li
              v-for="entry in tocEntries"
              :key="entry.key"
              class="toc-item"
              :class="[`d${entry.depth > 3 ? 3 : entry.depth}`, { active: entry.key === activeTocKey }]"
              :style="{ '--depth': entry.depth }"
              @click="entry.href && goToHref(entry.href)"
            >
              <span class="toc-dot" />
              <span class="toc-label">{{ entry.label }}</span>
            </li>
          </ul>
        </nav>
        <p v-else class="toc-empty">本书没有目录信息</p>
      </aside>

      <main
        ref="viewerEl"
        class="viewer"
        :style="{ background: viewerBackground }"
        @pointerdown="onReaderPointerDown"
      >
        <div
          class="topbar-corner"
          :class="{ hidden: toolbarVisible }"
          @mousedown="startDragging"
          @dblclick="onToolbarDoubleClick"
        >
          {{ chapterLabel || bookInfo.title || "HReader" }}
        </div>
        <header
          ref="toolbarEl"
          class="toolbar"
          :class="{ visible: toolbarVisible }"
          @mouseenter="showToolbar(); showFooter()"
          @mouseleave="scheduleHideToolbar(); scheduleHideFooter()"
          @mousedown="startDragging"
          @dblclick="onToolbarDoubleClick"
        >
          <div class="tb-left">
            <div
              class="drag-handle"
              title="按住拖动窗口，双击最大化"
              @mousedown="startDragging"
              @dblclick="onToolbarDoubleClick"
            >
              <BookOpen :size="22" />
            </div>
            <button
              class="tb"
              :class="{ active: showSidebar }"
              :disabled="!viewRef"
              :title="showSidebar ? '隐藏目录' : '显示目录'"
              :aria-label="showSidebar ? '隐藏目录' : '显示目录'"
              @click="showSidebar = !showSidebar"
            >
              <ListTree :size="23" />
            </button>
            <button
              class="tb"
              :class="{ active: scrollMode }"
              :disabled="!viewRef"
              :title="scrollMode ? '切换为翻页模式' : '切换为滚动模式'"
              aria-label="切换阅读模式"
              @click="setScrollMode(!scrollMode)"
            >
              <ScrollText :size="23" />
            </button>
            <button
              class="tb"
              :class="{ active: stylePanelOpen }"
              :disabled="!viewRef"
              :title="stylePanelOpen ? '收起阅读样式' : '阅读样式'"
              :aria-label="stylePanelOpen ? '收起阅读样式' : '阅读样式'"
              @click="toggleStylePanel"
            >
              <Type :size="23" />
            </button>
            <button
              class="tb"
              :disabled="!viewRef"
              title="复制所选内容的 CFI"
              aria-label="复制所选 CFI"
              @click="onCopyCfi"
            >
              <Copy :size="23" />
            </button>
          </div>
          <div class="tb-center">
            <span class="topbar-title" :class="{ visible: toolbarVisible }">
              {{ bookInfo.title || "HReader" }}
            </span>
          </div>
          <div class="tb-right">
            <WindowControls class="no-drag" inline @close="onReadingClose" />
          </div>
        </header>
        <div class="top-hot-zone" @mouseenter="showToolbar(); showFooter()" />

        <div v-if="!viewRef && !loading" class="placeholder">
          <h1>HReader</h1>
          <p>{{ bookPath ? "正在准备书籍…" : "未指定要阅读的书籍" }}</p>
        </div>
        <div v-if="loading" class="placeholder"><p>正在加载书籍…</p></div>
        <div ref="host" class="view-host" />

        <div
          v-if="viewRef"
          class="page-indicator"
          :class="{ hidden: footerVisible }"
        >{{ pageText || percentLabel || "0.0%" }}</div>

        <transition name="tts-slide">
          <div v-if="ttsReminder && viewRef" class="tts-reminder">
            <span class="tts-reminder-text" :title="ttsReminderText">
              <span v-if="ttsReminderText" class="tts-reminder-snippet">
                「{{ ttsReminderText.slice(0, 10) }}{{ ttsReminderText.length > 10 ? "…" : "" }}」
              </span>
              <span v-else>{{ ttsSpeaking ? "朗读中" : "已记住位置" }}</span>
            </span>
            <button
              class="tb tb-back"
              title="回到朗读位置"
              aria-label="回到朗读位置"
              @click="resumeSpeak"
            >
              <RotateCcw :size="22" />
              <span class="tb-text">回到朗读位置</span>
            </button>
          </div>
        </transition>

        <div
          v-if="viewRef"
          ref="footerEl"
          class="reader-footer"
          :class="{ visible: footerVisible }"
        >
          <div class="footer-left">
            <button
              class="tb"
              title="上一章"
              aria-label="上一章"
              :disabled="!viewRef || !hasPrevSection()"
              @click="goToSection(-1)"
            >
              <ChevronsLeft :size="23" />
            </button>
            <button
              class="tb"
              title="上一页"
              aria-label="上一页"
              :disabled="!viewRef"
              @click="turnPage(false)"
            >
              <ChevronLeft :size="23" />
            </button>
          </div>
          <div class="footer-center">
            <span class="page-text">{{ pageText || percentLabel || "0.0%" }}</span>
            <input
              class="progress"
              type="range"
              min="0"
              max="1000"
              :value="Math.round(progress * 1000)"
              @input="onSeek"
            />
          </div>
          <div class="footer-right">
            <button
              class="tb"
              title="下一页"
              aria-label="下一页"
              :disabled="!viewRef"
              @click="turnPage(true)"
            >
              <ChevronRight :size="23" />
            </button>
            <button
              class="tb"
              title="下一章"
              aria-label="下一章"
              :disabled="!viewRef || !hasNextSection()"
              @click="goToSection(1)"
            >
              <ChevronsRight :size="23" />
            </button>
            <button
              class="tb"
              :class="{ active: ttsSpeaking }"
              :title="ttsSpeaking ? '暂停朗读' : '开始朗读'"
              :aria-label="ttsSpeaking ? '暂停朗读' : '开始朗读'"
              :disabled="!viewRef"
              @click="onTtsToggle"
            >
              <Pause v-if="ttsSpeaking" :size="23" />
              <Headphones v-else :size="23" />
            </button>
            <span class="footer-sep" />
          </div>
        </div>

        <transition name="tts-slide">
          <div v-if="stylePanelOpen && viewRef" class="style-panel" @click.stop>
            <div class="sp-head">
              <div class="sp-tabs">
                <button
                  class="sp-tab"
                  :class="{ active: styleTab === 'theme' }"
                  @click="styleTab = 'theme'"
                >主题</button>
                <button
                  class="sp-tab"
                  :class="{ active: styleTab === 'layout' }"
                  @click="styleTab = 'layout'"
                >排版</button>
              </div>
              <button class="sp-reset" title="恢复默认" @click="resetReaderStyle()">恢复默认</button>
            </div>

            <div v-if="styleTab === 'theme'" class="sp-body">
              <div class="sp-row">
                <span class="sp-label">模式</span>
                <div class="sp-seg">
                  <button class="sp-seg-btn" :class="{ active: readerStyle.themeMode === 'light' }" @click="setThemeMode('light')">白天</button>
                  <button class="sp-seg-btn" :class="{ active: readerStyle.themeMode === 'dark' }" @click="setThemeMode('dark')">夜间</button>
                  <button class="sp-seg-btn" :class="{ active: readerStyle.themeMode === 'system' }" @click="setThemeMode('system')">跟随</button>
                </div>
              </div>

              <div class="sp-row sp-row-themes">
                <span class="sp-label">主题</span>
                <div class="sp-themes">
                  <button
                    v-for="b in allThemes"
                    :key="b.id"
                    class="sp-theme-card"
                    :class="{ active: isThemeActive(b) }"
                    :style="{ background: resolvedDark ? b.darkBg : b.value, color: resolvedDark ? b.darkFg : b.fg }"
                    @click="applyBackground(b)"
                  >
                    <span class="sp-theme-aa">Aa</span>
                    <span class="sp-theme-name">{{ b.label }}</span>
                  </button>
                  <button class="sp-theme-card sp-theme-add" @click="openCustomEditor">
                    <span class="sp-theme-plus">＋</span>
                    <span class="sp-theme-name">自定义</span>
                  </button>
                </div>
              </div>

              <div v-if="customEditorOpen" class="sp-custom" @click.stop>
                <div class="sp-custom-head">
                  <span>自定义主题</span>
                  <button class="sp-custom-close" @click="customEditorOpen = false">×</button>
                </div>
                <label class="sp-custom-row">
                  <span>名称</span>
                  <input v-model="customDraft.name" class="sp-custom-input" maxlength="8" />
                </label>
                <label class="sp-custom-row">
                  <span>白天背景</span>
                  <input v-model="customDraft.value" type="color" class="sp-custom-color" />
                </label>
                <label class="sp-custom-row">
                  <span>白天文字</span>
                  <input v-model="customDraft.fg" type="color" class="sp-custom-color" />
                </label>
                <label class="sp-custom-row">
                  <span>夜间背景</span>
                  <input v-model="customDraft.darkBg" type="color" class="sp-custom-color" />
                </label>
                <label class="sp-custom-row">
                  <span>夜间文字</span>
                  <input v-model="customDraft.darkFg" type="color" class="sp-custom-color" />
                </label>
                <div class="sp-custom-actions">
                  <button v-if="customTheme" class="sp-custom-btn danger" @click="removeCustomTheme">删除</button>
                  <button class="sp-custom-btn" @click="customEditorOpen = false">取消</button>
                  <button class="sp-custom-btn primary" @click="saveCustomTheme">保存</button>
                </div>
              </div>
            </div>

            <div v-else class="sp-body">
              <div class="sp-row sp-row-fonts">
                <span class="sp-label">字体</span>
                <select
                  class="sp-select"
                  :value="currentFontValue"
                  :disabled="fontsLoading"
                  @change="onFontSelectChange"
                >
                  <option value="" disabled>{{ fontsLoading ? "读取中…" : currentFontLabel }}</option>
                  <optgroup label="常用">
                    <option v-for="f in BASE_FONTS" :key="f.label" :value="f.value">{{ f.label }}</option>
                  </optgroup>
                  <optgroup v-if="!fontsLoading && !systemFonts.length" label="系统字体">
                    <option value="" disabled>未检测到可用系统字体</option>
                  </optgroup>
                  <optgroup v-else label="系统字体">
                    <option v-for="f in systemFonts" :key="f.value" :value="f.value">{{ f.label }}</option>
                  </optgroup>
                </select>
              </div>
              <div class="sp-row">
                <span class="sp-label">字号</span>
                <div class="sp-seg">
                  <button class="sp-step" title="缩小字号" @click="stepFontSize(-1)">A−</button>
                  <span class="sp-value">{{ readerStyle.fontSize }}%</span>
                  <button class="sp-step" title="放大字号" @click="stepFontSize(1)">A+</button>
                </div>
              </div>

              <div class="sp-row">
                <span class="sp-label">行距</span>
                <div class="sp-seg">
                  <button
                    v-for="lh in LINE_HEIGHTS"
                    :key="lh.value"
                    class="sp-seg-btn"
                    :class="{ active: Math.abs(readerStyle.lineHeight - lh.value) < 0.01 }"
                    @click="setReaderStyle({ lineHeight: lh.value })"
                  >{{ lh.label }}</button>
                </div>
              </div>

              <div class="sp-row">
                <span class="sp-label">字重</span>
                <div class="sp-seg">
                  <button class="sp-seg-btn" :class="{ active: readerStyle.fontWeight <= 400 }" @click="setReaderStyle({ fontWeight: 400 })">常规</button>
                  <button class="sp-seg-btn" :class="{ active: readerStyle.fontWeight >= 500 }" @click="setReaderStyle({ fontWeight: 500 })">粗体</button>
                </div>
              </div>

              <div class="sp-row">
                <span class="sp-label">字间距</span>
                <div class="sp-seg">
                  <button
                    v-for="ls in LETTER_SPACINGS"
                    :key="ls.value"
                    class="sp-seg-btn sp-seg-sm"
                    :class="{ active: Math.abs(readerStyle.letterSpacing - ls.value) < 0.01 }"
                    @click="setReaderStyle({ letterSpacing: ls.value })"
                  >{{ ls.label }}</button>
                </div>
              </div>

              <div class="sp-row">
                <span class="sp-label">段间距</span>
                <div class="sp-seg">
                  <button
                    v-for="ps in PARA_SPACINGS"
                    :key="ps.value"
                    class="sp-seg-btn"
                    :class="{ active: Math.abs(readerStyle.paragraphSpacing - ps.value) < 0.01 }"
                    @click="setReaderStyle({ paragraphSpacing: ps.value })"
                  >{{ ps.label }}</button>
                </div>
              </div>

              <div class="sp-row">
                <span class="sp-label">缩进</span>
                <div class="sp-seg">
                  <button
                    v-for="ind in INDENTS"
                    :key="ind.value"
                    class="sp-seg-btn"
                    :class="{ active: readerStyle.textIndent === ind.value }"
                    @click="setReaderStyle({ textIndent: ind.value })"
                  >{{ ind.label }}</button>
                </div>
              </div>

              <div class="sp-row">
                <span class="sp-label">分栏</span>
                <div class="sp-seg">
                  <button
                    v-for="c in COLUMNS"
                    :key="c.value"
                    class="sp-seg-btn"
                    :class="{ active: readerStyle.columns === c.value }"
                    @click="setReaderStyle({ columns: c.value })"
                  >{{ c.label }}</button>
                </div>
              </div>

              <div class="sp-row">
                <span class="sp-label">上下边距</span>
                <div class="sp-seg">
                  <button
                    v-for="m in MARGIN_VERTICAL"
                    :key="m.value"
                    class="sp-seg-btn"
                    :class="{ active: readerStyle.marginTop === m.value }"
                    @click="setReaderStyle({ marginTop: m.value })"
                  >{{ m.label }}</button>
                </div>
              </div>

              <div class="sp-row">
                <span class="sp-label">左右边距</span>
                <div class="sp-seg">
                  <button
                    v-for="m in MARGIN_HORIZONTAL"
                    :key="m.value"
                    class="sp-seg-btn"
                    :class="{ active: readerStyle.marginLeft === m.value }"
                    @click="setReaderStyle({ marginLeft: m.value })"
                  >{{ m.label }}</button>
                </div>
              </div>
            </div>
          </div>
        </transition>

        <transition name="tts-slide">
          <div v-if="ttsPanelOpen && viewRef" class="tts-dock">
            <div
              class="tts-bar tts-bar-rate"
              :class="{ speaking: ttsPlaying }"
              @click.stop
            >
              <div class="tts-wave" title="朗读状态">
                <span v-for="i in 7" :key="i" class="wave-bar" />
              </div>
              <div class="tts-rate-row">
                <input
                  class="tts-rate-range"
                  type="range"
                  min="0"
                  max="6"
                  step="1"
                  :value="ttsRateIndex"
                  aria-label="朗读速度"
                  @input="onRateInput"
                />
                <div class="tts-ticks">
                  <span>慢</span>
                  <span>1.0</span>
                  <span>1.5</span>
                  <span>2.0</span>
                  <span>快</span>
                </div>
              </div>
            </div>
            <div class="tts-bar tts-bar-controls" @click.stop>
              <button
                class="tts-ctl"
                title="从上一段开始朗读"
                aria-label="从上一段开始朗读"
                @click="speakFromBlock(-1)"
              >
                <SkipBack :size="18" />
              </button>
              <button
                class="tts-play"
                :class="{ playing: ttsPlaying }"
                :title="ttsPlaying ? '暂停朗读' : '继续朗读'"
                :aria-label="ttsPlaying ? '暂停朗读' : '继续朗读'"
                @click="ttsSpeaking ? pauseSpeak() : startSpeak()"
              >
                <Pause v-if="ttsSpeaking" :size="18" />
                <Play v-else :size="18" />
              </button>
              <button
                class="tts-ctl"
                title="从下一段开始朗读"
                aria-label="从下一段开始朗读"
                @click="speakFromBlock(1)"
              >
                <SkipForward :size="18" />
              </button>
              <button
                class="tts-ctl"
                title="停止朗读"
                aria-label="停止朗读"
                @click="stopSpeak()"
              >
                <Square :size="16" />
              </button>
              <button
                class="tts-voice"
                :class="{ active: ttsVoiceOpen }"
                :title="`声音：${ttsVoiceLabel}`"
                :aria-label="`声音：${ttsVoiceLabel}`"
                @click="ttsVoiceOpen = !ttsVoiceOpen"
              >
                <Volume2 :size="18" />
              </button>
              <button
                v-if="ttsError"
                class="tts-error-btn"
                title="查看提示"
                @click.stop="ttsErrorOpen = !ttsErrorOpen"
              >
                <TriangleAlert :size="16" />
              </button>
              <span
                v-else-if="ttsSpeaking && ttsCurrentText"
                class="tts-current"
                :title="ttsCurrentText"
              >
                <span v-if="ttsProgress.total" class="tts-count">
                  {{ ttsProgress.done }}/{{ ttsProgress.total }}
                </span>
                {{ ttsCurrentText }}
              </span>
            </div>
            <transition name="tts-tip">
              <div
                v-if="ttsError && ttsErrorOpen"
                class="tts-error-tip"
                @click.stop="ttsErrorOpen = false"
                @mouseleave="ttsErrorOpen = false"
              >
                {{ ttsError }}
              </div>
            </transition>
            <div v-if="ttsVoiceOpen" class="tts-voice-panel" @click.stop>
              <button
                v-for="v in ttsVoicesList"
                :key="v.short"
                class="tts-voice-item"
                :class="{ active: v.short === ttsVoice }"
                @click="ttsVoice = v.short; onVoiceChange(); ttsVoiceOpen = false"
              >
                {{ v.label }}
              </button>
            </div>
          </div>
        </transition>

        <button
          v-if="viewRef && (ttsPanelOpen || ttsSpeaking)"
          class="tts-fab"
          :class="{ speaking: ttsPlaying, paused: !ttsPlaying }"
          :title="ttsPanelOpen ? '收起朗读控制' : '朗读'"
          :aria-label="ttsPanelOpen ? '收起朗读控制' : '朗读'"
          @click="ttsVoiceOpen = false; ttsPanelOpen = !ttsPanelOpen"
        >
          <span class="fab-wave" aria-hidden="true">
            <span v-for="i in 4" :key="i" class="wave-bar" />
          </span>
        </button>
      </main>

      <div v-if="error" class="error-toast">{{ error }}</div>
    </div>
  </div>
</template>

<style scoped>
.app {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: var(--ui-bg, #f2f1ed);
  color: var(--ui-fg, #222);
  font-family: "Segoe UI", "Microsoft YaHei", Inter, Arial, sans-serif;
  transition: background 0.2s ease, color 0.2s ease;
}
.app.dark {
  color-scheme: dark;
}
.topbar-corner {
  position: absolute;
  top: 10px;
  left: 12px;
  z-index: 780;
  max-width: 44%;
  font-size: 16px;
  font-weight: 700;
  color: var(--ui-fg-muted, #6f6f6f);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: none;
  cursor: default;
  pointer-events: auto;
  transition: opacity 0.18s ease, color 0.2s ease;
}
.topbar-corner.hidden {
  opacity: 0;
  pointer-events: none;
}
.topbar-title {
  max-width: 100%;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 0.01em;
  color: var(--ui-fg-strong, #2b2b2b);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
}
.top-hot-zone {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 14px;
  z-index: 850;
}
.toolbar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 900;
  display: grid;
  grid-template-columns: minmax(0, auto) minmax(0, 1fr) minmax(0, auto);
  align-items: center;
  gap: 12px;
  height: 52px;
  box-sizing: border-box;
  padding: 0 10px;
  background: transparent;
  border-bottom: none;
  pointer-events: none;
  user-select: none;
  opacity: 0;
  transform: translateY(-100%);
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.toolbar.visible {
  opacity: 1;
  transform: translateY(0);
  pointer-events: none;
}
.toolbar.visible .tb-left,
.toolbar.visible .tb-center,
.toolbar.visible .tb-right {
  pointer-events: auto;
}
.tb-left {
  grid-column: 1;
  justify-self: start;
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}
.tb-center {
  grid-column: 2;
  justify-self: stretch;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  pointer-events: none;
}
.tb-right {
  grid-column: 3;
  justify-self: end;
  display: flex;
  align-items: center;
}
.drag-handle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 40px;
  padding: 0 12px;
  border-radius: 10px;
  font-size: 16px;
  font-weight: 600;
  color: var(--ui-fg, #3a3a3a);
  cursor: grab;
}
.drag-handle:hover {
  background: var(--ui-hover, rgba(0, 0, 0, 0.05));
}
.tb {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 40px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--ui-fg, #3a3a3a);
  font-weight: 700;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.tb:hover:not(:disabled) {
  background: var(--ui-hover, #eceded);
}
.tb:disabled {
  opacity: 0.35;
  cursor: default;
}
.tb.active {
  background: var(--ui-active-bg, #e7effd);
  border-color: var(--ui-active-border, #c3d5f6);
  color: var(--ui-active-fg, #2f6feb);
}
.tb.active:hover:not(:disabled) {
  background: var(--ui-active-bg, #dce7fc);
}
.progress {
  flex: 1;
  min-width: 0;
  height: 30px;
  margin: 0;
  padding: 0;
  box-sizing: border-box;
  background: transparent;
  cursor: pointer;
  accent-color: var(--ui-fg-strong, #1a1a1a);
}
.btn {
  padding: 6px 12px;
  border: 1px solid #cfccc2;
  background: #faf9f6;
  border-radius: 6px;
  cursor: pointer;
  font-size: 13px;
  color: #333;
}
.btn:hover:not(:disabled) {
  background: #f0eee8;
}
.btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.btn.primary {
  background: #2f6feb;
  border-color: #2f6feb;
  color: #fff;
}
.btn.primary:hover {
  background: #255dc9;
}
.btn.icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 6px;
  width: 30px;
  height: 30px;
  line-height: 1;
}
.btn.ghost {
  background: transparent;
}
.btn.ghost.active {
  background: #e8effd;
  border-color: #b7c9f2;
  color: #2f6feb;
}
.body {
  flex: 1;
  display: flex;
  position: relative;
  min-height: 0;
}
.sidebar {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 890;
  width: 288px;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--ui-panel, #fff);
  border-right: 1px solid var(--ui-border, #eceae2);
  box-shadow: 6px 0 24px rgba(60, 52, 36, 0.14);
  overflow: hidden;
  box-sizing: border-box;
  transform: translateX(-100%);
  opacity: 0;
  pointer-events: none;
  transition:
    transform 0.26s cubic-bezier(0.22, 0.61, 0.36, 1),
    opacity 0.2s ease,
    background 0.2s ease;
}
.sidebar.open {
  transform: translateX(0);
  opacity: 1;
  pointer-events: auto;
}
.sb-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 52px 16px 14px;
  border-bottom: 1px solid var(--ui-border, #f2f0e9);
}
.sb-cover {
  flex: 0 0 44px;
  width: 44px;
  height: 60px;
  border-radius: 6px;
  overflow: hidden;
  background: #f0ede5;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
}
.sb-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.sb-meta {
  min-width: 0;
}
.sb-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ui-fg-strong, #22201c);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.sb-author {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--ui-fg-muted, #8c8779);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sb-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 18px 6px;
}
.sb-tools-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.18em;
  color: var(--ui-fg-muted, #a09a8b);
}
.sb-tools-count {
  font-size: 11px;
  color: var(--ui-fg-muted, #b3ad9e);
}
.toc {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 4px 10px 20px;
  scrollbar-width: thin;
}
.toc::-webkit-scrollbar {
  width: 6px;
}
.toc::-webkit-scrollbar-thumb {
  background: #e3e0d6;
  border-radius: 3px;
}
.toc ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
.toc-item {
  display: flex;
  align-items: baseline;
  gap: 7px;
  padding: 8px 10px;
  margin-left: calc(var(--depth, 0) * 14px);
  font-size: 13px;
  line-height: 1.45;
  border-radius: 7px;
  cursor: pointer;
  color: var(--ui-fg, #514c43);
  transition: background 0.15s ease, color 0.15s ease;
}
.toc-dot {
  flex: 0 0 4px;
  width: 4px;
  height: 4px;
  margin-top: 2px;
  border-radius: 50%;
  background: var(--ui-fg-muted, #d8d4c8);
  opacity: 0.6;
}
.toc-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.toc-item.d0 {
  font-weight: 600;
  color: var(--ui-fg-strong, #2b2823);
}
.toc-item.d0 .toc-dot {
  background: var(--ui-fg-muted, #c9c4b4);
}
.toc-item:hover {
  background: var(--ui-hover, #f6f4ec);
}
.toc-item.active {
  background: var(--ui-active-bg, #f1efe6);
  color: var(--ui-active-fg, #7a5a1e);
  font-weight: 600;
}
.toc-item.active .toc-dot {
  background: var(--ui-active-fg, #c79a3b);
  box-shadow: 0 0 0 2px rgba(199, 154, 59, 0.16);
}
.toc-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  padding: 18px;
  font-size: 12px;
  color: var(--ui-fg-muted, #a8a294);
}
.viewer {
  flex: 1;
  position: relative;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--ui-bg, #fbfaf6);
  transition: background 0.2s ease;
}
.view-host {
  flex: 1;
  position: relative;
  min-height: 0;
  padding-top: 0;
  box-sizing: border-box;
  background: var(--hreader-page-bg, transparent);
  transition: background 0.15s ease;
}
.placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--ui-fg-muted, #555);
  z-index: 1;
  pointer-events: none;
}
.placeholder button {
  pointer-events: auto;
}
.placeholder h1 {
  margin: 0;
  font-size: 26px;
  color: var(--ui-fg-strong, #333);
}
.reader-footer {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 900;
  display: grid;
  grid-template-columns: minmax(0, auto) minmax(0, 1fr) minmax(0, auto);
  align-items: center;
  gap: 12px;
  height: 42px;
  box-sizing: border-box;
  padding: 0 10px;
  background: transparent;
  border-top: none;
  pointer-events: none;
  opacity: 0;
  transform: translateY(100%);
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.reader-footer.visible {
  transform: translateY(0);
  opacity: 1;
  pointer-events: none;
}
.reader-footer.visible .footer-left,
.reader-footer.visible .footer-center,
.reader-footer.visible .footer-right {
  pointer-events: auto;
}
.footer-left {
  grid-column: 1;
  justify-self: start;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.footer-center {
  grid-column: 2;
  justify-self: stretch;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.footer-right {
  grid-column: 3;
  justify-self: end;
  display: flex;
  align-items: center;
  gap: 2px;
}
.page-indicator {
  position: absolute;
  right: 40px;
  bottom: 8px;
  z-index: 20;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--ui-pill, rgba(251, 250, 246, 0.85));
  font-size: 14px;
  font-weight: 700;
  color: var(--ui-fg, #333);
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  user-select: none;
  pointer-events: none;
  opacity: 1;
  transition: opacity 0.2s ease, background 0.2s ease, color 0.2s ease;
}
.page-indicator.hidden {
  opacity: 0;
}
.page-text {
  flex: 0 0 auto;
  min-width: 64px;
  padding: 0 4px;
  font-size: 15px;
  font-weight: 700;
  color: var(--ui-fg, #3a3a3a);
  text-align: center;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.error-toast {
  position: fixed;
  left: 50%;
  bottom: 64px;
  transform: translateX(-50%);
  max-width: 80%;
  padding: 8px 14px;
  border-radius: 8px;
  background: rgba(192, 57, 43, 0.95);
  color: #fff;
  font-size: 12px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
  z-index: 1000;
}
.tip {
  color: #2f6feb;
  font-size: 12px;
  word-break: break-all;
}
.footer-sep {
  width: 1px;
  height: 22px;
  background: var(--ui-sep, #e2e0d8);
  margin: 0 4px;
}
.tts-reminder {
  position: absolute;
  top: 54px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 865;
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: min(420px, calc(100% - 32px));
  box-sizing: border-box;
  padding: 5px 6px 5px 12px;
  border: 1px solid var(--ui-border, #cfe0d0);
  border-radius: 999px;
  background: var(--ui-panel, rgba(237, 246, 238, 0.96));
  backdrop-filter: blur(8px);
  box-shadow: 0 4px 14px var(--ui-shadow, rgba(0, 0, 0, 0.1));
}
.tts-reminder-text {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 12px;
  color: var(--ui-fg, #3a6b46);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tts-reminder-snippet {
  color: var(--ui-fg-muted, #5a7a62);
}
.tb-back {
  width: auto;
  gap: 4px;
  padding: 0 8px;
  border-color: var(--ui-border, #bfd8c1);
  background: var(--ui-input-bg, #fff);
  color: var(--ui-active-fg, #2f7a3f);
  font-weight: 700;
  white-space: nowrap;
}
.tb-back:hover:not(:disabled) {
  background: var(--ui-hover, #e2f1e3);
}
.tb-text {
  font-size: 14px;
  font-weight: 700;
  line-height: 1;
}
.style-panel {
  position: absolute;
  top: 58px;
  left: 12px;
  z-index: 890;
  width: 316px;
  max-height: calc(100vh - 82px);
  overflow-y: auto;
  box-sizing: border-box;
  padding: 12px 14px 14px;
  border-radius: 14px;
  background: var(--ui-panel, rgba(250, 250, 248, 0.97));
  backdrop-filter: blur(12px);
  box-shadow: 0 8px 28px var(--ui-shadow, rgba(0, 0, 0, 0.16)), 0 1px 2px rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  gap: 10px;
  user-select: none;
  transition: background 0.2s ease;
}
.sp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.sp-tabs {
  display: flex;
  gap: 4px;
  padding: 3px;
  border-radius: 9px;
  background: var(--ui-hover, rgba(0, 0, 0, 0.05));
}
.sp-tab {
  padding: 4px 14px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ui-fg-muted, #6b675d);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}
.sp-tab:hover {
  color: var(--ui-fg, #3a3a3a);
}
.sp-tab.active {
  background: var(--ui-active-bg, #e7effd);
  color: var(--ui-active-fg, #2f6feb);
}
.sp-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sp-reset {
  padding: 3px 9px;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 7px;
  background: transparent;
  color: var(--ui-fg-muted, #6b675d);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.sp-reset:hover {
  background: var(--ui-hover, #f0eee8);
  color: var(--ui-fg, #3a3a3a);
}
.sp-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.sp-label {
  flex: 0 0 40px;
  font-size: 13px;
  font-weight: 700;
  color: var(--ui-fg-muted, #5a564c);
}
.sp-step {
  width: 44px;
  height: 32px;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 8px;
  background: var(--ui-input-bg, #fff);
  color: var(--ui-panel-fg, #2b2b2b);
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.15s ease;
}
.sp-step:hover {
  background: var(--ui-hover, #f1f0ec);
}
.sp-value {
  flex: 1;
  text-align: center;
  font-size: 14px;
  font-weight: 700;
  color: var(--ui-panel-fg, #2b2b2b);
  font-variant-numeric: tabular-nums;
}
.sp-seg {
  flex: 1;
  display: flex;
  gap: 4px;
}
.sp-seg-btn {
  flex: 1;
  height: 32px;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 8px;
  background: var(--ui-input-bg, #fff);
  color: var(--ui-fg, #3a3a3a);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.sp-seg-btn:hover {
  background: var(--ui-hover, #f1f0ec);
}
.sp-seg-btn.active {
  border-color: var(--ui-active-border, #2f6feb);
  background: var(--ui-active-bg, #e7effd);
  color: var(--ui-active-fg, #2f6feb);
}
.sp-seg-sm {
  padding: 0 2px;
  font-size: 12px;
  font-weight: 600;
}
.sp-row-fonts {
  align-items: center;
}
.sp-select {
  flex: 1;
  min-width: 0;
  height: 34px;
  padding: 0 28px 0 10px;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 8px;
  background: var(--ui-input-bg, #fff);
  color: var(--ui-fg, #3a3a3a);
  font-size: 13px;
  appearance: none;
  background-image: linear-gradient(45deg, transparent 50%, var(--ui-fg-muted, #999) 50%), linear-gradient(135deg, var(--ui-fg-muted, #999) 50%, transparent 50%);
  background-position: calc(100% - 16px) 50%, calc(100% - 11px) 50%;
  background-size: 5px 5px, 5px 5px;
  background-repeat: no-repeat;
  cursor: pointer;
}
.sp-select:focus {
  outline: none;
  border-color: var(--ui-active-border, #2f6feb);
}
.sp-select:disabled {
  opacity: 0.65;
  cursor: default;
}
.sp-row-themes {
  align-items: flex-start;
}
.sp-themes {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.sp-theme-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 62px;
  padding: 0;
  border: 1px solid rgba(0, 0, 0, 0.1);
  border-radius: 10px;
  cursor: pointer;
  transition: transform 0.12s ease, box-shadow 0.12s ease;
}
.sp-theme-card:hover {
  transform: translateY(-1px);
}
.sp-theme-card.active {
  box-shadow: 0 0 0 2px var(--ui-panel, #fff), 0 0 0 4px var(--ui-active-fg, #2f6feb);
}
.sp-theme-add {
  border-style: dashed;
  border-color: var(--ui-border, #dcdad2);
  background: transparent;
  color: var(--ui-fg-muted, #6b675d);
}
.sp-theme-add:hover {
  border-color: var(--ui-active-fg, #2f6feb);
  color: var(--ui-active-fg, #2f6feb);
}
.sp-theme-plus {
  font-size: 20px;
  line-height: 1;
}
.sp-custom {
  padding: 10px;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sp-custom-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 700;
  color: var(--ui-panel-fg, #2b2b2b);
}
.sp-custom-close {
  border: none;
  background: transparent;
  color: var(--ui-fg-muted, #6b675d);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.sp-custom-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  color: var(--ui-fg-muted, #6b675d);
}
.sp-custom-input {
  width: 116px;
  padding: 4px 8px;
  box-sizing: border-box;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 7px;
  background: var(--ui-input-bg, #fff);
  color: var(--ui-fg, #3a3a3a);
  font-size: 12px;
  text-align: right;
  outline: none;
}
.sp-custom-color {
  width: 116px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 7px;
  background: transparent;
  cursor: pointer;
}
.sp-custom-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 2px;
}
.sp-custom-btn {
  padding: 4px 12px;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 7px;
  background: transparent;
  color: var(--ui-fg, #3a3a3a);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.sp-custom-btn:hover {
  background: var(--ui-hover, rgba(0, 0, 0, 0.05));
}
.sp-custom-btn.primary {
  border-color: var(--ui-active-fg, #2f6feb);
  background: var(--ui-active-fg, #2f6feb);
  color: #fff;
}
.sp-custom-btn.danger {
  margin-right: auto;
  border-color: #d9534f;
  color: #d9534f;
}
.sp-custom-btn.danger:hover {
  background: rgba(217, 83, 79, 0.1);
}
.sp-theme-aa {
  font-size: 17px;
  font-weight: 600;
  line-height: 1;
}
.sp-theme-name {
  font-size: 11px;
  line-height: 1;
  opacity: 0.85;
}
.tts-dock {
  position: absolute;
  right: 16px;
  bottom: 105px;
  z-index: 870;
  width: 340px;
  max-width: calc(100% - 32px);
  box-sizing: border-box;
  padding: 10px 12px 12px;
  border-radius: 14px;
  background: var(--ui-panel, rgba(232, 232, 230, 0.97));
  backdrop-filter: blur(12px);
  border: 1px solid var(--ui-border, transparent);
  box-shadow: 0 6px 24px var(--ui-shadow, rgba(0, 0, 0, 0.16)), 0 1px 2px rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tts-bar {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 0 12px;
  border-radius: 10px;
  background: var(--ui-input-bg, #fff);
  box-sizing: border-box;
}
.tts-wave {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: var(--ui-hover, #f1f1ef);
}
.wave-bar {
  width: 2px;
  height: 14px;
  border-radius: 1px;
  background: var(--ui-fg, #4b4b4b);
  transform-origin: center;
}
.tts-bar-rate.speaking .wave-bar {
  animation: tts-wave 0.9s ease-in-out infinite;
}
.tts-bar-rate.speaking .wave-bar:nth-child(2) {
  animation-duration: 0.62s;
  animation-delay: -0.1s;
}
.tts-bar-rate.speaking .wave-bar:nth-child(3) {
  animation-duration: 1.14s;
  animation-delay: -0.28s;
}
.tts-bar-rate.speaking .wave-bar:nth-child(4) {
  animation-duration: 0.7s;
  animation-delay: -0.42s;
}
.tts-bar-rate.speaking .wave-bar:nth-child(5) {
  animation-duration: 1.02s;
  animation-delay: -0.18s;
}
.tts-bar-rate.speaking .wave-bar:nth-child(6) {
  animation-duration: 0.84s;
  animation-delay: -0.34s;
}
.tts-bar-rate.speaking .wave-bar:nth-child(7) {
  animation-duration: 1.2s;
  animation-delay: -0.06s;
}
.tts-rate-row {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.tts-rate-range {
  width: 100%;
  height: 22px;
  margin: 0;
  padding: 0 9px;
  box-sizing: border-box;
  background: transparent;
  cursor: pointer;
  accent-color: var(--ui-fg-strong, #1a1a1a);
}
.tts-ticks {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 9px;
  font-size: 11px;
  color: var(--ui-fg-muted, #6d6d6d);
  font-variant-numeric: tabular-nums;
}
.tts-bar-controls {
  justify-content: center;
  gap: 8px;
  padding-right: 8px;
}
.tts-ctl,
.tts-play,
.tts-voice {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--ui-fg, #2a2a2a);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, transform 0.15s ease;
}
.tts-ctl {
  width: 34px;
  height: 34px;
  border-radius: 8px;
}
.tts-ctl:hover {
  background: var(--ui-hover, #f0f0ed);
}
.tts-play {
  width: 40px;
  height: 40px;
  margin: 0 8px;
  border-radius: 50%;
  background: #1d6ff2;
  color: #fff;
  box-shadow: 0 2px 6px rgba(29, 111, 242, 0.35);
}
.tts-play:hover {
  background: #1660d8;
}
.tts-play:active {
  transform: scale(0.94);
}
.tts-voice {
  width: 38px;
  height: 34px;
  margin-left: 4px;
  border-radius: 8px;
}
.tts-voice:hover {
  background: var(--ui-hover, #f0f0ed);
}
.tts-voice.active {
  background: var(--ui-active-bg, #e4eefd);
  color: var(--ui-active-fg, #1d6ff2);
}
.tts-voice-panel {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 240px;
  padding: 6px;
  border-radius: 10px;
  background: var(--ui-input-bg, #fff);
  overflow-y: auto;
}
.tts-voice-item {
  padding: 7px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ui-fg, #333);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}
.tts-voice-item:hover {
  background: var(--ui-hover, #f2f2ef);
}
.tts-voice-item.active {
  background: var(--ui-active-bg, #e4eefd);
  color: var(--ui-active-fg, #1d6ff2);
}
.tts-fab {
  position: absolute;
  right: 20px;
  bottom: 50px;
  z-index: 880;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border: none;
  border-radius: 50%;
  background: linear-gradient(160deg, #23b591 0%, #16a2af 100%);
  color: #fff;
  cursor: pointer;
  box-shadow: 0 4px 12px rgba(22, 162, 175, 0.35);
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}
.tts-fab:hover {
  transform: translateY(-1px);
  box-shadow: 0 6px 16px rgba(22, 162, 175, 0.42);
}
.tts-fab:active {
  transform: scale(0.95);
}
.tts-fab.speaking {
  animation: tts-fab-pulse 1.8s ease-in-out infinite;
}
.tts-fab.paused {
  background: linear-gradient(160deg, #7fc9b6 0%, #6fb9be 100%);
}
.fab-wave {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 26px;
  height: 26px;
}
.fab-wave .wave-bar {
  width: 3px;
  height: 18px;
  border-radius: 2px;
  background: #fff;
  transform-origin: center;
}
.tts-fab.speaking .fab-wave .wave-bar {
  animation: tts-wave 0.85s ease-in-out infinite;
}
.tts-fab.speaking .fab-wave .wave-bar:nth-child(2) {
  animation-duration: 0.6s;
  animation-delay: -0.12s;
}
.tts-fab.speaking .fab-wave .wave-bar:nth-child(3) {
  animation-duration: 1.05s;
  animation-delay: -0.3s;
}
.tts-fab.speaking .fab-wave .wave-bar:nth-child(4) {
  animation-duration: 0.72s;
  animation-delay: -0.2s;
}
@keyframes tts-fab-pulse {
  0%,
  100% {
    box-shadow: 0 4px 12px rgba(22, 162, 175, 0.35), 0 0 0 0 rgba(35, 181, 145, 0.45);
  }
  50% {
    box-shadow: 0 4px 12px rgba(22, 162, 175, 0.35), 0 0 0 9px rgba(35, 181, 145, 0);
  }
}
@keyframes tts-wave {
  0%,
  100% {
    transform: scaleY(0.4);
  }
  50% {
    transform: scaleY(1);
  }
}
.tts-error-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 8px;
  background: #fdecea;
  color: #c0392b;
  cursor: pointer;
}
.tts-error-btn:hover {
  background: #fadbd8;
}
.tts-error-tip {
  position: absolute;
  right: 0;
  bottom: calc(100% + 8px);
  max-width: 260px;
  padding: 8px 12px;
  border-radius: 8px;
  background: #c0392b;
  color: #fff;
  font-size: 12px;
  line-height: 1.5;
  white-space: normal;
  word-break: break-word;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
  z-index: 30;
  cursor: pointer;
}
.tts-tip-enter-active,
.tts-tip-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}
.tts-tip-enter-from,
.tts-tip-leave-to {
  opacity: 0;
  transform: translateY(4px);
}
.tts-current {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12px;
  color: #2f6feb;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  animation: tts-pulse 1.6s ease-in-out infinite;
}
.tts-count {
  margin-right: 6px;
  padding: 1px 5px;
  border-radius: 6px;
  background: #e7effd;
  color: #3a6bc4;
  font-size: 11px;
}
@keyframes tts-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.55;
  }
}
.tts-slide-enter-active,
.tts-slide-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}
.tts-slide-enter-from,
.tts-slide-leave-to {
  opacity: 0;
}
.tts-slide-enter-from.tts-reminder,
.tts-slide-leave-to.tts-reminder {
  transform: translateX(-50%) translateY(-6px);
}
</style>
