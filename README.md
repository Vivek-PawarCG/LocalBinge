<p align="center">
  <img src="assets/logo.png" alt="BingeFlix Logo" width="120" />
</p>

<h1 align="center">BingeFlix</h1>

<p align="center">
  Your personal Netflix-style local media library &amp; player — built with Electron, React, SQLite, and FFmpeg.
</p>

## Features

- **Smart Local Library Scanner**: Point BingeFlix at your Movies, TV Series, and Anime folders. Automatically groups seasons/episodes (`S01E05`, `1x02`, anime fansubs) and extracts durations, codecs, and audio/subtitle tracks via `ffprobe`.
- **Exact Resume & User Profiles ("Who's Watching?")**: Separate profiles (with optional 4-digit PIN & Kids Mode), each with its own **Continue Watching**, **My List**, and exact second-by-second playback timestamps stored locally in SQLite.
- **Rich Netflix-Style UI**: Framed full-page hero carousel, clean 16:9 artwork tiles with official title logos & backdrops (AniList, Cinemeta/IMDb, TVMaze, plus optional TMDB key), pop-out hover info drawers, and auto-generated genre rows.
- **Seamless Playback & Power-Ups**:
  - Direct `206` byte-range streaming for MP4/WebM/MKV (H.264/HEVC/AAC) with automatic FFmpeg live transmux/transcode fallback.
  - Multi-audio track switcher, **Skip Intro (+85s)**, **Up Next** episode countdown, PGS/DVD bitmap subtitle overlay + `.srt`/`.ass`/`.vtt` WebVTT conversion, subtitle sync (`±0.5s`), and manual `.srt` loader.
- **Stream URLs & Google Drive Support**: Paste direct `.mp4`, `.m3u8` (HLS), or Google Drive share links.
- **Watch on Phone, Tablet, or TV (Local Wi-Fi)**: Built-in LAN server (`port 48921`) with QR code sharing so any browser on your home Wi-Fi can stream your library with synced progress.

## Prerequisites

- **Node.js** 20+
- **FFmpeg & FFprobe** installed and available in `PATH` (`winget install Gyan.FFmpeg` on Windows)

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

Or double-click `Launch BingeFlix.bat` on Windows.
