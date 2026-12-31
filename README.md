# ai-desk-wayland

> A lightweight, unofficial Wayland desktop client for **ChatGPT**, **Gemini**, and **Claude** on Linux — all in one clean window with zero DOM injection.

![Platform](https://img.shields.io/badge/platform-Linux%20(Wayland%20%7C%20X11)-informational)
![Electron](https://img.shields.io/badge/electron-37-47848F)
![Snap](https://img.shields.io/badge/snap-core24%20%7C%20strict-82BEA0)
![License](https://img.shields.io/badge/license-MIT-blue)

[![Get it from the Snap Store](https://snapcraft.io/en/light/install.svg)](https://snapcraft.io/ai-desk-wayland)

[![ai-desk-wayland](https://snapcraft.io/ai-desk-wayland/badge.svg)](https://snapcraft.io/ai-desk-wayland)
[![ai-desk-wayland](https://snapcraft.io/ai-desk-wayland/trending.svg?name=0)](https://snapcraft.io/ai-desk-wayland)

![AI Desk Wayland screenshot](assets/screenshot.png)

## Why `ai-desk-wayland`?

Many unofficial Linux Electron wrappers default to XWayland (causing blurry text on fractional scaling), stay on older bases (`core18`/`core20`/`core22`), inject brittle CSS/JS into the page, or burn CPU in the background. `ai-desk-wayland` is built differently:

- **Native Wayland (no XWayland blur):** Launches with `--ozone-platform=wayland` (falls back gracefully on X11) on `core24` + `extensions: [gnome]` for crisp rendering at 125%/150% scaling.
- **Zero DOM injection:** Uses Electron 37's `BaseWindow` + separate `WebContentsView`s — **0** calls to `executeJavaScript` or `insertCSS` — so ChatGPT, Gemini, or Claude UI updates won't break the app.
- **Hardened & strictly confined:** Snap `confinement: strict` on Ubuntu 24.04 (`core24`), plus renderer hardening (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`), explicit host allowlist (`ALLOWED_HOST_SUFFIXES`), and explicit permission allowlist (`ALLOWED_PERMISSIONS`). External links open safely in your default browser.
- **Low background CPU & smart RAM:** `backgroundThrottling: true` cuts idle CPU when hidden in the tray, and inactive AI tabs automatically hibernate after 10 minutes (reloading their last URL when you switch back).
- **Lean, modern package:** Trimmed Electron 37.10.3 build (~**102 MB** `.snap`) sharing the host `gnome-46-2404` and `mesa-2404` runtimes.

## Features

- **Instant assistant switcher tabs** in the title bar: **ChatGPT · Gemini · Claude**
- **Persistent logins for every site** (`persist:ai-desk`) — stay signed in to ChatGPT, Gemini, and Claude simultaneously
- **Native Wayland support** (`core24` + `extensions: [gnome]` for Snap packaging)
- **Zero DOM injection** — uses Electron `BaseWindow` with separate `WebContentsView`s
- **GNOME-matching custom title bar** — right-side **Minimize / Maximize / Close** and **Always-on-top pin**, left-side **Back / Forward / Reload**
- **Keep screen awake** (`powerSaveBlocker`) toggle
- **Persistent zoom** (`Ctrl+=` / `Ctrl+-` / `Ctrl+0`, clamped `50%–250%`)
- **Clear Cache & Sign Out** — confirmation dialog that resets cookies, local storage, service workers, IndexedDB, and HTTP cache

## Installation

### From the Snap Store

```bash
sudo snap install ai-desk-wayland
```

### Run from Source

```bash
git clone https://github.com/sabghat90/ai-desk-wayland-linux.git
cd ai-desk-wayland-linux
npm install
./launch.sh
```

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+=` / `Ctrl++` | Zoom in |
| `Ctrl+-` | Zoom out |
| `Ctrl+0` | Reset zoom |
| `Ctrl+R` | Reload |
| `Ctrl+Q` | Quit completely (instead of minimizing to tray) |

## Building & Publishing the Snap

```bash
~/wayland-snaps/build-in-warm-lxd.sh .
snapcraft login
snapcraft register ai-desk-wayland
snapcraft upload --release=edge ~/wayland-snaps/builds/ai-desk-wayland_1.0.0_amd64.snap
```

## Resource Usage (Measured)

Measured on a 4-core Linux Wayland system (real RAM from cgroup v2 `memory.stat` `anon` + `shmem`; CPU from a 2s `/proc` sample on a 400% max 4-core scale) with `backgroundThrottling: true` and 10-minute idle tab hibernation enabled:

| State | Processes | Real RAM | Live CPU% |
| :--- | ---: | ---: | ---: |
| **Open (active window)** | 9 | 363.1 MiB | 3.6% |
| **Closed to tray (background)** | 9 | 373.3 MiB | **1.0%** |

> Across all 6 `*-wayland` snaps running simultaneously, closing them to the tray dropped combined live CPU from **51.3% → 2.6%** (~95% reduction, <0.7% of total 4-core capacity). Inactive tabs hibernate automatically after 10 minutes hidden.

## Disclaimer

`ai-desk-wayland` is an **unofficial** community wrapper around `chatgpt.com`, `gemini.google.com`, and `claude.ai`. It is not affiliated with, endorsed by, or sponsored by OpenAI, Google LLC, or Anthropic.

## License

[MIT](LICENSE)
