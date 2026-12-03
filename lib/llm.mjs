// The "brain". Two providers, chosen by "provider" in config.json:
//   gemini (default) - Google Gemini REST API, free tier, needs GEMINI_API_KEY. Works on GitHub Actions.
//   claude           - Claude Code CLI in headless mode (needs a paid Claude login on that machine).
// Set MOCK=1 to use canned answers (for testing the pipeline without any AI).
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cfg, ROOT } from "./store.mjs";

const win = process.platform === "win32";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Gemini ----------
async function runGemini(text, { tools = "", json = false } = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY missing. Get a free key at aistudio.google.com and put it in .env / GitHub secrets.");
  const model = cfg().model || "gemini-2.5-flash";
  const base = process.env.GEMINI_BASE || "https://generativelanguage.googleapis.com";
  const body = { contents: [{ role: "user", parts: [{ text }] }], generationConfig: { temperature: 0.9 } };
  if (tools.includes("WebSearch")) body.tools = [{ google_search: {} }]; // cannot be combined with JSON mode
  else if (json) body.generationConfig.responseMimeType = "application/json";
  let last = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(`${base}/v1beta/models/${model}:generateContent`, { method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      const out = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
      if (out) return out;
      last = "empty answer (" + (j.candidates?.[0]?.finishReason || j.promptFeedback?.blockReason || "unknown") + ")";
    } else {
      last = `Gemini ${r.status}: ${j.error?.message || ""}`.slice(0, 300);
      if (![429, 500, 503].includes(r.status)) break; // not worth retrying
    }
    await sleep(4000 * (attempt + 1));
  }
  throw new Error(last);
}

// ---------- Claude Code CLI ----------
function runClaude(prompt, { tools = "" } = {}) {
  return new Promise((resolve, reject) => {
    const args = ["-p", "--output-format", "json", "--model", cfg().model || "sonnet", "--no-session-persistence"];
    if (tools) args.push("--allowedTools", tools);
    const p = spawn("claude", args, { shell: win, windowsHide: true });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => reject(new Error("Could not start the claude CLI. Is Claude Code installed and logged in? " + e.message)));
    p.on("close", (code) => {
      try {
        const j = JSON.parse(out);
        if (j.is_error) return reject(new Error(j.result || "claude error"));
        resolve(String(j.result ?? ""));
      } catch { reject(new Error(`claude exited ${code}: ${(err || out).slice(0, 500)}`)); }
    });
    p.stdin.end(prompt);
  });
}

const run = (p, o) => ((cfg().provider || "gemini") === "claude" ? runClaude(p, o) : runGemini(p, o));

// Fill {{placeholders}} in prompts/<name>.md
export function prompt(name, vars = {}) {
  let t = readFileSync(join(ROOT, "prompts", name + ".md"), "utf8");
  for (const [k, v] of Object.entries(vars)) t = t.replaceAll(`{{${k}}}`, typeof v === "string" ? v : JSON.stringify(v, null, 1));
  return t;
}

function extractJSON(text) {
  const s = text.indexOf("{"), e = text.lastIndexOf("}");
  if (s < 0 || e < s) throw new Error("No JSON in answer: " + text.slice(0, 200));
  return JSON.parse(text.slice(s, e + 1));
}

// ask -> plain text. askJSON -> parsed object (retries once if the answer isn't valid JSON).
export async function ask(p, opts) {
  if (process.env.MOCK) return "mock";
  return run(p, opts);
}
export async function askJSON(p, opts = {}) {
  if (process.env.MOCK) return opts.mock;
  const full = p + "\n\nReply with ONLY one valid JSON object. No markdown fences, no commentary.";
  try { return extractJSON(await run(full, { ...opts, json: true })); }
  catch (e) {
    if (/missing|Gemini 4|Could not start/.test(e.message)) throw e; // config problems: do not retry
    return extractJSON(await run(full + "\nYour last answer was not valid JSON. Try again.", { ...opts, json: true }));
  }
}
