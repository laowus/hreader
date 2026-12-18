<script setup lang="ts">
import { computed, ref } from "vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { BookOpen, FolderOpen, Trash2, UploadCloud } from "lucide-vue-next";
import WindowControls from "./WindowControls.vue";
import { addBooks, books, dragState, removeBook, type BookItem } from "../core/useLibrary";

const emit = defineEmits<{
  (e: "open", path: string, id: string): void;
  (e: "pick"): void;
}>();

const hoverDragging = ref(false);
const dragging = computed(() => hoverDragging.value || dragState.value.dragging);

const bookCount = computed(() => books.value.length);

function onDragEnter(e: DragEvent) {
  e.preventDefault();
  hoverDragging.value = true;
}

function onDragOver(e: DragEvent) {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
}

function onDragLeave(e: DragEvent) {
  e.preventDefault();
  hoverDragging.value = false;
}

function onDrop(e: DragEvent) {
  e.preventDefault();
  hoverDragging.value = false;
}

function onOpen(book: BookItem) {
  emit("open", book.path, book.id);
}

async function exitApp() {
  try {
    await getCurrentWindow().hide();
  } catch (e) {
    console.warn("[window] hide failed", e);
  }
}

function onRemove(e: MouseEvent, book: BookItem) {
  e.stopPropagation();
  removeBook(book.id);
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatTag(format: string): string {
  return format ? format.toUpperCase() : "BOOK";
}

function percentOf(progress: number | undefined): string {
  const p = Math.round((progress ?? 0) * 100);
  return `${p}%`;
}

defineExpose({ addBooks });
</script>

<template>
  <div
    class="library"
    :class="{ dragging }"
    @dragenter="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <header class="lib-header" data-tauri-drag-region>
      <div class="lib-brand" data-tauri-drag-region>
        <BookOpen :size="18" />
        <span>HReader</span>
      </div>
      <span class="lib-count" data-tauri-drag-region>
        共 {{ bookCount }} 本
      </span>
      <div class="lib-actions">
        <button class="lib-btn" title="从文件选择添加" @click="emit('pick')">
          <FolderOpen :size="15" />
          <span>添加书籍</span>
        </button>
      </div>
      <WindowControls class="no-drag" inline @close="exitApp" />
    </header>

    <div v-if="!bookCount" class="lib-empty">
      <div class="empty-icon">
        <UploadCloud :size="48" />
      </div>
      <h2>拖入你的电子书</h2>
      <p>把 EPUB 或 MOBI 文件拖到这里，或点击下方按钮选择文件</p>
      <button class="lib-btn primary" @click="emit('pick')">选择文件</button>
      <p class="empty-tip">支持 EPUB / MOBI / AZW / AZW3 / FB2 / FBZ / CBZ</p>
    </div>

    <div v-else class="lib-grid">
      <article
        v-for="book in books"
        :key="book.id"
        class="book-card"
        :title="book.path"
        @click="onOpen(book)"
      >
        <div class="book-spine">
          <img v-if="book.cover" class="book-cover" :src="book.cover" :alt="book.name" />
          <template v-else>
            <BookOpen :size="30" class="book-glyph" />
          </template>
          <span class="book-format">{{ formatTag(book.format) }}</span>
        </div>
        <div class="book-meta">
          <span class="book-name">{{ book.title || book.name }}</span>
          <span v-if="book.author" class="book-author">{{ book.author }}</span>
          <div class="book-progress" v-if="book.progress !== undefined">
            <span class="book-progress-text">{{ percentOf(book.progress) }}</span>
          </div>
          <span v-else class="book-date">{{ formatDate(book.addedAt) }}</span>
        </div>
        <button
          class="book-remove"
          title="从书架移除"
          aria-label="从书架移除"
          @click="onRemove($event, book)"
        >
          <Trash2 :size="14" />
        </button>
      </article>
    </div>

    <div v-if="dragging" class="drop-mask">
      <div class="drop-panel">
        <UploadCloud :size="40" />
        <span>松开以添加到书架</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.library {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: linear-gradient(160deg, #f8f7f3 0%, #eef1f6 100%);
  color: #222;
  font-family: "Segoe UI", "Microsoft YaHei", Inter, Arial, sans-serif;
}
.lib-header {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 12px;
  height: 52px;
  box-sizing: border-box;
  padding: 0 12px;
  background: rgba(255, 255, 255, 0.72);
  border-bottom: 1px solid rgba(0, 0, 0, 0.06);
  backdrop-filter: blur(12px);
  user-select: none;
}
.lib-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 600;
  color: #2f6feb;
}
.lib-count {
  font-size: 12px;
  color: #8a8a8a;
}
.lib-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  margin-right: 96px;
}
.lib-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid #cfccc2;
  border-radius: 8px;
  background: #faf9f6;
  color: #333;
  font-size: 12.5px;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.lib-btn:hover {
  background: #f0eee8;
}
.lib-btn.primary {
  border-color: #2f6feb;
  background: #2f6feb;
  color: #fff;
}
.lib-btn.primary:hover {
  background: #255dc9;
}
.lib-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: #555;
  padding: 24px;
  text-align: center;
}
.empty-icon {
  width: 92px;
  height: 92px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #8fb0ea;
  border: 2px dashed #c3d5f6;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.6);
}
.lib-empty h2 {
  margin: 4px 0 0;
  font-size: 22px;
  color: #333;
}
.lib-empty p {
  margin: 0;
  font-size: 13px;
  color: #777;
}
.empty-tip {
  margin-top: 8px !important;
  font-size: 11.5px !important;
  color: #9a9a9a !important;
}
.lib-grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(134px, 1fr));
  gap: 14px;
  padding: 18px;
  box-sizing: border-box;
  align-content: start;
}
.book-card {
  position: relative;
  display: flex;
  flex-direction: column;
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 2px 8px rgba(30, 40, 70, 0.08);
  cursor: pointer;
  overflow: hidden;
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}
.book-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 6px 18px rgba(30, 40, 70, 0.16);
}
.book-spine {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 106px;
  background: linear-gradient(140deg, #dfe9fb 0%, #c9d9f4 100%);
  color: #45629a;
  overflow: hidden;
}
.book-spine:has(.book-cover) {
  background: #f4f4f2;
}
.book-cover {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}
.book-glyph {
  opacity: 0.55;
}
.book-format {
  position: absolute;
  top: 8px;
  left: 8px;
  padding: 2px 6px;
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: #2f6feb;
  background: rgba(255, 255, 255, 0.9);
  border-radius: 4px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
}
.book-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px 10px;
}
.book-name {
  font-size: 11.5px;
  font-weight: 500;
  color: #2b2b2b;
  line-height: 1.3;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-all;
}
.book-author {
  font-size: 9.5px;
  color: #8a8f98;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.book-date {
  font-size: 9.5px;
  color: #9a9a9a;
}
.book-progress {
  display: flex;
  align-items: center;
}
.book-progress-text {
  font-size: 9.5px;
  color: #6c7a90;
  font-variant-numeric: tabular-nums;
}
.book-remove {
  position: absolute;
  top: 6px;
  right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.8);
  color: #b25a5a;
  cursor: pointer;
  opacity: 0;
  transform: translateY(-2px);
  transition: opacity 0.15s ease, background 0.15s ease;
}
.book-card:hover .book-remove {
  opacity: 1;
}
.book-remove:hover {
  background: #fde8e8;
}
.drop-mask {
  position: absolute;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(47, 111, 235, 0.14);
  backdrop-filter: blur(1px);
  pointer-events: none;
}
.drop-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 34px 52px;
  border: 2px dashed #2f6feb;
  border-radius: 18px;
  background: rgba(255, 255, 255, 0.94);
  color: #2f6feb;
  font-size: 15px;
  font-weight: 500;
  box-shadow: 0 12px 34px rgba(47, 111, 235, 0.2);
}
</style>