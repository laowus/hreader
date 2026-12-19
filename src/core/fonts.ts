import { invoke } from "@tauri-apps/api/core";

export interface SystemFontEntry {
  label: string;
  value: string;
  desc: string;
}

interface RawFont {
  name: string;
  family: string;
}

const CJK_PATTERNS =
  /simsun|simhei|simkai|simfang|nsimsun|simyou|kai ?ti|song ?ti|hei ?ti|fang ?song|ming ?liu|pm ?ming|msung|jheng ?hei|ya ?hei|deng ?xian|you ?yuan|stxi|stka|stso|stfa|stzh|stcai|stlit|stxin|stwen|source ?han|lxgw|wenkai|noto (sans|serif) (sc|tc|hk|jp|kr|cjk)|cjk|微軟|微软|華文|华文|新細明|细明|正黑|黑体|黑體|宋体|宋體|楷体|楷體|仿宋|隶书|隸書|幼圆|幼圓|等线|等線|雅黑|中宋|新魏|行楷|彩云|彩雲|琥珀|舒体|舒體|姚体|姚體|汉仪|漢儀|方正|仿宋|新宋|圓|圆|明體|明朝/i;

const SYMBOL_PATTERNS =
  /emoji|symbol|icon|dingbat|webdings|wingdings|marlett|holomdl|segoe ui (symbol|historic)|webdav|undotum|bukyvede|framd|mt extra|bookshelf|references|extb|extg|-ext|ui$/i;

const hasChineseChars = (name: string) => /[\u4e00-\u9fa5]/.test(name);

const CJK_FALLBACK = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';

export function filterUsableFonts(raw: RawFont[]): SystemFontEntry[] {
  const out: SystemFontEntry[] = [];
  const usedFamilies = new Set<string>();
  const usedLabels = new Set<string>();
  for (const item of raw) {
    const family = (item.family || item.name || "").trim();
    if (!family) continue;
    const key = family.toLowerCase();
    if (usedFamilies.has(key)) continue;
    if (SYMBOL_PATTERNS.test(family)) continue;
    if (!CJK_PATTERNS.test(family) && !hasChineseChars(family)) continue;
    usedFamilies.add(key);
    let label = family;
    if (usedLabels.has(label)) {
      label = `${label} (${item.name})`;
    }
    usedLabels.add(label);
    out.push({ label, value: `"${family}", ${CJK_FALLBACK}`, desc: label.slice(0, 2) });
  }
  return out;
}

let cache: SystemFontEntry[] | null = null;

export async function loadSystemFonts(): Promise<SystemFontEntry[]> {
  if (cache) return cache;
  try {
    const raw = await invoke<RawFont[]>("list_system_fonts");
    cache = filterUsableFonts(raw ?? []);
    return cache;
  } catch (err) {
    console.warn("[fonts] list_system_fonts failed:", err);
    return [];
  }
}
