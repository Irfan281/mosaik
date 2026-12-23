<div align="center">

# ▦ MOSAIK

**Photos and videos, joined by a living mosaic into one long panorama.**

[**Open the app → mosaik-pano.pages.dev**](https://mosaik-pano.pages.dev)

![HTML](https://img.shields.io/badge/HTML-black?style=flat-square)
![CSS](https://img.shields.io/badge/CSS-black?style=flat-square)
![JavaScript](https://img.shields.io/badge/JavaScript-black?style=flat-square)
![WebCodecs](https://img.shields.io/badge/WebCodecs-black?style=flat-square)
![No dependencies](https://img.shields.io/badge/dependencies-0-black?style=flat-square)

</div>

---

MOSAIK is a small web app that joins 2 to 20 photos and videos. Every seam between two of them
breaks up into a grid of flickering squares. Some squares show the neighbouring picture, some become a
flat block of its colour, and they keep shuffling, so the cut between the frames feels alive.

Everything happens in your browser. Nothing is uploaded to a server.

## Modes

| Mode | What you get |
| --- | --- |
| **Carousel panorama** | One slide video per photo or video, plus one full panorama video. Post the slides in order as a carousel and they line up into one long picture, with the mosaic sitting right on every seam. |
| **Single video** | One video in the ratio you pick. The first photo or video fills the frame, then a mosaic seam sweeps across from right to left and the next one takes over, all the way to the last. |

## Features

- 2 to 20 photos **and** videos (up to 10 videos), mixed in any order
- Pick many files at once, then reorder, replace or remove them
- Six ratios: **4:5** feed, **9:16** story, **3:4**, **1:1**, **4:3**, **16:9**
- Live preview before you export; long panoramas scroll sideways
- Settings for duration, time per item, transition length, seam width, flicker speed, grid lines and a slow zoom
- Exports **MP4 (H.264)** at 1080p or a lighter 720p, frame by frame, so videos stay in sync
- Share straight to other apps on phones that support it
- Black and white interface that works well on a phone

## How to use

1. Open [mosaik-pano.pages.dev](https://mosaik-pano.pages.dev).
2. Pick a mode: **Carousel panorama** or **Single video**.
3. Add two or more photos or videos and put them in order.
4. Choose a ratio and, if you like, adjust the settings.
5. Tap **Make video**, then download or share the result.

> Videos come out silent, so add your own music when you post.

## Limits

| Limit | Why |
| --- | --- |
| 20 items | The most that an Instagram or Threads carousel takes. |
| 10 videos | Each open video needs its own decoder, and phones only have so many. |
| Panorama file up to 3840 px wide | Most phones can't play wider H.264 video. The more slides, the smaller each one is in that file. The slides themselves always keep full quality. |
| Single video up to 90 seconds | Keeps the file and the export manageable on a phone. |

## How it works

| File | Job |
| --- | --- |
| `effect.js` | Draws each frame on a canvas: places the sources, decides for every grid cell whether it shows its own source or a neighbour (more likely the closer it is to a seam), turns some cells into flat colour, and reshuffles a few cells each frame for the flicker. |
| `mp4.js` | A small MP4 writer made from scratch. It wraps the H.264 frames from the browser's encoder into a regular `.mp4` that phones and social apps accept. |
| `export.js` | Turns the project into files. Long carousels are rendered a few slides at a time, so memory use stays flat however long the panorama is. Video inputs are seeked frame by frame to stay in sync. |
| `app.js` | The interface, media list, live preview and results. |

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
