# MOSAIK

Static site: pick two photos or videos, get a panorama video whose seam is a flickering mosaic of square cells
(the "carousel that pinches into a panorama" effect). Outputs two slide videos (for a carousel) plus the full panorama.

- `effect.js` – the mosaic seam renderer (canvas, deterministic per seed)
- `mp4.js` – small H.264 MP4 muxer written from scratch (faststart)
- `app.js` – UI, preview, frame-accurate export with WebCodecs (MediaRecorder fallback)

Everything runs in the browser; nothing is uploaded. Deployed on Cloudflare Pages (`mosaik-pano`).
