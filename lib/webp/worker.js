// Erzeugt WEBP für Browser, die das selbst nicht können (Safari). Läuft im Worker, damit die Seite bedienbar bleibt.
import createEncoder from "./webp_enc_simd.js";

const encoder = createEncoder({ noInitialRun: true });
// Vorgaben von libwebp (WebPConfig in encode.h)
const DEFAULTS = {
  target_size: 0, target_PSNR: 0, method: 4, sns_strength: 50, filter_strength: 60, filter_sharpness: 0, filter_type: 1,
  partitions: 0, segments: 4, pass: 1, show_compressed: 0, preprocessing: 0, autofilter: 0, partition_limit: 0,
  alpha_compression: 1, alpha_filtering: 1, alpha_quality: 100, lossless: 0, exact: 0, image_hint: 0, emulate_jpeg_size: 0,
  thread_level: 0, low_memory: 0, near_lossless: 100, use_delta_palette: 0, use_sharp_yuv: 0
};

self.onmessage = async ({ data: { pixels, width, height, quality }, ports: [port] }) => {
  try {
    const out = (await encoder).encode(pixels, width, height, { ...DEFAULTS, quality });
    port.postMessage(out ? new Blob([out], { type: "image/webp" }) : null);
  } catch (_) {
    port.postMessage(null);
  }
};
