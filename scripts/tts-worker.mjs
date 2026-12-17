import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const extraModules = process.argv[2];
const req = createRequire(
  extraModules
    ? pathToFileURL(`${extraModules.replace(/\/$/, "")}/x.cjs`)
    : import.meta.url,
);

const { MsEdgeTTS, OUTPUT_FORMAT } = await import(
  pathToFileURL(req.resolve("msedge-tts")).href
);

const tts = { instance: null };

function getTts() {
  if (!tts.instance) tts.instance = new MsEdgeTTS();
  return tts.instance;
}

function resetTts() {
  try {
    tts.instance?.close();
  } catch {}
  tts.instance = null;
}

process.stdout.write(JSON.stringify({ ready: true }) + "\n");

const write = (obj) => {
  process.stdout.write(JSON.stringify(obj) + "\n");
};

let queue = Promise.resolve();
let cancelled = false;
let currentVoice = null;

process.stdin.setEncoding("utf8");
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  const lines = buffer.split("\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    handle(msg);
  }
});

process.stdin.on("end", () => {
  try {
    tts.instance?.close();
  } catch {}
  process.exit(0);
});

process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));

const SENT_PUNCT_ONLY =
  /^[\s。！？…!?；;，、：:—”’「」『』（）()《》【】"'\-]*$/;

function sanitizeText(input) {
  return String(input ?? "")
    .replace(/\u00a0|\u3000|\u200b|\u200c|\u200d|\ufeff/g, " ")
    .replace(/\u2014+/g, "，")
    .replace(/\u2015+/g, "，")
    .replace(/\u2013+/g, "，")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s，。！？、；：]+$/, "")
    .trim();
}

async function synthesize({ text, voice, rate, pitch }) {
  const instance = getTts();
  if (voice !== currentVoice) {
    await instance.setMetadata(
      voice,
      OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
      {
        voiceLocale: voice.split("-").slice(0, 2).join("-"),
      },
    );
    currentVoice = voice;
  }
  const { audioStream } = instance.toStream(text, { rate, pitch });
  const chunks = [];
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("朗读引擎响应超时"));
    }, 12000);
    audioStream.on("data", (d) => chunks.push(Buffer.from(d)));
    audioStream.once("end", () => {
      clearTimeout(timer);
      resolve();
    });
    audioStream.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
  return Buffer.concat(chunks);
}

async function synthesizeWithRetry(opts) {
  let lastError;
  const clean = sanitizeText(opts.text);
  if (!clean) return { skip: true };
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const audio = await synthesize({ ...opts, text: clean });
      if (audio.length > 0) return audio;
      if (SENT_PUNCT_ONLY.test(clean)) return { skip: true };
      lastError = new Error("朗读引擎返回空音频");
    } catch (e) {
      lastError = e;
    }
    currentVoice = null;
    resetTts();
    await new Promise((r) => setTimeout(r, 400 * attempt));
  }
  throw lastError ?? new Error("朗读合成失败");
}

function handle(msg) {
  if (msg.type === "cancel") {
    cancelled = true;
    return;
  }
  if (msg.type !== "speak") return;
  cancelled = false;
  const id = msg.id;
  queue = queue.then(async () => {
    if (cancelled) {
      write({ id, done: true });
      return;
    }
    try {
      const audio = await synthesizeWithRetry({
        text: msg.text,
        voice: msg.voice,
        rate: msg.rate ?? "+0%",
        pitch: msg.pitch ?? "+0Hz",
      });
      if (cancelled) {
        write({ id, done: true, cancelled: true });
        return;
      }
      if (audio && typeof audio === "object" && audio.skip) {
        write({ id, skip: true });
        return;
      }
      write({ id, audio: audio.toString("base64") });
    } catch (e) {
      write({ id, error: String(e && e.message ? e.message : e) });
    }
  });
}
