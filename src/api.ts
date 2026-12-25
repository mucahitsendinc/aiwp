import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { tx } from "./i18n";

export type Status =
  | { state: "starting" }
  | { state: "qr"; code: string; timeout_secs: number }
  | { state: "connected" }
  | { state: "disconnected" }
  | { state: "logged_out" };

export type Chat = {
  jid: string; name: string; is_group: boolean; last_ts: number; last_preview: string;
  unread: number; pinned: boolean; archived: boolean; muted_until: number;
  phone: string; favorite: boolean; labels: string; urgency: number; urgency_reason: string; last_from: string; last_me: boolean; last_status: number;
};
export type Label = { id: string; name: string; color: number };
export type Member = { jid: string; user: string; phone: string; admin: boolean; name: string; saved: boolean };
export type GroupInfo = { subject: string; description: string; creation_time: number; members: Member[]; am_admin: boolean; locked: boolean; announce: boolean; ephemeral: number };
export type CommonGroup = { jid: string; name: string; members: string };
export type PollOpt = { name: string; count: number; voters: string[]; mine: boolean };
export type PollState = { options: PollOpt[]; multi: boolean; voters: number; known: boolean };
export type StatusGroup = { sender: string; name: string; last_ts: number; count: number };
export type Channel = { jid: string; name: string; subscribers: number; verified: boolean; last_ts: number; last_preview: string; unread: number };
export type ChannelMeta = { subscribers: number; description: string; pic: string };
export type Preview = { url: string; title: string; description: string; image: string; site: string };
export type Person = { name: string; phone: string; saved: boolean };

export type Msg = {
  chat: string; id: string; sender: string; sender_name: string; from_me: boolean; ts: number;
  kind: "text" | "poll" | "image" | "video" | "audio" | "ptt" | "document" | "sticker" | "location" | "contact" | "other";
  text: string; quoted_id: string; quoted_text: string; quoted_sender: string; mentions_me: boolean; deleted: boolean; reactions: string;
  status: number; has_media: boolean; media_path: string; edited?: boolean; starred?: boolean; pinned?: boolean;
};

export type Provider = {
  id: string; name: string; kind: "openai" | "anthropic" | "cli";
  base_url: string; api_key: string; model: string; command: string;
};
export type AiConfig = { providers: Provider[]; active: string };
export type ChatMsg = { role: "user" | "assistant" | "system"; content: string; images?: string[] };

export const api = {
  status: () => invoke<Status>("get_status"),
  chats: (query = "", archived = false) => invoke<Chat[]>("list_chats", { query, archived }).then((l) => { const seen = new Set<string>(); return l.filter((c) => !seen.has(c.jid) && !!seen.add(c.jid)); }),
  messages: (chat: string, beforeTs?: number, limit = 60) =>
    invoke<Msg[]>("get_messages", { chat, beforeTs, limit }),
  search: (query: string) => invoke<Msg[]>("search_messages", { query }),
  me: () => invoke<string>("my_jid"),
  myLid: () => invoke<string>("my_lid"),
  sendText: (chat: string, text: string, quoteId?: string, mentions?: string[]) =>
    invoke<void>("send_text", { chat, text, quoteId, mentions }),
  sendFile: (chat: string, path: string, o: { caption?: string; asSticker?: boolean; voice?: boolean; quoteId?: string } = {}) =>
    invoke<void>("send_file", { chat, path, caption: o.caption, asSticker: o.asSticker, voice: o.voice, quoteId: o.quoteId }),
  markRead: (chat: string) => invoke<void>("mark_read", { chat }),
  react: (chat: string, id: string, emoji: string) => invoke<void>("react", { chat, id, emoji }),
  revoke: (chat: string, id: string) => invoke<void>("revoke_message", { chat, id }),
  typing: (chat: string, typing: boolean) => invoke<void>("send_typing", { chat, typing }),
  pin: (chat: string, pinned: boolean) => invoke<void>("pin_chat", { chat, pinned }),
  archive: (chat: string, archived: boolean) => invoke<void>("archive_chat", { chat, archived }),
  download: (chat: string, id: string) => invoke<string>("download_media", { chat, id }),
  logout: () => invoke<void>("logout"),
  resolvePeople: (jids: string[]) => invoke<Record<string, Person>>("resolve_people", { jids }),
  resolveUnknownLids: () => invoke<void>("resolve_unknown_lids"),
  profilePic: (jid: string) => invoke<string>("profile_pic", { jid }),
  labels: () => invoke<Label[]>("list_labels"),
  setFavorite: (chat: string, favorite: boolean) => invoke<void>("set_favorite", { chat, favorite }),
  ttsStatus: () => invoke<{ installed: boolean; voice: boolean; installing: boolean; voice_path: string }>("tts_status"),
  ttsInstall: () => invoke<void>("tts_install"),
  ttsSetVoice: (path: string) => invoke<void>("tts_set_voice", { path }),
  ttsSpeak: (text: string, lang: string) => invoke<string>("tts_speak", { text, lang }),
  transcribeAudio: (path: string) => invoke<string>("transcribe_audio", { path }),
  editMessage: (chat: string, id: string, text: string) => invoke<void>("edit_message", { chat, id, text }),
  starMessage: (chat: string, id: string, starred: boolean) => invoke<void>("star_message", { chat, id, starred }),
  privacyGet: () => invoke<{ category: string; value: string }[]>("privacy_get"),
  privacySet: (category: string, value: string) => invoke<void>("privacy_set", { category, value }),
  blocklist: () => invoke<{ jid: string; name: string }[]>("blocklist"),
  callStart: (chat: string) => invoke<string>("call_start", { chat }),
  callAccept: (callId: string) => invoke<void>("call_accept", { callId }),
  callReject: (callId: string) => invoke<void>("call_reject", { callId }),
  callHangup: (callId: string) => invoke<void>("call_hangup", { callId }),
  callMute: (callId: string, muted: boolean) => invoke<void>("call_mute", { callId, muted }),
  pinMessage: (chat: string, id: string, pinned: boolean) => invoke<void>("pin_message", { chat, id, pinned }),
  pinnedMessages: (chat: string) => invoke<Msg[]>("pinned_messages", { chat }),
  starredMessages: () => invoke<Msg[]>("starred_messages"),
  createGroup: (subject: string, participants: string[]) => invoke<string>("create_group", { subject, participants }),
  groupInviteLink: (jid: string, reset: boolean) => invoke<string>("group_invite_link", { jid, reset }),
  groupSetOption: (jid: string, option: "locked" | "announce" | "ephemeral", value: number) => invoke<void>("group_set_option", { jid, option, value }),
  markUnread: (chat: string) => invoke<void>("mark_unread", { chat }),
  mute: (chat: string, untilMs: number) => invoke<void>("mute_chat", { chat, untilMs }),
  block: (chat: string, blocked: boolean) => invoke<void>("block_chat", { chat, blocked }),
  clearChat: (chat: string) => invoke<void>("clear_chat", { chat }),
  deleteChat: (chat: string) => invoke<void>("delete_chat", { chat }),
  exportChat: (chat: string, path: string, title: string) => invoke<number>("export_chat", { chat, path, title }),
  deleteLocal: (chat: string, id: string) => invoke<void>("delete_message_local", { chat, id }),
  forward: (chat: string, id: string, toChat: string) => invoke<void>("forward_message", { chat, id, toChat }),
  resync: () => invoke<boolean>("resync_app_state"),
  requestHistory: () => invoke<void>("request_history"),
  loadOlder: (chat: string) => invoke<boolean>("load_older", { chat }),
  groupInfo: (jid: string) => invoke<GroupInfo>("group_info", { jid }),
  commonGroups: (jid: string) => invoke<CommonGroup[]>("common_groups", { jid }),
  groupSetSubject: (jid: string, subject: string) => invoke<void>("group_set_subject", { jid, subject }),
  groupLeave: (jid: string) => invoke<void>("group_leave", { jid }),
  groupParticipant: (jid: string, member: string, action: "remove" | "promote" | "demote") => invoke<void>("group_participant", { jid, member, action }),
  groupSetPicture: (jid: string, path: string) => invoke<void>("group_set_picture", { jid, path }),
  sendContact: (chat: string, name: string, phone: string) => invoke<void>("send_contact", { chat, name, phone }),
  sendPoll: (chat: string, question: string, options: string[], multi: boolean) => invoke<void>("send_poll", { chat, question, options, multi }),
  fetchOldStickers: () => invoke<number>("fetch_old_stickers"),
  recentStickers: () => invoke<string[]>("recent_stickers"),
  linkPreview: (url: string) => invoke<Preview | null>("link_preview", { url }),
  setUrgency: (chat: string, score: number, reason: string) => invoke<void>("set_urgency", { chat, score, reason }),
  setMyPicture: (path: string) => invoke<void>("set_my_picture", { path }),
  saveMedia: (src: string, place: string, name: string) => invoke<string>("save_media", { src, place, name }),
  messageReceipts: (chat: string, id: string) => invoke<{ name: string; delivered: number; read: number }[]>("message_receipts", { chat, id }),
  readDocText: (path: string) => invoke<string>("read_doc_text", { path }),
  thumb: (path: string, size = 480) => invoke<string>("thumb", { path, size }),
  fileStats: (paths: string[]) => invoke<{ path: string; name: string; size: number }[]>("file_stats", { paths }),
  copyFile: (src: string, dst: string) => invoke<void>("copy_file", { src, dst }),
  pollState: (chat: string, id: string) => invoke<PollState>("poll_state", { chat, id }),
  pollVote: (chat: string, id: string, selected: string[]) => invoke<void>("poll_vote", { chat, id, selected }),
  listStatuses: () => invoke<StatusGroup[]>("list_statuses"),
  getStatuses: (sender: string) => invoke<Msg[]>("get_statuses", { sender }),
  listChannels: () => invoke<Channel[]>("list_channels"),
  loadChannel: (chat: string) => invoke<number>("load_channel", { chat }),
  channelMeta: (jid: string) => invoke<ChannelMeta>("channel_meta", { jid }),
  postStatusText: (text: string, color: number) => invoke<void>("post_status_text", { text, color }),
  postStatusImage: (path: string, caption: string) => invoke<void>("post_status_image", { path, caption }),
  readDataUrl: (path: string) => invoke<string>("read_data_url", { path }),
  countFrom: (chat: string, id: string) => invoke<number>("count_from", { chat, id }),
  stickerItems: () => invoke<{ favorites: string[]; recent: string[] }>("sticker_items"),
  favoriteSticker: (path: string) => invoke<string>("favorite_sticker", { path }),
  aiTool: (name: string, args: Record<string, unknown>) => invoke<string>("ai_tool", { name, args }),
  openFile: (path: string) => invoke<void>("open_file", { path }),
  personaGet: (jid: string) => invoke<string>("persona_get", { jid }),
  personaSet: (jid: string, text: string) => invoke<void>("persona_set", { jid, text }),
  personaMaterial: (jid: string) => invoke<string>("persona_material", { jid }),
  subscribePresence: (chat: string) => invoke<void>("subscribe_presence", { chat }),
  refreshQr: () => invoke<void>("refresh_qr"),
  stickers: () => invoke<string[]>("list_stickers"),
  addSticker: (path: string) => invoke<string>("add_sticker", { path }),
  deleteSticker: (path: string) => invoke<void>("delete_sticker", { path }),
  saveTemp: (name: string, data: number[]) => invoke<string>("save_temp", { name, data }),
  aiConfig: () => invoke<AiConfig>("ai_get_config"),
  aiSetConfig: (config: AiConfig) => invoke<void>("ai_set_config", { config }),
  aiDetectCli: () => invoke<Provider[]>("ai_detect_cli"),
  aiRun: (req: string, messages: ChatMsg[], o: { providerId?: string; system?: string } = {}) =>
    invoke<string>("ai_run", { req, messages, providerId: o.providerId, system: o.system }),
  aiCancel: (req: string) => invoke<void>("ai_cancel", { req }),
};

export const fileUrl = (p: string) => convertFileSrc(p);

export function on<T>(event: string, cb: (p: T) => void): Promise<UnlistenFn> {
  return listen<T>(event, (e) => cb(e.payload));
}

// ---- yardımcılar
export const phoneOf = (jid: string) => jid.split("@")[0].split(":")[0];

/** 905321234567 -> +90 532 123 45 67 */
export function formatPhone(d: string) {
  const n = d.replace(/\D/g, "");
  if (!n) return "";
  if (n.startsWith("90") && n.length === 12) return `+90 ${n.slice(2, 5)} ${n.slice(5, 8)} ${n.slice(8, 10)} ${n.slice(10)}`;
  if (n.length >= 11) return `+${n.slice(0, n.length - 10)} ${n.slice(-10, -7)} ${n.slice(-7, -4)} ${n.slice(-4)}`;
  return "+" + n;
}

/** Sohbet başlığı: kayıtlı ad > telefon numarası. Anlamsız LID numarası asla gösterilmez. */
export function chatTitle(c: { jid: string; name: string; phone?: string }) {
  if (c.jid.endsWith("@g.us")) return c.name || tx("Grup");
  if (c.name && !c.name.includes("@") && !/^\+?\d[\d\s]*$/.test(c.name)) return c.name;
  const ph = c.jid.endsWith("@lid") ? c.phone || "" : phoneOf(c.jid);
  return ph ? formatPhone(ph) : "Bilinmeyen numara";
}
export const isNumberTitle = (t: string) => t.startsWith("+") || t === "Bilinmeyen numara";

export function fmtTime(ts: number) {
  if (!ts) return "";
  const d = new Date(ts * 1000), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
  const diff = (now.getTime() - d.getTime()) / 86400000;
  if (diff < 2) return tx("Dün");
  if (diff < 7) return d.toLocaleDateString("tr-TR", { weekday: "long" });
  return d.toLocaleDateString("tr-TR");
}
export const fmtClock = (ts: number) =>
  new Date(ts * 1000).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
export function fmtDay(ts: number) {
  const d = new Date(ts * 1000), now = new Date();
  if (d.toDateString() === now.toDateString()) return tx("Bugün");
  const y = new Date(now.getTime() - 86400000);
  if (d.toDateString() === y.toDateString()) return tx("Dün");
  return d.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
}
export function parseReactions(s: string): { who: string; emoji: string }[] {
  return s.split("\n").filter(Boolean).map((l) => {
    const i = l.lastIndexOf("=");
    return { who: l.slice(0, i), emoji: l.slice(i + 1) };
  });
}
