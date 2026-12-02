# TikTok Execution OS

Offline-first, installable PWA for the One-Month TikTok Execution Plan (24/03/2019 – 24/04/2019 E.C.).
Vanilla HTML/CSS/JS, IndexedDB storage, zero dependencies. Node is used only to serve static files.

## Run
```
node server.js            # http://localhost:3000
PORT=8080 node server.js  # custom port
npm test                  # date/plan logic tests (pure Node)
```
Optional end-to-end test (needs Python Playwright + Chromium and the server running on port 3123):
`PORT=3123 node server.js &` then `python3 test/browser.py`.

## Install on Android Chrome
Chrome only offers installation on **HTTPS** (or `localhost` on the same device). Options:
1. **Deploy the folder to any static HTTPS host** (Netlify, Cloudflare Pages, GitHub Pages at the domain root, etc.), open the URL in Chrome, wait for the first load to finish, then tap ⋮ → **Install app** (or **Add to Home screen**).
2. Or run `node server.js` on the phone itself (e.g. Termux) and open `http://localhost:3000` in Chrome.
3. `http://<computer-LAN-IP>:3000` is NOT installable (not a secure context); use it only to preview.
After installing, open the app once online, then it works offline (airplane mode).
Data lives in the browser profile of the origin you installed from; use Settings → Export JSON to back up.
All asset paths are relative, so it works at a domain root, in a subfolder (GitHub Pages `/repo/`), or opened directly. The service worker/install need HTTPS or localhost.

## Data architecture
- IndexedDB database `tiktok-execution-os` (schema v1), one object store `kv` (`{k, v}`).
- Keys: `out:<dd/mm>:<1-6>` (script/voiceover/review/accepted flags), `vid:<01-60>` (title, 8 stage flags, completion date, notes),
  `pub:<01-60>` (scheduled, published, date, analytics, notes), `chk:<0-6>` (Phase 3 checklist), `note:<dd/mm>`, `rev:<week>`, `meta`.
- Every change is written to IndexedDB immediately; an in-memory Map is only a read cache hydrated from IndexedDB at start.
  All counts, progress, weekly and dashboard figures are derived from these records; nothing is hard-coded or date-driven.
- Upgrades: `onupgradeneeded` only creates missing stores; `migrate()` is the hook for future non-destructive migrations.
- Service worker caches only the static shell (`tkos-shell-v1`); it never touches IndexedDB. Old shell caches are removed on activate.
- localStorage is not used. JSON export/import (with validation and confirmation) is in Settings.

## Definitions
- Package accepted = script + voiceover recorded + voiceover reviewed + final output accepted.
- Video edited = editing completed + QA passed. Video finished = QA completed + final export.
- Published only when you press "Confirm published". Nothing is auto-completed by date; unfinished past items are labelled Overdue.
- Video n publishes on 24/04/2019 + (n-1) days (60th = 23/06/2019, 30-day months). Phase 1 package/day and Phase 2 videos/day assignment is sequential.
