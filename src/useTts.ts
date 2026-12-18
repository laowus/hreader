import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { onBeforeUnmount, ref } from "vue";
import {
  adjacentBlock,
  cancelFollow,
  currentPageIndex,
  followSentence,
  getManualTurnSeq,
  highlightSentence,
  isScrolledMode,
  locationSignature,
  onPageChange,
  pageSentenceChunks,
  scrollToBlock,
  setPageEventsSuppressed,
  turnPage,
} from "./useReader";

export interface TtsVoice {
  short: string;
  label: string;
  lang: string;
}

const VOICES: TtsVoice[] = [
  { short: "zh-CN-XiaoxiaoNeural", label: "晓晓（女声·温柔）", lang: "zh-CN" },
  { short: "zh-CN-XiaoyiNeural", label: "晓伊（女声·活泼）", lang: "zh-CN" },
  { short: "zh-CN-YunxiNeural", label: "云希（男声·年轻）", lang: "zh-CN" },
  { short: "zh-CN-YunjianNeural", label: "云健（男声·浑厚）", lang: "zh-CN" },
  { short: "zh-CN-YunyangNeural", label: "云扬（男声·新闻）", lang: "zh-CN" },
  { short: "zh-CN-YunxiaNeural", label: "云童（男童）", lang: "zh-CN" },
  { short: "zh-CN-liaoning-XiaobeiNeural", label: "晓北（东北女声）", lang: "zh-CN" },
  { short: "zh-CN-shaanxi-XiaoniNeural", label: "晓妮（陕西女声）", lang: "zh-CN" },
  { short: "zh-HK-HiuGaaiNeural", label: "曉佳（粤语女声）", lang: "zh-HK" },
  { short: "zh-HK-WanLungNeural", label: "雲龍（粤语男声）", lang: "zh-HK" },
  { short: "zh-TW-HsiaoChenNeural", label: "曉臻（台湾女声）", lang: "zh-TW" },
  { short: "zh-TW-YunJheNeural", label: "雲哲（台湾男声）", lang: "zh-TW" },
  { short: "en-US-JennyNeural", label: "Jenny（英语女声）", lang: "en-US" },
  { short: "en-US-GuyNeural", label: "Guy（英语男声）", lang: "en-US" },
];

export const ttsVoices = VOICES;

const RATE_OPTIONS = [
  { value: "-30%", label: "0.7x" },
  { value: "-15%", label: "0.85x" },
  { value: "+0%", label: "1.0x" },
  { value: "+15%", label: "1.15x" },
  { value: "+30%", label: "1.3x" },
  { value: "+50%", label: "1.5x" },
];

export const ttsRateOptions = RATE_OPTIONS;

export const ttsVoicesList = ref<TtsVoice[]>(VOICES);
export const ttsVoice = ref(localStorage.getItem("hreader:tts-voice") || VOICES[0].short);
export const ttsRate = ref(localStorage.getItem("hreader:tts-rate") || "+0%");
export const ttsSpeaking = ref(false);
export const ttsAwayFromReading = ref(false);
export const ttsError = ref("");
export const ttsCurrentText = ref("");
export const ttsProgress = ref({ done: 0, total: 0 });

interface Chunk {
  block: Element;
  sentIndex: number;
  text: string;
}

let audio: HTMLAudioElement | null = null;
let queue: Chunk[] = [];
let seq = 0;
let runGen = 0;
let recallTimer: ReturnType<typeof setTimeout> | null = null;
let activeId: string | null = null;
let pendingAudio: { id: string; url: string } | null = null;
let unlisten: UnlistenFn | null = null;
let wantMore = true;
let speakingBlock: Element | null = null;
let spokenCursor = new WeakMap<Element, number>();

type UnlistenFn = () => void;

const base64ToUrl = (b64: string) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: "audio/mpeg" });
  return URL.createObjectURL(blob);
};

function ensureAudio() {
  if (audio) return audio;
  audio = new Audio();
  audio.addEventListener("ended", () => {
    releasePending();
    playNext();
  });
  audio.addEventListener("error", () => {
    if (ttsSpeaking.value) ttsError.value = "音频播放失败";
  });
  return audio;
}

function releasePending() {
  if (pendingAudio) {
    URL.revokeObjectURL(pendingAudio.url);
    pendingAudio = null;
  }
}

async function markChunk(chunk: Chunk | null, gen: number) {
  if (!chunk) return;
  if (gen !== runGen) return;
  if (speakingBlock !== chunk.block) speakingBlock = chunk.block;
  highlightSentence(chunk.block, chunk.sentIndex);
  ttsCurrentText.value = chunk.text;
  await followSentence(chunk.block, chunk.sentIndex);
  if (gen !== runGen) return;
  ttsAwayFromReading.value = false;
}

async function onResult(payload: { id?: string; audio?: string; error?: string; skipped?: boolean }) {
  console.debug("[tts] result", { id: payload.id, activeId, ok: !!payload.audio, err: payload.error, skipped: payload.skipped });
  if (!payload.id) return;
  if (payload.id !== activeId) return;
  if (!ttsSpeaking.value) return;
  if (payload.skipped) {
    activeId = null;
    releasePending();
    void requestNext();
    return;
  }
  if (payload.error) {
    ttsError.value = payload.error;
    releasePending();
    ttsSpeaking.value = false;
    return;
  }
  if (!payload.audio) return;
  const url = base64ToUrl(payload.audio);
  releasePending();
  pendingAudio = { id: payload.id, url };
  const a = ensureAudio();
  a.src = url;
  a.play().catch((e) => {
    console.warn("[tts] play failed", e);
    ttsError.value = String(e);
  });
}

async function refillFromPage(): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = pageSentenceChunks();
    const fresh = raw.filter((c) => {
      const spoken = spokenCursor.get(c.block);
      return spoken === undefined || c.sentIndex > spoken;
    });
    const toRead = fresh.length ? fresh : attempt > 0 ? raw : [];
    if (toRead.length) {
      queue.push(...toRead);
      ttsProgress.value.total += toRead.length;
      return true;
    }
    if (!ttsSpeaking.value || !wantMore) return false;
    const seqBefore = getManualTurnSeq();
    const sigBefore = locationSignature();
    await turnPage(true, true);
    await delay(360);
    if (seqBefore !== getManualTurnSeq()) return false;
    if (!ttsSpeaking.value || !wantMore) return false;
    if (locationSignature() === sigBefore) return false;
  }
  return false;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function dbg(msg: string) {
  document.title = `DBG ${msg}`;
}

async function requestNext() {
  if (!ttsSpeaking.value || !wantMore) return;
  if (pendingAudio || activeId) return;
  const gen = runGen;
  if (!queue.length) {
    dbg(`empty sig=${locationSignature()} raw=${pageSentenceChunks().length}`);
    const sigA = locationSignature();
    const ok = await refillFromPage();
    dbg(`refill ok=${ok} before=${sigA} after=${locationSignature()} raw=${pageSentenceChunks().length}`);
    if (!ok) {
      if (gen === runGen) ttsSpeaking.value = false;
      return;
    }
    if (gen !== runGen) return;
  }
  while (ttsSpeaking.value && wantMore && !pendingAudio && !activeId) {
    if (gen !== runGen) return;
    const chunk = queue.shift();
    if (!chunk) {
      if (!(await refillFromPage())) {
        if (gen === runGen) ttsSpeaking.value = false;
        return;
      }
      if (gen !== runGen) return;
      continue;
    }
    const id = `tts-${++seq}`;
    activeId = id;
    spokenCursor.set(chunk.block, chunk.sentIndex);
    ttsProgress.value.done += 1;
    console.debug("[tts] speak", { id, text: chunk.text.slice(0, 40) });
    await markChunk(chunk, gen);
    if (gen !== runGen) return;
    try {
      await invoke("tts_speak", {
        id,
        text: chunk.text,
        voice: ttsVoice.value,
        rate: ttsRate.value,
      });
    } catch (e) {
      console.warn("[tts] speak failed", e);
      ttsError.value = String(e);
      ttsSpeaking.value = false;
      activeId = null;
    }
  }
}

function playNext() {
  activeId = null;
  requestNext();
}

export function recallToCurrentPage(targetPage?: number) {
  if (!ttsSpeaking.value || !wantMore) return;
  const scrolled = isScrolledMode();
  cancelFollow();
  runGen += 1;
  queue = [];
  spokenCursor = new WeakMap();
  speakingBlock = null;
  releasePending();
  activeId = null;
  if (audio) audio.pause();
  invoke("tts_cancel").catch(() => {});
  ttsProgress.value = { done: 0, total: 0 };
  ttsError.value = "";
  ttsAwayFromReading.value = false;
  if (recallTimer) clearTimeout(recallTimer);
  setPageEventsSuppressed(true);
  const gen = runGen;
  recallTimer = setTimeout(async () => {
    recallTimer = null;
    if (!scrolled) {
      let waited = 0;
      while (gen === runGen && waited < 600) {
        const now = currentPageIndex();
        if (typeof targetPage !== "number" || now === targetPage) break;
        await delay(60);
        waited += 60;
      }
    }
    await delay(180);
    if (gen !== runGen) return;
    setPageEventsSuppressed(false);
    void requestNext();
  }, 60);
}

export function returnToReading() {
  if (!ttsSpeaking.value || !wantMore) return;
  const block = speakingBlock && speakingBlock.isConnected ? speakingBlock : null;
  if (!block) {
    ttsAwayFromReading.value = false;
    return;
  }
  setPageEventsSuppressed(true);
  void scrollToBlock(block).finally(() => {
    setPageEventsSuppressed(false);
    ttsAwayFromReading.value = false;
  });
}

export async function startSpeak() {
  if (ttsSpeaking.value) return;
  if (pendingAudio) {
    wantMore = true;
    ttsSpeaking.value = true;
    audio?.play().catch(() => {});
    return;
  }
  ttsError.value = "";
  wantMore = true;
  runGen += 1;
  queue = [];
  spokenCursor = new WeakMap();
  if (!activeId) ttsProgress.value = { done: 0, total: 0 };
  ttsAwayFromReading.value = false;
  if (!unlisten) {
    unlisten = await listen<{ id?: string; audio?: string; error?: string; skipped?: boolean }>(
      "tts://result",
      (e) => void onResult(e.payload),
    );
  }
  ttsSpeaking.value = true;
  await requestNext();
}

export function pauseSpeak() {
  runGen += 1;
  if (recallTimer) {
    clearTimeout(recallTimer);
    recallTimer = null;
  }
  setPageEventsSuppressed(false);
  wantMore = false;
  ttsSpeaking.value = false;
  activeId = null;
  audio?.pause();
  invoke("tts_cancel").catch(() => {});
}

export async function speakFromBlock(delta: 1 | -1) {
  const block = adjacentBlock(currentBlock(), delta);
  if (!block) return;
  wantMore = false;
  ttsSpeaking.value = false;
  runGen += 1;
  if (recallTimer) {
    clearTimeout(recallTimer);
    recallTimer = null;
  }
  activeId = null;
  queue = [];
  releasePending();
  audio?.pause();
  invoke("tts_cancel").catch(() => {});
  await followSentence(block, 0);
  speakingBlock = block;
  spokenCursor.set(block, -1);
  ttsProgress.value = { done: 0, total: 0 };
  ttsError.value = "";
  ttsCurrentText.value = blockText(block);
  wantMore = true;
  ttsSpeaking.value = true;
  if (!unlisten) {
    unlisten = await listen<{ id?: string; audio?: string; error?: string; skipped?: boolean }>(
      "tts://result",
      (e) => void onResult(e.payload),
    );
  }
  await requestNext();
}

function currentBlock(): Element | null {
  if (speakingBlock && speakingBlock.isConnected) return speakingBlock;
  const chunks = queue;
  if (chunks.length && chunks[0].block.isConnected) return chunks[0].block;
  return null;
}

function blockText(block: Element): string {
  const text = (block.textContent ?? "").replace(/\s+/g, " ").trim();
  const sentences = text.match(/[^。！？…!?；;\n]+[。！？…!?；;\n]?/g);
  return sentences?.[0] ?? text;
}

export function stopSpeak() {
  runGen += 1;
  if (recallTimer) {
    clearTimeout(recallTimer);
    recallTimer = null;
  }
  setPageEventsSuppressed(false);
  wantMore = false;
  ttsSpeaking.value = false;
  queue = [];
  activeId = null;
  speakingBlock = null;
  spokenCursor = new WeakMap();
  ttsCurrentText.value = "";
  ttsProgress.value = { done: 0, total: 0 };
  releasePending();
  if (audio) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }
  invoke("tts_cancel").catch(() => {});
}

export function setTtsVoice(v: string) {
  ttsVoice.value = v;
  localStorage.setItem("hreader:tts-voice", v);
  if (ttsSpeaking.value) {
    pauseSpeak();
    void startSpeak();
  }
}

export function setTtsRate(r: string) {
  ttsRate.value = r;
  localStorage.setItem("hreader:tts-rate", r);
  if (ttsSpeaking.value) {
    pauseSpeak();
    void startSpeak();
  }
}

export function useTts() {
  const offPageChange = onPageChange(() => {
    if (!ttsSpeaking.value || !wantMore) return;
    ttsAwayFromReading.value = true;
  });
  onBeforeUnmount(() => {
    offPageChange();
    stopSpeak();
    unlisten?.();
    unlisten = null;
  });
  return {
    ttsVoicesList,
    ttsVoice,
    ttsRate,
    ttsSpeaking,
    ttsAwayFromReading,
    ttsError,
    ttsCurrentText,
    ttsProgress,
    ttsRateOptions,
    startSpeak,
    pauseSpeak,
    stopSpeak,
    speakFromBlock,
    recallToCurrentPage,
    returnToReading,
    setTtsVoice,
    setTtsRate,
  };
}