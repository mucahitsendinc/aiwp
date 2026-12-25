import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";

const KEY = "aiwp.notif";
export type NotifCfg = { on: boolean; preview: boolean };
export const getNotif = (): NotifCfg => { try { return { on: true, preview: true, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return { on: true, preview: true }; } };
export const setNotif = (p: Partial<NotifCfg>) => localStorage.setItem(KEY, JSON.stringify({ ...getNotif(), ...p }));

/** Uygulama arka plandayken gelen mesaj için masaüstü bildirimi gösterir. */
export async function notifyMessage(title: string, body: string) {
  const c = getNotif(); if (!c.on) return;
  try {
    let ok = await isPermissionGranted();
    if (!ok) ok = (await requestPermission()) === "granted";
    if (ok) sendNotification({ title, body: c.preview ? body : "Yeni mesaj" });
  } catch { /* bildirim desteklenmiyor / izin yok */ }
}
