<p align="center">
  <img alt="LocalBinge: a private, Netflix-style media library and player for local folders, Telegram channels, TeraBox, and LAN streaming" src="assets/github-social-preview.png" width="100%">
</p>

<h1 align="center">LocalBinge</h1>

<p align="center">
  <b>A personal Netflix-style media player for your own files, with no subscriptions or cloud lock-in.</b><br>
  Local folders, Telegram MTProto streaming, TeraBox &amp; Google Drive links, multi-profile PINs, and Android + TV LAN casting.<br>
  Built with Electron, React, SQLite, FFmpeg, and Expo React Native.
</p>

<table align="center">
  <tr>
    <td align="center" width="25%"><h3>100% Local</h3>SQLite + per-profile isolation<br><sub>Your library never leaves your machine</sub></td>
    <td align="center" width="25%"><h3>1–2 s</h3>Telegram &amp; MKV stream start<br><sub>HTTP 206 Range + FFmpeg transmux</sub></td>
    <td align="center" width="25%"><h3>4K / MKV</h3>Subtitles, audio tracks &amp; PiP<br><sub>ASS, SRT, VTT, PGS &amp; online subs</sub></td>
    <td align="center" width="25%"><h3>Cross-Device</h3>Desktop + Android + Smart TV<br><sub>Built-in LAN server &amp; native APK</sub></td>
  </tr>
</table>

<p align="center">
  <a href="https://github.com/Vivek-PawarCG/LocalBinge/releases/latest"><img alt="Latest version" src="https://img.shields.io/github/v/release/Vivek-PawarCG/LocalBinge?label=release&labelColor=18181b&color=e50914"></a>
  <img alt="Windows 10/11" src="https://img.shields.io/badge/Windows-x64_Setup_%7C_Portable-27272a?labelColor=18181b">
  <img alt="Linux" src="https://img.shields.io/badge/Linux-AppImage_%7C_deb-27272a?labelColor=18181b">
  <img alt="Android" src="https://img.shields.io/badge/Android-ARM64_APK-27272a?labelColor=18181b">
  <a href="https://github.com/Vivek-PawarCG/LocalBinge/blob/main/package.json"><img alt="License" src="https://img.shields.io/badge/license-MIT-27272a?labelColor=18181b"></a>
</p>

<p align="center">
  <a href="https://github.com/Vivek-PawarCG/LocalBinge/releases/latest"><img alt="Download for Windows" src="https://img.shields.io/badge/Download_for_Windows-E50914?style=for-the-badge&logo=windows11&logoColor=white"></a>
  <a href="https://github.com/Vivek-PawarCG/LocalBinge/releases/latest"><img alt="Download for Linux" src="https://img.shields.io/badge/Download_for_Linux-27272a?style=for-the-badge&logo=linux&logoColor=white"></a>
  <a href="https://github.com/Vivek-PawarCG/LocalBinge/releases/latest"><img alt="Download Android APK" src="https://img.shields.io/badge/Download_Android_APK-3DDC84?style=for-the-badge&logo=android&logoColor=black"></a>
</p>

> [!NOTE]
> **Platform Status:** The **Desktop app (Windows &amp; Linux)** is **fully stable** and ready for daily use. The **Android app** is still in **active development and testing** — core playback, Telegram streaming, and UI features are being actively refined.

> [!WARNING]
> **Windows SmartScreen notice:** Because releases are not yet signed with a paid EV code-signing certificate, Windows may show *"Windows protected your PC"*. Click **More info → Run anyway** to install. Every binary is built transparently from source by [GitHub Actions](https://github.com/Vivek-PawarCG/LocalBinge/actions).

> [!IMPORTANT]
> **Download LocalBinge only from [GitHub Releases](https://github.com/Vivek-PawarCG/LocalBinge/releases).** Installed desktop copies check GitHub Releases directly for updates (`Settings → App Updates`).

> [!CAUTION]
> **STRICTLY A PERSONAL LOCAL MEDIA PLAYER (NO PIRACY, NO CONTENT PROVIDED)**
>
> - **LocalBinge does NOT host, bundle, index, scrape, promote, or distribute any copyrighted movies, TV shows, torrents, or streams.**
> - **Zero built-in channels or media sources:** Like VLC, Kodi, or Plex, LocalBinge is a neutral player and organizer for **your own local files and user-supplied links**.
> - **User responsibility:** You are **solely responsible** for ensuring you own or have legal authorization to access and play any local folders, personal Telegram channels, or stream URLs you connect.

---

<table>
  <tr>
    <td width="33%" valign="top">
      <b>Private, Per-Profile Libraries</b><br>
      Separate <i>Who's watching?</i> profiles with editable 4-digit PINs and Kids Mode. Every profile has its own isolated folders, Telegram channels, TeraBox cloud session, watch history, Continue Watching, and My List.
    </td>
    <td width="33%" valign="top">
      <b>Instant Streaming &amp; Offline Downloads</b><br>
      Stream local MKV/MP4 files, Telegram channels via MTProto HTTP Range proxy, your personal TeraBox My Cloud drive, Google Drive links, and <code>.m3u8</code> HLS, or save episodes and movies offline with Pause &amp; Stop.
    </td>
    <td width="33%" valign="top">
      <b>Rich Posters &amp; Smart Matching</b><br>
      Auto-fetches posters, 16:9 backdrops, logos, genres, and overviews from IMDb, Cinemeta, AniList, and TVMaze, with Telegram photo/thumbnail fallbacks and a one-click <b>Fix Match</b> wand.
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%" align="center">
      <img alt="Home page with Hero Banner, Continue Watching, and Recently Added" src="docs/readme/home-continue-watching.jpg" width="100%"><br>
      <sub><b>Home &amp; Continue Watching:</b> Dedicated Home Section for recently watched &amp; Hero Banner</sub>
    </td>
    <td width="50%" align="center">
      <img alt="Series and Movie Info modal with synopsis, cast headshots, and episode list" src="docs/readme/series-info.jpg" width="100%"><br>
      <sub><b>Series &amp; Movie Info:</b> Synopsis, IMDb rating, cast headshots, Monitor button, and episode list</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img alt="Multiple Sources dropdown with Telegram, Wishlist, My Cloud, Stream URLs, and Private" src="docs/readme/multiple-sources.jpg" width="100%"><br>
      <sub><b>Multiple Sources:</b> Telegram, Wishlist, My Cloud, and PIN-locked Private vault in one menu</sub>
    </td>
    <td width="50%" align="center">
      <img alt="Stream any direct URL or HLS link with progress tracking" src="docs/readme/stream-url.png" width="100%"><br>
      <sub><b>Stream Any URL:</b> Paste any direct video or HLS (.m3u8) link and watch with resume tracking</sub>
    </td>
  </tr>
</table>

---

## What It Does

- **Library &amp; Auto-Grouping.** Scans local folders (`Movies`, `Series`, `Anime`), reads codecs/audio/subtitles with `ffprobe`, groups `S01E01` / `S01 E01` / `Ep 01` episodes into series seasons, and supports **Select Multiple** bulk Move/Delete plus 1-click category switching (`Movies`, `Series`, `Anime`, `Stream URLs`).
- **Telegram Channels.** Connect your own Telegram account, pick from your joined channels, scan in 100-item batches (keeping 720p/1080p cleanly without season-pack bloat), or search channels on-demand.
- **My Cloud (TeraBox) &amp; Stream URLs.** Sign in to your personal TeraBox account (in-app login or `ndus` cookie) to browse folders in a File Explorer Grid/List view with 20-item pagination, unlock full-length playback, lock access behind a persistent 4-digit **My Cloud PIN** (masking cloud cards across Home, My List, Continue Watching, and Stream URLs), or paste TeraBox, Google Drive, and `.m3u8` links.
- **Binge-Ready Player + GPU AI Upscaling.** Live FFmpeg transmuxing/transcoding for MKV/HEVC/AC3, audio track switching, `.srt`/`.ass`/`.vtt`/PGS subtitles, online subtitle search + `±0.5s` sync, **Skip Intro / Credits**, **Picture-in-Picture**, **Up Next** countdown, and real-time WebGL2 **GPU AI Upscaling** (`Balanced CAS` &amp; `Anime4K Sharp`) for crisp playback on lower-resolution streams.
- **Offline Downloads.** Download any Telegram video, TeraBox file, or stream URL to a configurable folder with a dedicated **Settings → Downloads** manager (live `%`, **Pause / Resume / Stop**).
- **Phone, Tablet &amp; Smart TV.** Built-in LAN server (port `48921`) with QR code, responsive PWA web UI, and a companion **Android APK** (`mobile/`).

<details>
<summary><b>Screenshots: Profiles, PINs &amp; Kids Mode</b></summary>

<br>

<table>
  <tr>
    <td width="50%" align="center">
      <img alt="Who's watching profile selector" src="docs/readme/profiles.jpg" width="100%"><br>
      <sub><b>Profile Gate:</b> Separate libraries, watch history, and PINs</sub>
    </td>
    <td width="50%" align="center">
      <img alt="Add Profile modal with color swatches, PIN, and Kids filter" src="docs/readme/add-profile.png" width="100%"><br>
      <sub><b>Add Profile:</b> Custom avatar color, 4-digit PIN, and Kids Mode</sub>
    </td>
  </tr>
</table>

</details>

---

## How to Connect Telegram

LocalBinge connects directly to Telegram using your own MTProto API credentials (stored locally on your device, never sent to any third-party server).

1. **Get your Telegram API credentials**
   - Go to [my.telegram.org](https://my.telegram.org) and sign in with your phone number.
   - Click **API development tools** and create a new app (any app title &amp; short name works, platform: `Desktop`).
   - Copy your **`App api_id`** (number) and **`App api_hash`** (32-character string).

2. **Sign in inside LocalBinge**
   - Open **Telegram** from the top-right header bar (or **Settings → Telegram**).
   - Enter your `API ID`, `API Hash`, and phone number (with country code, e.g. `+91...`).
   - Click **Send Code**, enter the login code sent to your Telegram app (and your 2FA cloud password if enabled).

3. **Add &amp; Scan Your Personal Channels**
   - Click **Browse Joined Channels** to select your own Telegram channels or personal video archives, or enter a channel handle/link.
   - Choose a category (`Auto`, `Movies`, `Series`, or `Anime`) and click **Add &amp; Scan**.
   - LocalBinge scans your videos in **100-item batches**, keeps your library tidy (deduplicated files and up to 2 resolution variants per title), fetches metadata/posters from IMDb/Cinemeta/AniList when available, and falls back to channel photo posts or embedded `doc.thumbs` video thumbnails.
   - Use the **rotating scan icon** in the top bar anytime to **Pause**, **Resume**, or **Stop** a scan, or use the top search bar to **search your connected channels on-demand** without cluttering your home screen.

4. **Fix Any Missing or Wrong Poster**
   - Hover over any card (or open its Info modal) and click the **Magic Wand (`Fix Match`)** icon to search IMDb/Cinemeta/TVMaze/AniList manually or paste custom artwork URLs.

---

## How to Connect My Cloud (TeraBox) &amp; Stream URLs

### Personal TeraBox Drive (My Cloud Tab)
1. Open the **My Cloud** tab from the top navigation bar.
2. Click **Connect TeraBox Account** to sign in inside LocalBinge's isolated profile browser, or click **Paste ndus Cookie** to paste your `ndus` cookie from browser DevTools.
3. Browse your folders in **Grid** or **List** File Explorer view (with 20-item pagination), play full-length videos directly, add individual titles, or click **Import This Folder**.
4. **Lock Your Cloud:** Click **Set Cloud PIN** inside **My Cloud** to protect your drive with a persistent 4-digit PIN. When locked, your TeraBox account is hidden from search and any cloud media in **Continue Watching**, **My List**, **Stream URLs**, and **Recently Watched** is blurred and masked. Each user profile also has its own isolated TeraBox session.

### Share Links &amp; Stream URLs
1. Open the **Profile Avatar (▾)** menu in the top-right and click **Add Stream / Drive / TeraBox**.
2. Paste any supported link:
   - **TeraBox**: `terabox.com/s/...`, `1024terabox.com/s/...`, `1024tera.com/s/...`, `teraboxapp.com/s/...` *(resolved natively by Electron; supports single videos and multi-file folders, with automatic Range streaming &amp; offline downloads)*.
   - **Google Drive**: Public share links (`drive.google.com/file/d/...`).
   - **Direct Video / HLS**: Any `.mp4`, `.mkv`, or `.m3u8` URL.
3. Choose the category (`Movies`, `Series`, `Anime`) and click **Add Stream**.

---

## Phone, Tablet &amp; Smart TV (LAN + Android APK)

- **Watch via Browser / Smart TV (LAN):**
  1. Click the **TV (`Watch on TV / Phone`)** icon in the top-right header (or **Settings → LAN &amp; Sync**).
  2. Scan the QR code with your phone or open the `http://<your-pc-ip>:48921` URL on any browser/Smart TV on the same Wi-Fi.
  3. Enable **Minimize to system tray** in Settings so your PC keeps serving even when the window is closed.
- **Native Android App (`LocalBinge-Android.apk`):**
  - Install the APK from [Releases](https://github.com/Vivek-PawarCG/LocalBinge/releases/latest) to stream directly from your PC over LAN, or use it standalone with your own Telegram account, local phone folders, and offline downloads.

---

## Install &amp; Build from Source

### Prebuilt Releases
Download from **[GitHub Releases](https://github.com/Vivek-PawarCG/LocalBinge/releases/latest)**:
- **Windows:** `LocalBinge-Setup-<version>.exe` (installer) or `LocalBinge-<version>-portable.exe`
- **Linux:** `.AppImage` or `.deb`
- **Android:** `LocalBinge-Android.apk`

### Build Desktop from Source
Requires **Node.js 20+** and **npm**.

```bash
git clone https://github.com/Vivek-PawarCG/LocalBinge.git
cd LocalBinge
npm install
npm run dev          # Start Vite + Electron in development mode
```

To run tests and build production installers:

```bash
npm test             # Run Vitest unit tests
npm run build        # Build renderer (dist/) & Electron main (dist-electron/)
npm run dist         # Package Windows installer via electron-builder
```

### Build Android App from Source

```bash
cd mobile
npm install
npx tsc --noEmit
npx expo run:android
```

---

## Under the Hood

<details>
<summary><b>Keyboard Shortcuts (Desktop Player &amp; Navigation)</b></summary>

| Keys | Action |
|---|---|
| <kbd>Space</kbd> / <kbd>K</kbd> | Play / Pause |
| <kbd>←</kbd> / <kbd>→</kbd> | Seek backward / forward 10 seconds |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Volume up / down |
| <kbd>F</kbd> | Toggle Fullscreen |
| <kbd>M</kbd> | Mute / Unmute |
| <kbd>P</kbd> | Toggle Picture-in-Picture |
| <kbd>Esc</kbd> | Exit player / Close modal |

</details>

<details>
<summary><b>Project Layout</b></summary>

| Path | What it holds |
|---|---|
| `electron/main.ts` | Electron window, tray, IPC handlers, auto-updater (`electron-updater`) |
| `electron/db.ts` | Local SQLite (`sql.js`) database, per-profile tables &amp; migrations |
| `electron/scanner.ts` | Folder scanner, `cleanName()`, `parseMediaPath()`, FFprobe/FFmpeg thumbnails |
| `electron/telegram.ts` | GramJS MTProto client, 100-batch scanning, photo/thumbnail fallback, byte streaming |
| `electron/terabox.ts` | Built-in Electron TeraBox share/folder resolver, per-profile sessions, and My Cloud browsing |
| `electron/server.ts` | Local HTTP Range server, FFmpeg live transmuxer, `/tg-stream`, `/terabox-stream`, LAN UI |
| `electron/metadata.ts` | IMDb Suggestion, Cinemeta, AniList, TVMaze, TMDB, and OpenSubtitles integration |
| `electron/downloader.ts` | Offline download manager with Pause, Resume, Stop &amp; live `%` progress |
| `src/` | React + TypeScript renderer (`HeroBanner`, `MyCloudView`, `MovieModal`, `SeriesModal`, `VideoPlayer`, `gpuUpscaler`, `SettingsModal`, `FixMatchModal`) |
| `mobile/` | Standalone Expo React Native Android app (`App.tsx`, SQLite, GramJS, `LocalStreamProxy`) |

</details>

## Privacy &amp; Legal

LocalBinge has **no telemetry, no analytics, and no central server**. Your database (`localbinge.db`), watch history, profiles, and Telegram session stay strictly on your device. Outbound network requests are only made when you trigger metadata/subtitle lookups, connect to your own Telegram account, or resolve a stream URL you pasted.

**No Piracy / User-Supplied Media Only:** LocalBinge is a general-purpose local media player and personal library interface (similar to VLC, Kodi, or Plex). It contains **no built-in media sources, channels, or content**. The author does not endorse or condone copyright infringement; users are solely responsible for the legality of the local files and personal links they choose to play.

## License

[MIT](https://github.com/Vivek-PawarCG/LocalBinge/blob/main/package.json), built for the love of watching 🎬
