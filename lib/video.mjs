// Video maker: text-on-colour scenes + voice-over, stitched with ffmpeg. 1 script line = 1 scene.
// Needs: ffmpeg + ffprobe on PATH, and a TTS command (default: edge-tts, `pip install edge-tts`).
// Set MOCK=1 to use silent audio.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cfg, DATA } from "./store.mjs";

const run = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"] }).toString();

function findFont() {
  const c = cfg().video.fontFile;
  if (c && existsSync(c)) return c;
  const guesses = ["C:/Windows/Fonts/arialbd.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"];
  const f = guesses.find(existsSync);
  if (!f) throw new Error('No font found. Set "video.fontFile" in config.json to a .ttf path.');
  return f;
}

const wrap = (text, width = 20) => {
  const out = []; let line = "";
  for (const w of text.split(/\s+/)) {
    if ((line + " " + w).trim().length > width) { out.push(line.trim()); line = w; } else line += " " + w;
  }
  if (line.trim()) out.push(line.trim());
  return out.join("\n");
};

const duration = (f) => parseFloat(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]));

function speak(text, out) {
  const v = cfg().video;
  if (process.env.MOCK) {
    run("ffmpeg", ["-y", "-f", "lavfi", "-i", `anullsrc=r=24000:cl=mono`, "-t", String(Math.max(1.5, text.split(/\s+/).length * 0.35)), out]);
    return;
  }
  run(v.ttsCommand, ["--voice", v.voice, "--text", text, "--write-media", out]);
}

// lines: ["Spoken text", ...] -> returns path to the mp4
export function makeVideo(id, lines) {
  const v = cfg().video, dir = join(DATA, "video", id);
  mkdirSync(dir, { recursive: true });
  const font = findFont().replace(/\\/g, "/").replace(/:/g, "\\:");
  const clips = [];
  lines.forEach((line, i) => {
    const spoken = line.replace(/\[([^|\]]+)\|[^\]]+\]/g, "$1"); // [spoken|SHOWN] -> spoken
    const shown = line.replace(/\[[^|\]]+\|([^\]]+)\]/g, "$1");
    const audio = join(dir, `a${i}.mp3`), txt = join(dir, `t${i}.txt`), clip = join(dir, `c${i}.mp4`);
    speak(spoken, audio);
    writeFileSync(txt, wrap(shown));
    const d = (duration(audio) + 0.25).toFixed(2);
    const vf = `drawtext=fontfile='${font}':textfile='${txt.replace(/\\/g, "/").replace(/:/g, "\\:")}':fontsize=76:fontcolor=${v.textColor}:` +
      `x=(w-text_w)/2:y=(h-text_h)/2:line_spacing=18:borderw=3:bordercolor=black`;
    run("ffmpeg", ["-y", "-f", "lavfi", "-i", `color=c=${v.background}:s=${v.width}x${v.height}:d=${d}:r=30`, "-i", audio, "-vf", vf,
      "-af", "apad", "-t", d, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "44100", "-ac", "2", clip]);
    clips.push(clip);
  });
  const list = join(dir, "list.txt");
  writeFileSync(list, clips.map((c) => `file '${c.replace(/\\/g, "/")}'`).join("\n"));
  const out = join(dir, "final.mp4");
  run("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", out]);
  return out;
}

// A single contact-sheet image so you (or the agent) can glance at all scenes at once.
export function contactSheet(id) {
  const dir = join(DATA, "video", id), out = join(dir, "sheet.jpg");
  run("ffmpeg", ["-y", "-i", join(dir, "final.mp4"), "-vf", "fps=1/3,scale=180:-1,tile=6x3", "-frames:v", "1", out]);
  return out;
}

export const videoLength = (id) => duration(join(DATA, "video", id, "final.mp4"));
