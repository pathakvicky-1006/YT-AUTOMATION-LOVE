// The pipeline steps. Each takes the run state `s`, saves its result on it, and throws if it fails.
import { rmSync } from "node:fs";
import { cfg, list, topics, lessons, DATA, readJSON, writeJSON } from "./lib/store.mjs";
import { ask, askJSON, prompt } from "./lib/llm.mjs";
import * as yt from "./lib/youtube.mjs";
import * as tg from "./lib/telegram.mjs";
import { makeVideo, contactSheet, videoLength } from "./lib/video.mjs";
import { join } from "node:path";

export const posted = list("posted"); // videos this agent uploaded
const bullet = (a) => (a.length ? a.map((x) => "- " + x).join("\n") : "(none yet)");

// 1. Find recent short videos in the niche that beat their channel size.
export async function research(s) {
  const c = cfg();
  if (process.env.MOCK) {
    s.outliers = [{ title: "Why your phone gets hot", channel: "Demo", views: 900000, subs: 20000, score: 45 }];
    return s.note("research (mock)");
  }
  if (!yt.hasKey()) throw new Error("YT_API_KEY missing in .env (needed for research).");
  const all = new Map();
  for (const q of c.research.searches) {
    try { for (const v of await yt.findOutliers(q, c.research)) all.set(v.id, v); }
    catch (e) { s.note(`search "${q}" failed: ${e.message}`); }
  }
  s.outliers = [...all.values()].sort((a, b) => b.score - a.score).slice(0, c.research.topN);
  if (!s.outliers.length) throw new Error("Research found nothing. Try different searches in config.json.");
  s.note(`research: ${s.outliers.length} outliers, best score ${s.outliers[0].score}x`);
}

// 2. Choose a topic we have not made yet.
export async function strategy(s) {
  const c = cfg();
  s.plan = await askJSON(prompt("strategy", {
    channel: c.channel, niche: c.niche, audience: c.audience,
    outliers: bullet(s.outliers.map((o) => `"${o.title}" (${o.views} views, ${o.score}x)`)),
    made: bullet(topics.get()), lessons: bullet(lessons.get()),
  }), { mock: { topic: "Why phones get hot while charging", angle: "The battery is fighting itself", hook: "Your phone is secretly burning energy just to charge.", why: "mock" } });
  s.note("topic: " + s.plan.topic);
}

// 3. Write the script.
export async function script(s) {
  const c = cfg();
  s.script = await askJSON(prompt("script", {
    channel: c.channel, language: c.language, audience: c.audience, topic: s.plan.topic, angle: s.plan.angle, hook: s.plan.hook,
    tone: c.script.tone || "clear and engaging", minWords: c.script.minWords, maxWords: c.script.maxWords, lessons: bullet(lessons.get()),
    feedback: s.feedback ? "\nFix these problems from the fact-check:\n" + s.feedback : "",
  }), { mock: { title: "Why your phone gets hot", lines: ["Your phone is burning energy just to charge.", "Inside, lithium ions are pushed through a tiny wall.", "That push makes friction.", "Friction makes heat.", "But here's the part most people get wrong.", "Fast chargers push even harder.", "So the heat is the price of speed.", "And that is why it feels warm when"] } });
  const words = s.script.lines.join(" ").split(/\s+/).length;
  s.note(`script: ${s.script.lines.length} lines, ${words} words`);
}

// 4. Fact-check with web search. Asks for a rewrite up to maxRewrites times.
export async function factcheck(s) {
  const c = cfg();
  if (c.script.factCheck === false) return s.note("fact-check skipped (config)");
  for (let round = 0; round <= c.script.maxRewrites; round++) {
    const r = await askJSON(prompt("factcheck", { topic: s.plan.topic, script: s.script.lines.map((l, i) => `${i + 1}. ${l}`).join("\n") }),
      { tools: "WebSearch,WebFetch", mock: { ok: true, problems: [] } });
    if (r.ok) return s.note(round ? `fact-check passed after ${round} rewrite(s)` : "fact-check passed");
    s.note("fact-check problems: " + r.problems.join(" | "));
    if (round === c.script.maxRewrites) throw new Error("Fact-check still failing after rewrites: " + r.problems.join("; "));
    s.feedback = r.problems.join("\n");
    await script(s);
  }
}

// 5. Build the video.
export async function video(s) {
  s.videoFile = makeVideo(s.id, s.script.lines);
  s.sheet = contactSheet(s.id);
  s.note(`video: ${videoLength(s.id).toFixed(1)}s -> ${s.videoFile}`);
  if (videoLength(s.id) > 60) s.note("WARNING: longer than 60s, YouTube will not treat it as a Short. Lower maxWords in config.json.");
}

// 6. Title, description, tags.
export async function caption(s) {
  s.meta = await askJSON(prompt("caption", { topic: s.plan.topic, script: s.script.lines.join("\n") }),
    { mock: { title: s.script.title, description: "Mock description #Shorts", tags: ["tech", "shorts"] } });
  s.note("title: " + s.meta.title);
}

// 7. Ask you. Returns when approved (or sets s.waiting so the next `tick` retries).
export async function approval(s) {
  if (!cfg().publish.requireApproval) { s.approved = true; return; }
  if (s.approved) return;
  if (!s.asked) {
    s.asked = true; s.save();
    const text = `New Short ready: ${s.meta.title}\nReply "ok" to schedule it, "no" to drop it, or type what to change.`;
    if (tg.has() && !process.env.MOCK) { await tg.sendVideo(s.videoFile, text); s.note("sent to Telegram"); }
    else s.note(`waiting for you. Watch ${s.videoFile} then run: node agent.mjs approve ${s.id}`);
  }
  const a = await tg.checkReply();
  if (a === "approve") s.approved = true;
  else if (a === "reject") { s.rejected = true; s.mark("publish"); s.note("rejected, dropped"); }
  else if (a?.edit) { s.feedback = a.edit; s.asked = false; s.done = s.done.filter((x) => !["script", "factcheck", "video", "caption"].includes(x)); s.note("edit requested: " + a.edit); }
  s.save();
}

// 8. Upload and schedule on the next free day.
export async function publish(s) {
  if (s.rejected) return;
  const p = cfg().publish, taken = posted.get().map((x) => x.publishAt.slice(0, 10));
  const day = new Date(); day.setDate(day.getDate() + 1);
  if (p.startDate && new Date(p.startDate) > day) day.setTime(new Date(p.startDate).getTime());
  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  let when;
  for (;;) { when = new Date(`${fmt(day)}T${p.postTime}:00`); if (!taken.includes(when.toISOString().slice(0, 10))) break; day.setDate(day.getDate() + 1); }
  const publishAt = when.toISOString();
  const videoId = process.env.MOCK ? "MOCKID" : await yt.upload(s.videoFile, { ...s.meta, publishAt, madeForKids: p.madeForKids });
  posted.add({ run: s.id, videoId, publishAt, topic: s.plan.topic, hook: s.plan.hook, title: s.meta.title, checked: false });
  topics.add(s.plan.topic);
  s.videoId = videoId;
  rmSync(join(DATA, "video", s.id), { recursive: true, force: true }); // free space (matters when data/ lives in git)
  s.note(`scheduled ${videoId} for ${publishAt}`);
  await tg.notify(`Scheduled: ${s.meta.title} (${publishAt.slice(0, 16).replace("T", " ")} UTC)`).catch(() => {});
}

// Later: look at results 3+ days after posting and save a lesson for the future.
export async function learn() {
  const all = posted.get(), done = all.filter((x) => x.checked && x.stats);
  let changed = false;
  for (const v of all) {
    if (v.checked || Date.now() < new Date(v.publishAt).getTime() + 3 * 864e5) continue;
    const stats = await yt.analytics(v.videoId, v.publishAt.slice(0, 10));
    const avg = done.length ? done.slice(-10).reduce((a, x) => a + x.stats.views, 0) / Math.min(done.length, 10) : null;
    v.stats = stats; v.checked = true; changed = true;
    if (avg) {
      const verdict = stats.views >= 2 * avg ? "much better" : stats.views <= 0.5 * avg ? "much worse" : null;
      if (verdict) {
        const r = await askJSON(prompt("lesson", { verdict, topic: v.topic, hook: v.hook, title: v.title, stats, average: Math.round(avg) + " views" }), { mock: { rule: "mock" } });
        lessons.add(r.rule); console.log(`lesson (${verdict}): ${r.rule}`);
      }
    }
  }
  if (changed) writeJSON(join(DATA, "posted.json"), all);
  return changed;
}
