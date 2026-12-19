import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { onBeforeUnmount, ref } from "vue";
import {
  adjacentBlock,
  atBookEnd,
  cancelFollow,
  currentBlockInfo,
  currentPageIndex,
  followSentence,
  goToBlock,
  holdAutoFollow,
  revealBlock,
  highlightSentence,
  clearHighlight,
  onPageChange,
  pageStartChunk,
  chunksFrom,
  docOrderBlocks,
  totalPages,
  turnPage,
  type BlockLocation,
} from "./useReader";

export interface TtsVoice {
  short: string;
  label: string;
  lang: string;
  system?: boolean;
  sysId?: string;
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

interface SystemVoiceInfo {
  index: number;
  id: string;
  name: string;
  lang: string;
  gender: string;
}

function systemVoiceLabel(v: SystemVoiceInfo): string {
  let short = v.name;
  const m = v.name.match(/Microsoft\s+([A-Za-z]+)\s+Desktop/i);
  if (m) short = m[1];
  const langLabel =
    v.lang === "zh-CN"
      ? "中文"
      : v.lang === "en-US"
        ? "英文"
        : v.lang === "zh-TW"
          ? "台湾"
          : v.lang === "zh-HK"
            ? "粤语"
            : v.lang || "其他";
  const gender = v.gender && v.gender !== "未知" ? v.gender : "语音";
  return `系统·${short}（${gender}·${langLabel}）`;
}

function systemVoicesToOptions(list: SystemVoiceInfo[]): TtsVoice[] {
  return list
    .filter((v) => v.id)
    .map((v) => ({
      short: `sys:${v.id}`,
      label: systemVoiceLabel(v),
      lang: v.lang || "",
      system: true,
      sysId: v.id,
    }));
}

export function findVoice(short: string): TtsVoice | undefined {
  return ttsVoicesList.value.find((v) => v.short === short);
}

const RATE_OPTIONS = [
  { value: "-30%", label: "慢 0.7x" },
  { value: "-15%", label: "0.85x" },
  { value: "+0%", label: "1.0x" },
  { value: "+15%", label: "1.15x" },
  { value: "+30%", label: "1.3x" },
  { value: "+50%", label: "1.5x" },
  { value: "+85%", label: "快 1.85x" },
];

export const ttsRateOptions = RATE_OPTIONS;

export const ttsVoicesList = ref<TtsVoice[]>(VOICES);
export const ttsVoice = ref(localStorage.getItem("hreader:tts-voice") || VOICES[0].short);
export const ttsRate = ref(localStorage.getItem("hreader:tts-rate") || "+0%");
export const ttsSpeaking = ref(false);
export const ttsError = ref("");
export const ttsCurrentText = ref("");
export const ttsProgress = ref({ done: 0, total: 0 });
export const ttsPlaying = ref(false);
export const ttsReminder = ref<BlockLocation | null>(null);
export const ttsReminderText = ref("");

let systemFailed = false;

export async function loadSystemVoices() {
  try {
    const list = await invoke<SystemVoiceInfo[]>("tts_system_voices");
    if (!Array.isArray(list) || !list.length) return;
    const opts = systemVoicesToOptions(list);
    ttsVoicesList.value = [...VOICES, ...opts];
    if (ttsVoice.value.startsWith("sys:")) {
      const still = opts.some((v) => v.short === ttsVoice.value);
      if (!still) {
        ttsVoice.value = VOICES[0].short;
        localStorage.setItem("hreader:tts-voice", ttsVoice.value);
      }
    }
  } catch (e) {
    console.warn("[tts] load system voices failed", e);
  }
}

function pickFallbackVoice(sysLang: string): string {
  const want =
    sysLang === "zh-TW"
      ? "zh-TW-HsiaoChenNeural"
      : sysLang === "zh-HK"
        ? "zh-HK-HiuGaaiNeural"
        : sysLang === "en-US"
          ? "en-US-JennyNeural"
          : "zh-CN-XiaoxiaoNeural";
  return want;
}

export function friendlyError(raw: string): string {
  const text = String(raw ?? "").trim();
  if (!text) return "朗读出错，请稍后重试";
  const lower = text.toLowerCase();
  if (lower.includes("stream closed") || lower.includes("no turn.end")) {
    return "网络波动，语音服务连接中断，会自动重试";
  }
  if (lower.includes("timeout") || lower.includes("超时")) {
    return "语音服务响应超时，请检查网络后重试";
  }
  if (
    lower.includes("network") ||
    lower.includes("econn") ||
    lower.includes("fetch") ||
    lower.includes("dns") ||
    lower.includes("连接")
  ) {
    return "网络连接失败，请检查网络后重试";
  }
  if (lower.includes("empty") || lower.includes("空音频")) {
    return "该段文字无法合成语音，已自动跳过";
  }
  if (lower.includes("系统语音") || lower.includes("sapi")) {
    return "系统语音不可用，已自动切换到在线语音";
  }
  if (lower.includes("read") || lower.includes("malloc") || lower.includes("play")) {
    return "音频播放失败，请重试";
  }
  if (/\b[a-z]{3,}\b/i.test(text) && !/[\u4e00-\u9fa5]/.test(text)) {
    return "朗读服务暂时不可用，请稍后重试";
  }
  return text;
}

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
let speakingSentIndex = 0;
let followPaused = false;
let spokenCursor = new WeakMap<Element, number>();

type UnlistenFn = () => void;

const base64ToUrl = (b64: string) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const head = bytes.length >= 12 ? String.fromCharCode(...bytes.slice(0, 4)) : "";
  const mime = head === "RIFF" ? "audio/wav" : "audio/mpeg";
  const blob = new Blob([bytes], { type: mime });
  return URL.createObjectURL(blob);
};

function ensureAudio() {
  if (audio) return audio;
  audio = new Audio();
  audio.addEventListener("ended", () => {
    ttsPlaying.value = false;
    releasePending();
    playNext();
  });
  audio.addEventListener("error", () => {
    ttsPlaying.value = false;
    if (ttsSpeaking.value) ttsError.value = "音频播放失败";
  });
  audio.addEventListener("playing", () => {
    if (ttsSpeaking.value) ttsPlaying.value = true;
  });
  audio.addEventListener("pause", () => {
    ttsPlaying.value = false;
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
  speakingSentIndex = chunk.sentIndex;
  highlightSentence(chunk.block, chunk.sentIndex);
  ttsCurrentText.value = chunk.text;
  if (followPaused) {
    if (chunk.block.isConnected) rememberPosition();
    return;
  }
  const releaseHold = holdAutoFollow();
  try {
    await followSentence(chunk.block, chunk.sentIndex);
  } finally {
    releaseHold();
  }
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
    ttsError.value = friendlyError(payload.error);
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
  ttsPlaying.value = false;
  a.play().catch((e) => {
    console.warn("[tts] play failed", e);
    ttsError.value = friendlyError(String(e));
  });
}

async function refillFromPage(): Promise<boolean> {
  const takeFresh = () => {
    const anchor = speakingBlock ?? queue[0]?.block ?? null;
    if (!anchor || !anchor.isConnected) return [];
    const anchorSent = speakingBlock
      ? speakingSentIndex + 1
      : (spokenCursor.get(anchor) ?? 0) + 1;
    const raw = chunksFrom(anchor, anchorSent);
    return raw.filter((c) => {
      const spoken = spokenCursor.get(c.block);
      return spoken === undefined || c.sentIndex > spoken;
    });
  };
  const first = takeFresh();
  console.debug("[tts] refill", {
    raw: first.length,
    queue: queue.length,
    speaking: ttsSpeaking.value,
    wantMore,
    page: currentPageIndex(),
    pages: totalPages(),
  });
  if (first.length) {
    queue.push(...first);
    ttsProgress.value.total += first.length;
    return true;
  }
  if (!ttsSpeaking.value || !wantMore || followPaused || atBookEnd()) return false;
  const before = currentPageIndex();
  const releaseHold = holdAutoFollow();
  try {
    await turnPage(true, true);
    await delay(420);
    if (!ttsSpeaking.value || !wantMore) return false;
    const after = currentPageIndex();
    if (!queue.length && after === before && atBookEnd()) return false;
    console.debug("[tts] turned", { before, after });
    const second = takeFresh();
    if (second.length) {
      queue.push(...second);
      ttsProgress.value.total += second.length;
      return true;
    }
    const starter = pageStartChunk();
    if (!starter) return false;
    const fresh = chunksFrom(starter.block, starter.sentIndex);
    if (!fresh.length) return false;
    speakingBlock = starter.block;
    speakingSentIndex = starter.sentIndex;
    queue.push(...fresh);
    ttsProgress.value.total += fresh.length;
    return true;
  } finally {
    releaseHold();
  }
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestNext() {
  if (!ttsSpeaking.value || !wantMore) return;
  if (pendingAudio || activeId) return;
  const gen = runGen;
  if (!queue.length) {
    if (!(await refillFromPage())) {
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
    const voiceOpt = findVoice(ttsVoice.value);
    console.debug("[tts] speak", { id, voice: ttsVoice.value, system: !!voiceOpt?.system });
    await markChunk(chunk, gen);
    if (gen !== runGen) return;
    if (voiceOpt?.system && !systemFailed) {
      try {
        const b64 = await invoke<string>("tts_system_speak", {
          text: chunk.text,
          id: voiceOpt.sysId,
          rate: ttsRate.value,
        });
        if (gen !== runGen) return;
        await onResult({ id, audio: b64 });
        continue;
      } catch (e) {
        console.warn("[tts] system speak failed, fallback to edge", e);
        systemFailed = true;
        const fb = pickFallbackVoice(voiceOpt.lang);
        try {
          await invoke("tts_speak", {
            id,
            text: chunk.text,
            voice: fb,
            rate: ttsRate.value,
          });
          continue;
        } catch (e2) {
          console.warn("[tts] fallback speak failed", e2);
          ttsError.value = friendlyError(String(e2));
          ttsSpeaking.value = false;
          activeId = null;
          return;
        }
      }
    }
    try {
      await invoke("tts_speak", {
        id,
        text: chunk.text,
        voice: ttsVoice.value,
        rate: ttsRate.value,
      });
    } catch (e) {
      console.warn("[tts] speak failed", e);
      ttsError.value = friendlyError(String(e));
      ttsSpeaking.value = false;
      activeId = null;
    }
  }
}

function playNext() {
  activeId = null;
  ttsPlaying.value = false;
  requestNext();
}

function rememberPosition(force = false) {
  if (!force && !ttsSpeaking.value) return;
  const block = speakingBlock ?? (queue[0]?.block ?? null);
  if (!block || !block.isConnected) return;
  const info = currentBlockInfo(block);
  if (!info) return;
  ttsReminder.value = {
    section: info.section,
    index: info.index,
    text: blockText(block),
    sentIndex: speakingSentIndex,
  };
  ttsReminderText.value = ttsCurrentText.value;
}

export function clearReminder() {
  ttsReminder.value = null;
  ttsReminderText.value = "";
}

export function handleManualPageChange() {
  if (followPaused) return;
  const active = speakingBlock && speakingBlock.isConnected;
  if (!active && !ttsReminder.value) return;
  rememberPosition(true);
  if (ttsSpeaking.value && wantMore) {
    followPaused = true;
    cancelFollow();
  }
}

export async function resumeSpeak() {
  const loc = ttsReminder.value;
  const text = loc?.text ?? "";
  clearReminder();
  followPaused = false;
  const block = speakingBlock && speakingBlock.isConnected ? speakingBlock : null;
  if (ttsSpeaking.value && wantMore && block) {
    const sent = speakingSentIndex;
    highlightSentence(block, sent);
    await followSentence(block, sent);
    return;
  }
  if (loc) {
    const target = await revealBlock(loc);
    if (target && target.isConnected) {
      const sent = loc.sentIndex ?? 0;
      highlightSentence(target, sent);
      await followSentence(target, sent);
      return;
    }
  }
  await speakFromLocation(loc, text);
}

async function speakFromLocation(loc: BlockLocation | null, text: string) {
  if (recallTimer) {
    clearTimeout(recallTimer);
    recallTimer = null;
  }
  wantMore = false;
  ttsSpeaking.value = false;
  ttsPlaying.value = false;
  runGen += 1;
  activeId = null;
  queue = [];
  releasePending();
  if (audio) audio.pause();
  invoke("tts_cancel").catch(() => {});
  followPaused = false;
  let block: Element | null = null;
  let startSent = 0;
  if (loc) {
    block = await goToBlock(loc);
    startSent = loc.sentIndex ?? 0;
  } else {
    const first = pageStartChunk();
    if (first) {
      block = first.block;
      startSent = first.sentIndex;
    }
  }
  await delay(280);
  if (!block || !block.isConnected) {
    const first = pageStartChunk();
    block = first?.block ?? adjacentBlock(null, 1);
    startSent = first?.sentIndex ?? 0;
  }
  if (!block) return;
  await followSentence(block, startSent);
  speakingBlock = block;
  speakingSentIndex = startSent;
  spokenCursor.set(block, startSent - 1);
  ttsProgress.value = { done: 0, total: 0 };
  ttsError.value = "";
  ttsCurrentText.value = text || blockText(block);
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

export function speakFromPageStart() {
  if (ttsSpeaking.value) return;
  clearReminder();
  void speakFromLocation(null, "");
}

export async function startSpeak() {
  if (ttsSpeaking.value) return;
  clearReminder();
  await speakFromLocation(null, "");
}

export function pauseSpeak() {
  followPaused = false;
  runGen += 1;
  if (recallTimer) {
    clearTimeout(recallTimer);
    recallTimer = null;
  }
  wantMore = false;
  ttsSpeaking.value = false;
  ttsPlaying.value = false;
  activeId = null;
  audio?.pause();
  invoke("tts_cancel").catch(() => {});
  rememberPosition(true);
  clearHighlight();
}

export async function speakFromBlock(delta: 1 | -1) {
  const from = currentBlock();
  const block = adjacentBlock(from, delta);
  if (!block) return;
  const order = docOrderBlocks();
  const fromIdx = order.indexOf(from as Element);
  const toIdx = order.indexOf(block);
  if (fromIdx >= 0 && toIdx >= 0) {
    if (delta > 0) {
      for (let i = fromIdx; i < toIdx; i += 1) spokenCursor.set(order[i], 9999);
      queue = queue.filter((c) => (spokenCursor.get(c.block) ?? 0) < 9999);
    } else {
      const cur = spokenCursor.get(block) ?? -1;
      if (cur >= 9999) spokenCursor.set(block, -1);
      for (let i = toIdx + 1; i < order.length; i += 1) {
        const skip = spokenCursor.get(order[i]);
        if (skip !== undefined && skip >= 9999) spokenCursor.set(order[i], -1);
      }
    }
  }
  clearReminder();
  followPaused = false;
  wantMore = false;
  ttsSpeaking.value = false;
  ttsPlaying.value = false;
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
  speakingSentIndex = 0;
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
  clearReminder();
  followPaused = false;
  runGen += 1;
  if (recallTimer) {
    clearTimeout(recallTimer);
    recallTimer = null;
  }
  wantMore = false;
  ttsSpeaking.value = false;
  ttsPlaying.value = false;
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
  clearHighlight();
}

export function setTtsVoice(v: string) {
  ttsVoice.value = v;
  localStorage.setItem("hreader:tts-voice", v);
  if (findVoice(v)?.system) systemFailed = false;
  if (ttsSpeaking.value) {
    const block = speakingBlock;
    if (block && block.isConnected) {
      const info = currentBlockInfo(block);
      if (info) {
        const loc = { section: info.section, index: info.index, text: blockText(block) };
        const text = ttsCurrentText.value;
        followPaused = false;
        void speakFromLocation(loc, text);
        return;
      }
    }
    pauseSpeak();
  }
}

export function setTtsRate(r: string) {
  ttsRate.value = r;
  localStorage.setItem("hreader:tts-rate", r);
  if (ttsSpeaking.value) {
    const block = speakingBlock;
    if (block && block.isConnected) {
      const info = currentBlockInfo(block);
      if (info) {
        const loc = { section: info.section, index: info.index, text: blockText(block) };
        const text = ttsCurrentText.value;
        followPaused = false;
        void speakFromLocation(loc, text);
        return;
      }
    }
    pauseSpeak();
  }
}

export function useTts() {
  const offPageChange = onPageChange((page, programmatic) => {
    if (programmatic) return;
    if (followPaused) return;
    if (!speakingBlock && !ttsSpeaking.value && !ttsReminder.value) return;
    console.debug("[tts] manual page change, remember and pause follow", page);
    handleManualPageChange();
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
    ttsError,
    ttsCurrentText,
    ttsProgress,
    ttsPlaying,
    ttsRateOptions,
    ttsReminder,
    ttsReminderText,
    startSpeak,
    pauseSpeak,
    stopSpeak,
    speakFromBlock,
    resumeSpeak,
    speakFromPageStart,
    setTtsVoice,
    setTtsRate,
    loadSystemVoices,
  };
}
