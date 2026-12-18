<script setup lang="ts">
import { onBeforeUnmount, onMounted } from "vue";
import LibraryView from "./components/LibraryView.vue";
import { addBooks, listenFileDrop, stopListenFileDrop } from "./core/useLibrary";
import { chooseBookFiles } from "./core/reader";
import { openReaderWindow } from "./core/windows";

async function onPick() {
  const paths = await chooseBookFiles();
  if (!paths.length) return;
  const added = addBooks(paths);
  if (!added.length) return;
  await openReaderWindow(added[0].path, added[0].id, added[0].name);
}

async function onOpenBook(path: string, id: string) {
  await openReaderWindow(path, id);
}

onMounted(() => {
  void listenFileDrop((paths) => {
    addBooks(paths);
  });
});

onBeforeUnmount(() => {
  stopListenFileDrop();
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