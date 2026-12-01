// Tiny JSON-file storage + .env loader + config. No dependencies.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DATA = join(ROOT, "data");
export const RUNS = join(DATA, "runs");
mkdirSync(RUNS, { recursive: true });

export function readJSON(file, fallback) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return fallback; }
}
export function writeJSON(file, obj) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(obj, null, 2));
}

// .env -> process.env (existing env vars win)
const envFile = join(ROOT, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith("#") && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

export const cfg = () => readJSON(join(ROOT, "config.json"), {});

// A simple list stored in data/<name>.json
export const list = (name) => ({
  get: () => readJSON(join(DATA, name + ".json"), []),
  add(x) { const a = this.get(); a.push(x); writeJSON(join(DATA, name + ".json"), a); },
});
export const topics = list("topics");   // every topic already made
export const lessons = list("lessons"); // rules learned from past videos

// One run = one video. State is saved after every step so a crash can resume.
const today = () => new Date().toISOString().slice(0, 10);
export const newRunId = () => today() + "-" + Date.now().toString(36).slice(-4);
export const allRuns = () => readdirSync(RUNS).filter((f) => f.endsWith(".json")).sort().map((f) => f.replace(".json", ""));
export const latestRunId = () => allRuns().at(-1) || newRunId();

export function runState(id) {
  const file = join(RUNS, id + ".json");
  const s = readJSON(file, { id, date: today(), done: [], log: [], approved: false });
  s.save = () => { const { save, note, mark, ...plain } = s; writeJSON(file, plain); };
  s.note = (m) => { s.log.push(new Date().toISOString().slice(11, 19) + " " + m); console.log("  " + m); s.save(); };
  s.mark = (step) => { if (!s.done.includes(step)) s.done.push(step); s.save(); };
  return s;
}
