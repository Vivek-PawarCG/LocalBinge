<p align="center">
  <img src="assets/logo.png" alt="LocalBinge Logo" width="120" />
</p>

<h1 align="center">Local<span style="color:#E50914">Binge</span></h1>

<p align="center">
  Your personal Netflix-style local media library &amp; player — built with Electron, React, SQLite, and FFmpeg.
</p>

## Features

- **Smart Local Library Scanner & Live Watcher**: Point LocalBinge at your Movies, TV Series, and Anime folders. Automatically groups seasons/episodes, extracts codecs, audio &amp; subtitle tracks via `ffprobe`, and watches folders for new downloads.
- **Exact Resume & User Profiles ("Who's Watching?")**: Separate profiles (with optional 4-digit PIN &amp; Kids Mode), each with its own **Continue Watching**, **My List**, **Watch Stats (My LocalBinge)**, and second-by-second playback timestamps stored locally in SQLite.
- **Rich Netflix-Style UI**: Framed full-page hero carousel, clean 16:9 artwork tiles with official title logos &amp; backdrops (AniList, Cinemeta/IMDb, TVMaze, plus optional TMDB key), Fix Match &amp; custom artwork editor, and dedicated search results page.
- **Seamless Playback & Power-Ups**:
  - Direct `206` byte-range streaming for MP4/WebM/MKV (H.264/HEVC/AAC) with automatic FFmpeg live transmux/transcode fallback.
  - Multi-audio track switcher, **Skip Intro (+85s)**, **Up Next** episode countdown, PGS/DVD bitmap subtitle overlay + `.srt`/`.ass`/`.vtt` conversion, online subtitle search, subtitle sync (`±0.5s`), and manual `.srt` loader.
- **Stream URLs & Google Drive Support**: Paste direct `.mp4`, `.m3u8` (HLS), or Google Drive share links.
- **Watch on Phone, Tablet, or TV (PWA + Local Wi-Fi)**: Built-in LAN server (`port 48921`) with QR code sharing, installable mobile PWA, double-tap `±10s` touch gestures, Fit/Fill zoom, `720p`/`480p` data-saver transcoding, and Smart TV D-pad focus navigation.
- **Auto-Updater & System Tray**: Minimizes to the Windows system tray to keep your Phone/TV server online, and automatically checks GitHub Releases for new versions.

## Prerequisites (Development Only)

- **Node.js** 20+
- **FFmpeg & FFprobe** installed and available in `PATH` (`winget install Gyan.FFmpeg` on Windows) — *Release installers bundle FFmpeg automatically.*

## Quick Start (Development)

```bash
npm install
npm run dev
```

## Build & Run

```bash
npm run build
npm start
```

Or double-click `Launch LocalBinge.bat` on Windows.
