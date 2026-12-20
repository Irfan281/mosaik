<div align="center">

# ▦ MOSAIK

**Two photos or videos, joined by a living mosaic.**

[**Open the app → mosaik-pano.pages.dev**](https://mosaik-pano.pages.dev)

![HTML](https://img.shields.io/badge/HTML-black?style=flat-square)
![CSS](https://img.shields.io/badge/CSS-black?style=flat-square)
![JavaScript](https://img.shields.io/badge/JavaScript-black?style=flat-square)
![WebCodecs](https://img.shields.io/badge/WebCodecs-black?style=flat-square)
![No dependencies](https://img.shields.io/badge/dependencies-0-black?style=flat-square)

</div>

---

MOSAIK is a small web app that turns two photos or videos into a video where the seam between them
breaks up into a grid of flickering squares. Some squares show the other picture, some become a flat
block of its colour, and they keep shuffling, so the cut between the two frames feels alive.

Everything happens in your browser. Nothing is uploaded to a server.

## Modes

| Mode | What you get |
| --- | --- |
| **Carousel panorama** | Two slide videos plus one full panorama video. Post the two slides in order as a carousel and they line up into one wide picture, with the mosaic sitting right on the seam. |
| **Single video** | One video in the ratio you pick. The first photo or video fills the frame, then a mosaic seam sweeps across from right to left and the second one takes over. |

## Features

- Photos **and** videos as input, mixed in any order
- Six ratios: **4:5** feed, **9:16** story, **3:4**, **1:1**, **4:3**, **16:9**
- Live preview before you export
- Settings for duration, transition length, seam width, flicker speed, grid lines and a slow zoom
- Exports **MP4 (H.264)** at 1080p or a lighter 720p, frame by frame, so videos stay in sync
- Share straight to other apps on phones that support it
- Black and white interface that works well on a phone

## How to use

1. Open [mosaik-pano.pages.dev](https://mosaik-pano.pages.dev).
2. Pick a mode: **Carousel panorama** or **Single video**.
3. Add your two photos or videos.
4. Choose a ratio and, if you like, adjust the settings.
5. Tap **Make video**, then download or share the result.

> Videos come out silent, so add your own music when you post.

## How it works

| File | Job |
| --- | --- |
| `effect.js` | Draws each frame on a canvas: places both sources, decides for every grid cell whether it shows the first or second source (more likely the closer it is to the seam), turns some cells into flat colour, and reshuffles a few cells each frame for the flicker. |
| `mp4.js` | A small MP4 writer made from scratch. It wraps the H.264 frames from the browser's encoder into a regular `.mp4` that phones and social apps accept. |
| `app.js` | The interface, live preview and export. Video inputs are seeked frame by frame so the result matches the preview. |

Exports use the browser's [WebCodecs](https://developer.mozilla.org/docs/Web/API/WebCodecs_API) encoder.
On browsers without it, the app falls back to recording the canvas in real time with `MediaRecorder`.

## Run locally

There is no build step. Serve the folder with any static file server:

```bash
git clone https://github.com/Irfan281/mosaik.git
cd mosaik
npx serve .
```

Then open the address it prints. A recent Chrome (desktop or Android) gives the best results.

## Deploy

The app is plain static files, so any static host works. The live version runs on Cloudflare Pages.
