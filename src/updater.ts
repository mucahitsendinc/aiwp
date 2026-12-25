import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

export type UpdateInfo = { version: string; notes: string; update: Update };

/** Yeni sürüm var mı? (GitHub Releases latest.json, imza doğrulamalı). Hata/çevrimdışı → null. */
export async function checkUpdate(): Promise<UpdateInfo | null> {
  try {
    const u = await check();
    return u ? { version: u.version, notes: u.body || "", update: u } : null;
  } catch { return null; }
}

/** İndirir, kurar, yeniden başlatır. `onProgress` 0..100 verir (boyut bilinmiyorsa -1). */
export async function installUpdate(u: Update, onProgress: (pct: number) => void) {
  let total = 0, got = 0;
  await u.downloadAndInstall((e) => {
    if (e.event === "Started") total = e.data.contentLength || 0;
    else if (e.event === "Progress") { got += e.data.chunkLength; onProgress(total ? Math.round((got / total) * 100) : -1); }
    else if (e.event === "Finished") onProgress(100);
  });
  await relaunch();
}
