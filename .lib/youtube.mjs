// YouTube: public search with an API key (research), OAuth for upload and analytics (your channel).
import { createServer } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { exec } from "node:child_process";
import { join } from "node:path";
import { DATA, readJSON, writeJSON } from "./store.mjs";

const API = "https://www.googleapis.com/youtube/v3";
const TOKEN = join(DATA, "youtube-token.json");
const SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/yt-analytics.readonly",
  "https://www.googleapis.com/auth/youtube.readonly"].join(" ");

export const hasKey = () => !!process.env.YT_API_KEY;
export const hasLogin = () => !!(process.env.YT_REFRESH_TOKEN || readJSON(TOKEN, null)?.refresh_token);

async function call(path, params, auth) {
  const u = new URL(path.startsWith("http") ? path : API + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const headers = {};
  if (auth) headers.Authorization = "Bearer " + (await accessToken());
  else u.searchParams.set("key", process.env.YT_API_KEY);
  const r = await fetch(u, { headers });
  const j = await r.json();
  if (!r.ok) throw new Error(`YouTube ${path}: ${j.error?.message || r.status}`);
  return j;
}

const seconds = (iso) => { const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/) || []; return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0); };

// Search recent short videos, then score each by views relative to the channel size.
export async function findOutliers(query, { maxAgeDays = 90, perSearch = 15 } = {}) {
  const after = new Date(Date.now() - maxAgeDays * 864e5).toISOString();
  const s = await call("/search", { part: "snippet", q: query, type: "video", videoDuration: "short", order: "viewCount",
    publishedAfter: after, maxResults: perSearch });
  const ids = s.items.map((i) => i.id.videoId);
  if (!ids.length) return [];
  const v = await call("/videos", { part: "snippet,statistics,contentDetails", id: ids.join(",") });
  const chIds = [...new Set(v.items.map((x) => x.snippet.channelId))];
  const c = await call("/channels", { part: "statistics", id: chIds.join(",") });
  const subs = Object.fromEntries(c.items.map((x) => [x.id, +x.statistics.subscriberCount || 0]));
  return v.items
    .map((x) => ({ id: x.id, title: x.snippet.title, channel: x.snippet.channelTitle, views: +x.statistics.viewCount || 0,
      seconds: seconds(x.contentDetails.duration), subs: subs[x.snippet.channelId] || 0 }))
    .filter((x) => x.seconds <= 62)
    .map((x) => ({ ...x, score: +(x.views / Math.max(x.subs, 1000)).toFixed(1) }));
}

// ---- OAuth: run once with `node agent.mjs login` ----
export async function login() {
  const id = process.env.YT_CLIENT_ID, secret = process.env.YT_CLIENT_SECRET;
  if (!id || !secret) throw new Error("Put YT_CLIENT_ID and YT_CLIENT_SECRET in .env first.");
  const port = 53682, redirect = `http://127.0.0.1:${port}/`;
  const url = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: id, redirect_uri: redirect,
    response_type: "code", scope: SCOPES, access_type: "offline", prompt: "consent" });
  const code = await new Promise((resolve) => {
    const srv = createServer((req, res) => {
      const c = new URL(req.url, redirect).searchParams.get("code");
      res.end(c ? "Signed in. You can close this tab." : "No code received.");
      if (c) { srv.close(); resolve(c); }
    }).listen(port, "127.0.0.1");
    console.log("Open this link and sign in:\n" + url);
    const opener = process.platform === "win32" ? `start "" "${url}"` : process.platform === "darwin" ? `open "${url}"` : `xdg-open "${url}"`;
    exec(opener, () => {});
  });
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ code, client_id: id,
    client_secret: secret, redirect_uri: redirect, grant_type: "authorization_code" }) });
  const t = await r.json();
  if (!t.refresh_token) throw new Error("No refresh token: " + JSON.stringify(t));
  writeJSON(TOKEN, { ...t, expires_at: Date.now() + t.expires_in * 1000 });
  console.log("Saved login to data/youtube-token.json");
}

async function accessToken() {
  // On servers / GitHub Actions the refresh token comes from the YT_REFRESH_TOKEN secret.
  const t = process.env.YT_REFRESH_TOKEN ? { refresh_token: process.env.YT_REFRESH_TOKEN, expires_at: 0 } : readJSON(TOKEN, null);
  if (!t?.refresh_token) throw new Error("Not logged in to YouTube. Run: node agent.mjs login (or set YT_REFRESH_TOKEN)");
  if (t.expires_at > Date.now() + 60000) return t.access_token;
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ refresh_token: t.refresh_token,
    client_id: process.env.YT_CLIENT_ID, client_secret: process.env.YT_CLIENT_SECRET, grant_type: "refresh_token" }) });
  const n = await r.json();
  if (!n.access_token) throw new Error("Token refresh failed: " + JSON.stringify(n));
  if (!process.env.YT_REFRESH_TOKEN) writeJSON(TOKEN, { ...t, access_token: n.access_token, expires_at: Date.now() + n.expires_in * 1000 });
  return n.access_token;
}

// Upload as private + publishAt, so YouTube makes it public at that time.
export async function upload(file, { title, description, tags, publishAt, madeForKids }) {
  const meta = { snippet: { title: title.slice(0, 100), description, tags, categoryId: "27" },
    status: { privacyStatus: "private", publishAt, selfDeclaredMadeForKids: !!madeForKids } };
  const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST", headers: { Authorization: "Bearer " + (await accessToken()), "Content-Type": "application/json",
      "X-Upload-Content-Type": "video/mp4", "X-Upload-Content-Length": String(statSync(file).size) }, body: JSON.stringify(meta) });
  if (!init.ok) throw new Error("upload start failed: " + (await init.text()));
  const r = await fetch(init.headers.get("location"), { method: "PUT", headers: { "Content-Type": "video/mp4" }, body: readFileSync(file) });
  const j = await r.json();
  if (!r.ok) throw new Error("upload failed: " + JSON.stringify(j.error || j));
  return j.id;
}

// Views, likes, shares, subs gained, avg % viewed for one of your videos.
export async function analytics(videoId, since) {
  const j = await call("https://youtubeanalytics.googleapis.com/v2/reports", { ids: "channel==MINE", startDate: since,
    endDate: new Date().toISOString().slice(0, 10), metrics: "views,likes,shares,comments,subscribersGained,averageViewPercentage",
    filters: "video==" + videoId }, true);
  const row = j.rows?.[0] || [];
  return Object.fromEntries(j.columnHeaders.map((h, i) => [h.name, row[i] ?? 0]));
}
