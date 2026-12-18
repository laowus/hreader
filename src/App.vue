<script setup lang="ts">
import { onBeforeUnmount, onMounted } from "vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import LibraryView from "./components/LibraryView.vue";
import { addBooks, enrichBookMeta, enrichMissingMeta, listenFileDrop, reloadBooks, stopListenFileDrop, type BookItem } from "./core/useLibrary";
import { chooseBookFiles } from "./core/reader";
import { openReaderWindow } from "./core/windows";

function parseMetaInBackground(items: BookItem[]) {
  for (const item of items) void enrichBookMeta(item);
}

async function onPick() {
  const paths = await chooseBookFiles();
  if (!paths.length) return;
  const added = addBooks(paths);
  if (!added.length) return;
  parseMetaInBackground(added);
  await openReaderWindow(added[0].path, added[0].id, added[0].name);
}

async function onOpenBook(path: string, id: string) {
  await openReaderWindow(path, id);
}

let unlistenLibrary: (() => void) | null = null;
let unlistenFocus: (() => void) | null = null;

onMounted(() => {
  enrichMissingMeta();
  void listenFileDrop((paths) => {
    const added = addBooks(paths);
    parseMetaInBackground(added);
  });
  void getCurrentWindow()
    .listen("hreader:library-changed", () => reloadBooks())
    .then((un) => {
      unlistenLibrary = un;
    });
  void getCurrentWindow()
    .onFocusChanged(({ payload }) => {
      if (payload) reloadBooks();
    })
    .then((un) => {
      unlistenFocus = un;
    });
});

onBeforeUnmount(() => {
  stopListenFileDrop();
  unlistenLibrary?.();
  unlistenFocus?.();
});
</script>

<template>
  <div class="app">
    <LibraryView @open="onOpenBook" @pick="onPick" />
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
</style>