import { getAllWebviewWindows, WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";

const pendingLabels = new Set<string>();

export function readerKeyOf(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase();
}

async function reserveWindowLabel(prefix: string): Promise<string> {
  const labels = new Set((await getAllWebviewWindows()).map((w) => w.label));
  let index = 0;
  while (labels.has(`${prefix}-${index}`) || pendingLabels.has(`${prefix}-${index}`)) {
    index += 1;
  }
  const label = `${prefix}-${index}`;
  pendingLabels.add(label);
  return label;
}

export async function openReaderWindow(path: string, id: string, title?: string): Promise<void> {
  const label = await reserveWindowLabel("reader");
  const params = new URLSearchParams();
  params.set("book", path);
  params.set("id", id);
  params.set("label", label);

  const devUrl = import.meta.env.VITE_DEV_SERVER_URL as string | undefined;
  const url = devUrl ? `${devUrl}?${params.toString()}` : `?${params.toString()}`;

  const win = new WebviewWindow(label, {
    url,
    title: title ?? "HReader",
    width: 900,
    height: 700,
    minWidth: 480,
    minHeight: 480,
    center: true,
    resizable: true,
    decorations: false,
    titleBarStyle: "overlay",
    hiddenTitle: true,
  });
  win.once("tauri://created", () => {
    pendingLabels.delete(label);
  });
  win.once("tauri://error", (e) => {
    pendingLabels.delete(label);
    console.error("[window] create reader window failed", e);
  });
}

export function readerBookParams(): { path: string; id: string } | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const path = params.get("book");
    if (!path) return null;
    return { path, id: params.get("id") ?? "" };
  } catch {
    return null;
  }
}

export function isReaderWindow(): boolean {
  try {
    return getCurrentWindow().label.startsWith("reader");
  } catch {
    return false;
  }
}

export async function destroyCurrentWindow(): Promise<void> {
  await getCurrentWindow().destroy();
}

export function buildWindowToken(label: string): string {
  return `${label}-${Date.now().toString(36)}`;
}