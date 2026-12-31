# ai-desk-wayland

Lightweight Wayland desktop wrapper with quick switcher tabs for **ChatGPT**, **Gemini**, and **Claude** — zero DOM injection.

## Run from Source

```bash
npm install
./launch.sh
```

## Build & Publish Snap

```bash
~/wayland-snaps/build-in-warm-lxd.sh .
snapcraft register ai-desk-wayland
snapcraft upload --release=edge ~/wayland-snaps/builds/ai-desk-wayland_1.0.0_amd64.snap
```

MIT License. Unofficial wrapper; not affiliated with OpenAI, Google, or Anthropic.
