#!/usr/bin/env node
// Usage:
//   node agent.mjs run [--new]   make a new video: research -> ... -> asks for approval
//   node agent.mjs tick          check approval, publish approved videos, learn from old videos (run every 30 min)
//   node agent.mjs approve [id]  approve without Telegram
//   node agent.mjs plan          only research -> fact-checked script (cheap test, no video)
//   node agent.mjs status | login | telegram-id
import "./lib/store.mjs";
import * as A from "./agents.mjs";
import * as yt from "./lib/youtube.mjs";
import * as tg from "./lib/telegram.mjs";
import { runState, latestRunId, newRunId, allRuns, topics, lessons } from "./lib/store.mjs";

const PIPE = ["research", "strategy", "script", "factcheck", "video", "caption", "approval", "publish"];

async function pipeline(steps, id) {
  const s = runState(id);
  console.log(`Run ${s.id}${s.done.length ? " (resuming after " + s.done.at(-1) + ")" : ""}`);
  for (const step of steps) {
    if (s.done.includes(step)) continue;
    console.log("> " + step);
    try { await A[step](s); }
    catch (e) {
      s.note(`${step} FAILED: ${e.message}`);
      await tg.notify(`Agent stopped at "${step}": ${e.message.slice(0, 300)}`).catch(() => {});
      process.exitCode = 1;
      return s;
    }
    if (step === "approval") {
      if (!s.done.includes("caption")) return pipeline(steps, id); // an edit sent us back to rewrite
      if (!s.approved && !s.rejected) return s; // wait: `tick` continues later
    }
    s.mark(step);
  }
  return s;
}

const [cmd, arg] = process.argv.slice(2);
switch (cmd) {
  case "run": await pipeline(PIPE, arg === "--new" ? newRunId() : latestRunId()); break;
  case "plan": {
    const s = await pipeline(PIPE.slice(0, 4), newRunId());
    if (s.script) console.log("\n" + s.script.title + "\n" + s.script.lines.map((l, i) => `${i + 1}. ${l}`).join("\n"));
    break;
  }
  case "tick":
    for (const id of allRuns().slice(-5)) {
      const s = runState(id);
      if (s.done.includes("caption") && !s.done.includes("publish")) await pipeline(PIPE, id);
    }
    if (yt.hasLogin()) await A.learn().catch((e) => console.log("learn failed: " + e.message));
    break;
  case "approve": {
    const s = runState(arg || latestRunId());
    s.approved = true; s.save();
    console.log(`Approved ${s.id}. Run "node agent.mjs tick" to upload it.`);
    break;
  }
  case "login": await yt.login(); break;
  case "telegram-id": console.log((await tg.findChatId()) ? "Put TELEGRAM_CHAT_ID=" + (await tg.findChatId()) + " in .env" : "Message your bot on Telegram first, then run again."); break;
  case "status": {
    console.log(`Topics made: ${topics.get().length} | Lessons: ${lessons.get().length} | Posted: ${A.posted.get().length}`);
    console.log(`YouTube API key: ${yt.hasKey() ? "yes" : "NO"} | YouTube login: ${yt.hasLogin() ? "yes" : "NO"} | Telegram: ${tg.has() ? "yes" : "no (local approve)"}`);
    const last = allRuns().at(-1);
    if (last) { const s = runState(last); console.log(`Last run ${s.id}: ${s.done.join(" > ") || "-"}\n` + s.log.slice(-6).join("\n")); }
    break;
  }
  default: console.log("Commands: run [--new] | plan | tick | approve [id] | status | login | telegram-id");
}
