<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  FolderOpen,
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
import type { TocItem } from "./reader";
import { useTts } from "./useTts";
import {
  bookInfo,
  chapterLabel,
  closeBook,
  copyCfiOfSelection,
  error,
  goToFraction,
  goToHref,
  loading,
  lastPath,
  pickAndOpen,
  percentLabel,
  progress,
  reopenLast,
  scrollMode,
  setScrollMode,
  toc,
  turnPage,
  viewRef,
  goToSection,
  hasNextSection,
  hasPrevSection,
  pagePair,
} from "./useReader";

const host = ref<HTMLElement | null>(null);
const showSidebar = ref(true);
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
let hideTimer: ReturnType<typeof setTimeout> | null = null;

const HOT_ZONE = 56;
const TOOL_ZONE = 220;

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
  if (!toolbarVisible.value) {
    if (nearViewerTop(e.clientX, e.clientY)) showToolbar();
    else scheduleHideToolbar();
    return;
  }
  const target = e.target as Node | null;
  const inButtons =
    toolbarEl.value?.querySelector(".tb-group")?.contains(target) === true ||
    toolbarEl.value?.querySelector(".window-controls")?.contains(target) === true;
  const rect = viewerEl.value?.getBoundingClientRect();
  const nearLeftOrRight =
    !!rect &&
    e.clientY >= rect.top - 6 &&
    e.clientY <= rect.top + HOT_ZONE &&
    ((e.clientX >= rect.left && e.clientX <= rect.left + TOOL_ZONE) ||
      (e.clientX >= rect.right - TOOL_ZONE && e.clientX <= rect.right));
  if (inButtons || nearLeftOrRight) {
    showToolbar();
    return;
  }
  scheduleHideToolbar();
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
}

const listeningDocs = new Set<Document>();

function bindReaderEvents(doc: Document | null) {
  if (!doc || listeningDocs.has(doc)) return;
  listeningDocs.add(doc);
  doc.addEventListener("mousemove", onReaderMouseMove);
  doc.addEventListener("mouseleave", scheduleHideToolbar);
}

function unbindReaderEvents() {
  for (const doc of listeningDocs) {
    doc.removeEventListener("mousemove", onReaderMouseMove);
    doc.removeEventListener("mouseleave", scheduleHideToolbar);
  }
  listeningDocs.clear();
}

let readerWatchTimer: ReturnType<typeof setInterval> | null = null;

function watchReaderDocs() {
  if (readerWatchTimer) return;
  readerWatchTimer = setInterval(() => {
    if (!host.value) return;
    const docs: Document[] = [];
    const frames = host.value.querySelectorAll("iframe");
    frames.forEach((f) => {
      try {
        if (f.contentDocument) docs.push(f.contentDocument);
      } catch {
        /* 跨域时忽略 */
      }
    });
    const current = document.elementFromPoint(lastMouseX, lastMouseY);
    const doc = current?.ownerDocument;
    if (doc && doc !== document) docs.push(doc);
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

const tocEntries = computed(() => {
  const out: { item: TocItem; depth: number }[] = [];
  const walk = (items: TocItem[], depth: number) => {
    for (const item of items) {
      out.push({ item, depth });
      if (item.subitems?.length) walk(item.subitems, depth + 1);
    }
  };
  walk(toc.value, 0);
  return out;
});

function handleKey(e: KeyboardEvent) {
  if (!viewRef.value) return;
  if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "PageDown" || e.key === " ") {
    e.preventDefault();
    turnPage(true);
  } else if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "PageUp") {
    e.preventDefault();
    turnPage(false);
  }
}

async function openDialog() {
  if (host.value) await pickAndOpen(host.value);
}

async function reopenLastBook() {
  if (host.value) await reopenLast(host.value);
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

function itemLabel(item: TocItem) {
  return (item.label ?? "").trim() || "(无标题)";
}

const pageText = ref("");
let pageTicker: ReturnType<typeof setInterval> | null = null;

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

onMounted(() => {
  window.addEventListener("keydown", handleKey);
  window.addEventListener("mousemove", onWindowMouseMove);
  window.addEventListener("mouseout", onWindowMouseOut);
  window.addEventListener("blur", onWindowBlur);
  watchReaderDocs();
  pageTicker = setInterval(syncPageText, 400);
  loadSystemVoices();
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKey);
  window.removeEventListener("mousemove", onWindowMouseMove);
  window.removeEventListener("mouseout", onWindowMouseOut);
  window.removeEventListener("blur", onWindowBlur);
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
  closeBook();
});
</script>

<template>
  <div class="app">
    <div class="body">
      <aside v-if="showSidebar && viewRef" class="sidebar">
        <div v-if="bookInfo.coverUrl" class="cover">
          <img :src="bookInfo.coverUrl" alt="cover" />
        </div>
        <h2 class="book-title">{{ bookInfo.title || "HReader" }}</h2>
        <p class="book-author">{{ bookInfo.author }}</p>
        <hr />
        <nav v-if="tocEntries.length" class="toc">
          <ul>
            <li
              v-for="(entry, i) in tocEntries"
              :key="i"
              :style="{ paddingLeft: `${8 + entry.depth * 14}px` }"
              @click="entry.item.href && goToHref(entry.item.href)"
            >
              {{ itemLabel(entry.item) }}
            </li>
          </ul>
        </nav>
        <p v-else class="toc-empty">无目录信息</p>
      </aside>

      <main ref="viewerEl" class="viewer">
        <div class="viewer-topbar" @mousedown="startDragging" @dblclick="onToolbarDoubleClick">
          <div class="topbar-title">
            {{ chapterLabel || bookInfo.title || "HReader" }}
          </div>
        </div>
        <div class="top-hot-zone" @mouseenter="showToolbar" />
        <header
          ref="toolbarEl"
          class="toolbar"
          :class="{ visible: toolbarVisible }"
          @mouseenter="showToolbar"
          @mouseleave="scheduleHideToolbar"
        >
          <div class="tb-group">
            <div
              class="drag-handle"
              title="按住拖动窗口，双击最大化"
              @mousedown="startDragging"
              @dblclick="onToolbarDoubleClick"
            >
              <BookOpen :size="15" />
            </div>
            <span class="divider" />
            <button class="tb" title="打开 EPUB" aria-label="打开 EPUB" @click="openDialog">
              <FolderOpen :size="16" />
            </button>
            <button
              class="tb"
              :class="{ active: showSidebar }"
              :disabled="!viewRef"
              :title="showSidebar ? '隐藏目录' : '显示目录'"
              :aria-label="showSidebar ? '隐藏目录' : '显示目录'"
              @click="showSidebar = !showSidebar"
            >
              <ListTree :size="16" />
            </button>
            <button
              class="tb"
              :class="{ active: scrollMode }"
              :disabled="!viewRef"
              :title="scrollMode ? '切换为翻页模式' : '切换为滚动模式'"
              aria-label="切换阅读模式"
              @click="setScrollMode(!scrollMode)"
            >
              <ScrollText :size="16" />
            </button>
            <button
              class="tb"
              :disabled="!viewRef"
              title="复制所选内容的 CFI"
              aria-label="复制所选 CFI"
              @click="onCopyCfi"
            >
              <Copy :size="16" />
            </button>
          </div>
          <WindowControls class="no-drag" inline />
        </header>

        <div v-if="!viewRef && !loading" class="placeholder">
          <h1>HReader</h1>
          <p>基于 Tauri + Vue3 + foliate-js 的 EPUB 阅读器</p>
          <button class="btn primary" @click="openDialog">选择一本 EPUB 开始阅读</button>
          <button v-if="lastPath" class="btn" @click="reopenLastBook">
            重新打开：{{ lastPath.split(/[\\/]/).pop() }}
          </button>
        </div>
        <div v-if="loading" class="placeholder"><p>正在加载书籍…</p></div>
        <div ref="host" class="view-host" />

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
              <RotateCcw :size="15" />
              <span class="tb-text">回到朗读位置</span>
            </button>
          </div>
        </transition>

        <div v-if="viewRef" class="reader-footer">
          <div class="footer-controls">
            <button
              class="tb"
              title="上一章"
              aria-label="上一章"
              :disabled="!viewRef || !hasPrevSection()"
              @click="goToSection(-1)"
            >
              <ChevronsLeft :size="16" />
            </button>
            <button
              class="tb"
              title="上一页"
              aria-label="上一页"
              :disabled="!viewRef"
              @click="turnPage(false)"
            >
              <ChevronLeft :size="16" />
            </button>
            <input
              class="progress"
              type="range"
              min="0"
              max="1000"
              :value="Math.round(progress * 1000)"
              @input="onSeek"
            />
            <span class="percent">{{ pageText || percentLabel || "0.0%" }}</span>
            <button
              class="tb"
              title="下一页"
              aria-label="下一页"
              :disabled="!viewRef"
              @click="turnPage(true)"
            >
              <ChevronRight :size="16" />
            </button>
            <button
              class="tb"
              title="下一章"
              aria-label="下一章"
              :disabled="!viewRef || !hasNextSection()"
              @click="goToSection(1)"
            >
              <ChevronsRight :size="16" />
            </button>
            <span class="footer-sep" />
            <button
              class="tb"
              :class="{ active: ttsSpeaking }"
              :title="ttsSpeaking ? '暂停朗读' : '开始朗读'"
              :aria-label="ttsSpeaking ? '暂停朗读' : '开始朗读'"
              :disabled="!viewRef"
              @click="onTtsToggle"
            >
              <Pause v-if="ttsSpeaking" :size="16" />
              <Headphones v-else :size="16" />
            </button>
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
.viewer-topbar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 15;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 40px;
  box-sizing: border-box;
  padding: 0 110px 0 10px;
  background: rgba(255, 255, 255, 0.92);
  border-bottom: 1px solid rgba(0, 0, 0, 0.08);
  backdrop-filter: blur(10px);
  user-select: none;
  cursor: default;
}
.topbar-title {
  max-width: 100%;
  font-size: 12.5px;
  font-weight: 500;
  color: #333;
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
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 8px;
  height: 40px;
  box-sizing: border-box;
  padding: 0 10px;
  background: transparent;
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
.toolbar.visible .tb-group,
.toolbar.visible :deep(.window-controls) {
  pointer-events: auto;
}
.tb-group {
  grid-column: 1;
  justify-self: start;
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}
.drag-handle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  color: #3a3a3a;
  cursor: grab;
}
.drag-handle:hover {
  background: rgba(0, 0, 0, 0.05);
}
.divider {
  width: 1px;
  height: 20px;
  margin: 0 4px;
  background: rgba(0, 0, 0, 0.1);
}
.tb {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: #4a4a4a;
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
  min-height: 0;
}
.sidebar {
  width: 260px;
  flex: 0 0 260px;
  border-right: 1px solid #e2e0d8;
  background: #fff;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 12px;
  box-sizing: border-box;
}
.cover img {
  width: 100%;
  border-radius: 6px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.12);
}
.book-title {
  font-size: 16px;
  margin: 10px 0 2px;
  line-height: 1.4;
}
.book-author {
  font-size: 12px;
  color: #777;
  margin: 0 0 8px;
}
.toc ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
.toc li {
  padding: 6px 8px;
  font-size: 13px;
  border-radius: 4px;
  cursor: pointer;
  line-height: 1.4;
}
.toc li:hover {
  background: #eef2fb;
}
.toc-empty {
  font-size: 12px;
  color: #999;
}
.viewer {
  --footer-h: 52px;
  flex: 1;
  position: relative;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.view-host {
  flex: 1;
  position: relative;
  min-height: 0;
  padding-top: 40px;
  box-sizing: border-box;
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
  --footer-h: 52px;
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 14px;
  border-top: 1px solid #e2e0d8;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(6px);
}
.footer-controls {
  display: flex;
  align-items: center;
  gap: 6px;
}
.percent {
  flex: 0 0 auto;
  min-width: 66px;
  font-size: 12px;
  color: #555;
  text-align: center;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.progress {
  display: block;
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
  margin: 0;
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
  height: 18px;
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
  white-space: nowrap;
}
.tb-back:hover:not(:disabled) {
  background: #e2f1e3;
}
.tb-text {
  font-size: 12px;
  line-height: 1;
}
.tts-dock {
  position: absolute;
  right: 16px;
  bottom: calc(var(--footer-h, 52px) + 68px);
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
  right: 16px;
  bottom: calc(var(--footer-h, 52px) + 12px);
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