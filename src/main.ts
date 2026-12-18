import { createApp } from "vue";
import App from "./App.vue";
import ReaderApp from "./ReaderApp.vue";
import { readerBookParams } from "./core/windows";

createApp(readerBookParams() ? ReaderApp : App).mount("#app");