﻿<script setup lang="ts">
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
  Volume2,
} from "lucide-vue-next";
import WindowControls from "./components/WindowControls.vue";
import { useTts } from "./core/useTts";
import { rendererDocuments } from "./core/reader";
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
  if (!showSidebar.value) return;
  const target = e?.target as Node | null;
  if (target && sidebarEl.value?.contains(target)) return;
  const path = e?.composedPath?.() ?? [];
  if (path.some((n) => n instanceof Element && n.classList.contains("tb"))) return;
  showSidebar.value = false;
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
  <div class="app">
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

      <main ref="viewerEl" class="viewer" @pointerdown="onReaderPointerDown">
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
          v-if="viewRef && ttsPanelOpen"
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
  background: #f2f1ed;
  color: #222;
  font-family: "Segoe UI", "Microsoft YaHei", Inter, Arial, sans-serif;
}
.topbar-corner {
  position: absolute;
  top: 10px;
  left: 12px;
  z-index: 780;
  max-width: 44%;
  font-size: 16px;
  font-weight: 700;
  color: #6f6f6f;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: none;
  cursor: default;
  pointer-events: auto;
  transition: opacity 0.18s ease;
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
  color: #2b2b2b;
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
  color: #3a3a3a;
  cursor: grab;
}
.drag-handle:hover {
  background: rgba(0, 0, 0, 0.05);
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
  color: #3a3a3a;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.tb:hover:not(:disabled) {
  background: #eceded;
}
.tb:disabled {
  opacity: 0.35;
  cursor: default;
}
.tb.active {
  background: #e7effd;
  border-color: #c3d5f6;
  color: #2f6feb;
}
.tb.active:hover:not(:disabled) {
  background: #dce7fc;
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
  accent-color: #1a1a1a;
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
  background: #fff;
  border-right: 1px solid #eceae2;
  box-shadow: 6px 0 24px rgba(60, 52, 36, 0.14);
  overflow: hidden;
  box-sizing: border-box;
  transform: translateX(-100%);
  opacity: 0;
  pointer-events: none;
  transition:
    transform 0.26s cubic-bezier(0.22, 0.61, 0.36, 1),
    opacity 0.2s ease;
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
  border-bottom: 1px solid #f2f0e9;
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
  color: #22201c;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.sb-author {
  margin: 4px 0 0;
  font-size: 12px;
  color: #8c8779;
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
  color: #a09a8b;
}
.sb-tools-count {
  font-size: 11px;
  color: #b3ad9e;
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
  color: #514c43;
  transition: background 0.15s ease, color 0.15s ease;
}
.toc-dot {
  flex: 0 0 4px;
  width: 4px;
  height: 4px;
  margin-top: 2px;
  border-radius: 50%;
  background: #d8d4c8;
}
.toc-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.toc-item.d0 {
  font-weight: 600;
  color: #2b2823;
}
.toc-item.d0 .toc-dot {
  background: #c9c4b4;
}
.toc-item:hover {
  background: #f6f4ec;
}
.toc-item.active {
  background: #f1efe6;
  color: #7a5a1e;
  font-weight: 600;
}
.toc-item.active .toc-dot {
  background: #c79a3b;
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
  color: #a8a294;
}
.viewer {
  flex: 1;
  position: relative;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fbfaf6;
}
.view-host {
  flex: 1;
  position: relative;
  min-height: 0;
  padding-top: 0;
  box-sizing: border-box;
  background: #fbfaf6;
}
.placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: #555;
  z-index: 1;
  pointer-events: none;
}
.placeholder button {
  pointer-events: auto;
}
.placeholder h1 {
  margin: 0;
  font-size: 26px;
  color: #333;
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
  background: rgba(251, 250, 246, 0.85);
  font-size: 14px;
  font-weight: 700;
  color: #333;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  user-select: none;
  pointer-events: none;
  opacity: 1;
  transition: opacity 0.2s ease;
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
  color: #3a3a3a;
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
  background: #e2e0d8;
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
  border: 1px solid #cfe0d0;
  border-radius: 999px;
  background: rgba(237, 246, 238, 0.96);
  backdrop-filter: blur(8px);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.1);
}
.tts-reminder-text {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 12px;
  color: #3a6b46;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tts-reminder-snippet {
  color: #5a7a62;
}
.tb-back {
  width: auto;
  gap: 4px;
  padding: 0 8px;
  border-color: #bfd8c1;
  background: #fff;
  color: #2f7a3f;
  font-weight: 700;
  white-space: nowrap;
}
.tb-back:hover:not(:disabled) {
  background: #e2f1e3;
}
.tb-text {
  font-size: 14px;
  font-weight: 700;
  line-height: 1;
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
  background: rgba(232, 232, 230, 0.97);
  backdrop-filter: blur(12px);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.16), 0 1px 2px rgba(0, 0, 0, 0.08);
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
  background: #fff;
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
  background: #f1f1ef;
}
.wave-bar {
  width: 2px;
  height: 14px;
  border-radius: 1px;
  background: #4b4b4b;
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
  accent-color: #1a1a1a;
}
.tts-ticks {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 9px;
  font-size: 11px;
  color: #6d6d6d;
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
  color: #2a2a2a;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, transform 0.15s ease;
}
.tts-ctl {
  width: 34px;
  height: 34px;
  border-radius: 8px;
}
.tts-ctl:hover {
  background: #f0f0ed;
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
  background: #f0f0ed;
}
.tts-voice.active {
  background: #e4eefd;
  color: #1d6ff2;
}
.tts-voice-panel {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 240px;
  padding: 6px;
  border-radius: 10px;
  background: #fff;
  overflow-y: auto;
}
.tts-voice-item {
  padding: 7px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: #333;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}
.tts-voice-item:hover {
  background: #f2f2ef;
}
.tts-voice-item.active {
  background: #e4eefd;
  color: #1d6ff2;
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