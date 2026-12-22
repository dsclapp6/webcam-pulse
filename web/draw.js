/** Matches a canvas to its size on the page and clears it. Returns its width and height in page pixels. */
export function fit(ctx) {
  const { clientWidth: w, clientHeight: h } = ctx.canvas, k = devicePixelRatio || 1;
  if (ctx.canvas.width !== Math.round(w * k) || ctx.canvas.height !== Math.round(h * k)) {
    ctx.canvas.width = Math.round(w * k);
    ctx.canvas.height = Math.round(h * k);
  }
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return [w, h];
}

/** Draws samples 0 to `end`. The whole list would fill `width`; a value of 1 is `tall` pixels above the middle. */
export function line(ctx, samples, end, { width, middle, tall }, color, thick) {
  ctx.beginPath();
  for (let i = 0; i <= end; i++) ctx.lineTo((i / (samples.length - 1)) * width, middle - Math.max(-1.25, Math.min(1.25, samples[i])) * tall);
  ctx.strokeStyle = color;
  ctx.lineWidth = thick;
  ctx.lineJoin = "round";
  ctx.stroke();
}

export const BEAT = "#a3182b", RAW = "#a9aeb1";

export const say = (element, text) => { if (element.textContent !== text) element.textContent = text; };
