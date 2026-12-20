// Runs the face finder away from the page, so the camera keeps its frame rate.
import { makeDetector } from "./face.js";

const ready = fetch(new URL("face.bin", import.meta.url)).then(async (r) => {
  if (!r.ok) throw new Error("The face finder didn't download.");
  return makeDetector(await r.arrayBuffer());
});
ready.then(() => postMessage({ ready: true }), (e) => postMessage({ error: e.message }));

onmessage = async ({ data: { pixels, id } }) => {
  const detect = await ready, input = new Float32Array(128 * 128 * 3);
  for (let i = 0, o = 0; i < pixels.length; i += 4) for (let c = 0; c < 3; c++) input[o++] = pixels[i + c] / 127.5 - 1;
  postMessage({ id, ...detect(input) });
};
