// Optional Telegram approval. Without it, approve locally: node agent.mjs approve
import { readFileSync } from "node:fs";
import { DATA, readJSON, writeJSON } from "./store.mjs";
import { join } from "node:path";

const base = () => `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;
export const has = () => !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);

export async function notify(text) {
  if (!has()) return;
  await fetch(base() + "/sendMessage", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text }) });
}

export async function sendVideo(file, caption) {
  const form = new FormData();
  form.set("chat_id", process.env.TELEGRAM_CHAT_ID);
  form.set("caption", caption.slice(0, 1000));
  form.set("video", new Blob([readFileSync(file)], { type: "video/mp4" }), "video.mp4");
  const r = await fetch(base() + "/sendVideo", { method: "POST", body: form });
  if (!r.ok) throw new Error("telegram sendVideo: " + (await r.text()));
}

// Reads new messages. Returns "approve", "reject", or null. Anything else you type is returned as {edit: text}.
const OFFSET = join(DATA, "telegram-offset.json");
export async function checkReply() {
  if (!has()) return null;
  const off = readJSON(OFFSET, { n: 0 }).n;
  const j = await (await fetch(`${base()}/getUpdates?offset=${off}`)).json();
  let answer = null;
  for (const u of j.result || []) {
    writeJSON(OFFSET, { n: u.update_id + 1 });
    const text = u.message?.text?.trim();
    if (!text || String(u.message.chat.id) !== String(process.env.TELEGRAM_CHAT_ID)) continue;
    if (/^(ok|yes|approve|approved|👍)$/i.test(text)) answer = "approve";
    else if (/^(no|reject|skip)$/i.test(text)) answer = "reject";
    else answer = { edit: text };
  }
  return answer;
}

export async function findChatId() {
  const j = await (await fetch(`${base()}/getUpdates`)).json();
  return (j.result || []).map((u) => u.message?.chat?.id).find(Boolean);
}
