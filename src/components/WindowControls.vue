<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X } from "lucide-vue-next";

const props = withDefaults(defineProps<{ inline?: boolean }>(), {
  inline: false,
});

const emit = defineEmits<{
  (e: "close"): void;
}>();

const win = getCurrentWindow();
const visible = ref(props.inline);
let hideTimer: ReturnType<typeof setTimeout> | null = null;

function show() {
  if (props.inline) return;
  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
  visible.value = true;
}

function scheduleHide() {
  if (props.inline) return;
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    visible.value = false;
    hideTimer = null;
  }, 350);
}

function onMove(e: MouseEvent) {
  if (props.inline) return;
  const w = window.innerWidth;
  const threshold = Math.max(180, w * 0.22);
  if (e.clientY <= 120 && e.clientX >= w - threshold) show();
  else scheduleHide();
}

if (!props.inline) window.addEventListener("mousemove", onMove);
onBeforeUnmount(() => {
  if (!props.inline) window.removeEventListener("mousemove", onMove);
  if (hideTimer) clearTimeout(hideTimer);
});

const minimize = () => win.minimize().catch((e) => console.warn("[window] minimize failed", e));
const toggleMaximize = () =>
  win.toggleMaximize().catch((e) => console.warn("[window] toggleMaximize failed", e));
const close = () => {
  console.log("[window] close clicked, inline =", props.inline);
  emit("close");
  win.close().catch((e) => console.warn("[window] close failed", e));
};
</script>

<template>
  <div
    class="window-controls"
    :class="{ visible, inline }"
    @mouseenter="show"
    @mouseleave="scheduleHide"
  >
    <button class="wc-btn" title="最小化" aria-label="最小化" @click="minimize">
      <Minus :size="14" />
    </button>
    <button class="wc-btn" title="最大化/还原" aria-label="最大化/还原" @click="toggleMaximize">
      <Square :size="12" />
    </button>
    <button class="wc-btn close" title="关闭" aria-label="关闭" @click="close">
      <X :size="14" />
    </button>
  </div>
</template>

<style scoped>
.window-controls {
  position: fixed;
  top: 8px;
  right: 8px;
  z-index: 1000;
  display: flex;
  gap: 4px;
  padding: 4px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.82);
  border: 1px solid rgba(0, 0, 0, 0.08);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12);
  backdrop-filter: blur(8px);
  opacity: 0;
  transform: translateY(-6px);
  pointer-events: none;
  transition: opacity 0.18s ease, transform 0.18s ease;
}

.window-controls.visible {
  opacity: 1;
  transform: translateY(0);
  pointer-events: auto;
}

.window-controls.inline {
  position: static;
  grid-column: 3;
  justify-self: end;
  padding: 0;
  gap: 2px;
  background: transparent;
  border: none;
  box-shadow: none;
  backdrop-filter: none;
  opacity: 1;
  transform: none;
  pointer-events: auto;
}

.wc-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ui-fg, #444);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.wc-btn:hover {
  background: var(--ui-hover, #e9edf3);
}

.wc-btn.close {
  color: #d34a4a;
}

.wc-btn.close:hover {
  background: #fde8e8;
  color: #c0392b;
}
</style>