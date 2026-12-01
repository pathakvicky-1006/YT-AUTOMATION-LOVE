# POV Horror Shorts Agent (free, phone se setup)

Roz ek POV horror Short banata hai: research -> scenario -> script -> video -> Telegram pe tera approval -> YouTube pe schedule -> 3 din baad results se lesson.
GitHub Actions pe chalta hai, laptop ki zarurat nahi. Brain: Google Gemini (free).

## Setup (sab phone ke browser se ho jata hai)

### 1. GitHub repo
1. github.com pe apna account banao, new repository banao (naam kuch bhi, **Public** rakhna to Actions ke minutes free-unlimited hain).
2. Is zip ki saari files repo mein upload karo (Add file > Upload files). `.github` folder bhi, wo zaroori hai. Agar phone pe folder upload nahi hota to "Add file > Create new file" mein naam `.github/workflows/agent.yml` likh ke content paste karo.

### 2. Keys banao
- **GEMINI_API_KEY**: aistudio.google.com/apikey (free).
- **Google Cloud** (console.cloud.google.com): naya project > "YouTube Data API v3" enable.
  - Credentials > API key = **YT_API_KEY**.
  - OAuth consent screen (External, apna email test user mein daalo) > Credentials > OAuth client ID > type *Web application*, Authorized redirect URI: `https://developers.google.com/oauthplayground` = **YT_CLIENT_ID** aur **YT_CLIENT_SECRET**.
- **YT_REFRESH_TOKEN**: developers.google.com/oauthplayground kholo > upar settings (gear) > "Use your own OAuth credentials" tick, apna client ID/secret daalo > left mein scopes mein ye teen daalo:
  `https://www.googleapis.com/auth/youtube.upload`, `https://www.googleapis.com/auth/youtube.readonly`, `https://www.googleapis.com/auth/yt-analytics.readonly` > Authorize APIs, apna YouTube channel wala account chuno > "Exchange authorization code for tokens" > **Refresh token** copy karo.
  (Google "Testing" mode mein refresh token 7 din mein expire hota hai. Consent screen ko "In production" publish kar do to lamba chalta hai.)
- **Telegram**: @BotFather se `/newbot` > token = **TELEGRAM_BOT_TOKEN**. Apne bot ko koi message bhejo, phir browser mein `https://api.telegram.org/bot<TOKEN>/getUpdates` kholo, `"chat":{"id":...}` wala number = **TELEGRAM_CHAT_ID**.

### 3. Secrets daalo
Repo > Settings > Secrets and variables > Actions > New repository secret. In naamon se (spelling same rakhna):
`GEMINI_API_KEY`, `YT_API_KEY`, `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`

### 4. Apna channel naam
`config.json` mein `channel` badlo (GitHub pe file kholke pencil icon se edit).

### 5. Chalao
Repo > Actions tab > "shorts-agent" > Run workflow > command `plan` (sirf script, sasta test). Sahi lage to `run --new`.
Uske baad ye khud chalta hai: roz subah 6 baje naya video, har 2 ghante mein approval/upload check.

## Telegram pe approval
Video aayega. Jawab do: `ok` (schedule karo), `no` (hata do), ya likho kya badalna hai (jaise "ending aur darawani karo"). Reply agle check (max 2 ghante) mein uthega. Jaldi chahiye to Actions > Run workflow > command `tick`.

## Dhyan rakho
- Unverified Google Cloud project se upload **Private** hi rehta hai jab tak YouTube API audit pass na ho. Pehle test karo.
- Agent ka data (topics, state) repo ke `data/` folder mein save hota hai. Public repo mein wo sab ko dikhega, secrets nahi dikhte.
- edge-tts (voice) kabhi kabhi cloud servers pe block ho jata hai. Aisa ho to Actions log mein error dikhega, mujhe bata dena.
- Gemini free tier ki limits hain, ek video ke liye kaafi hain.
- GitHub 60 din tak repo mein koi activity na ho to schedule band kar deta hai. Agent roz data commit karta hai, to aam taur pe chalta rahega.

## Laptop pe chalana ho to
`.env.example` ko `.env` banao, keys daalo, `node agent.mjs plan`. `config.json` mein `"provider": "claude"` karne se Claude Code (paid login) bhi use ho sakta hai.
