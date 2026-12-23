import type { StairLayout, StairStep } from './stairScene';

// Letras de la escalera: el mes grabado en cada piedra y el año pintado en el suelo.
// Se dibujan en un lienzo y la luz hace el resto.

const CELL = 160;

export const drawMarks = (steps: StairStep[], stepPx: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = CELL * steps.length;
  canvas.height = CELL;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  // Con escalones estrechos solo cabe la inicial.
  const short = stepPx < 40;
  steps.forEach((step, index) => {
    const text = short ? step.mark.slice(0, 1).toUpperCase() : step.mark;
    ctx.font = `600 ${short ? 104 : 74}px Commissioner, "Segoe UI", sans-serif`;
    ctx.fillText(text, CELL * (index + 0.5), CELL * 0.72, CELL * 0.86);
  });
  return canvas;
};

export const drawFloor = (steps: StairStep[], layout: StairLayout) => {
  const canvas = document.createElement('canvas');
  const scale = Math.min(120, 4000 / layout.length);
  const depth = layout.floor.z1 - layout.floor.z0;
  canvas.width = Math.round(layout.length * scale);
  canvas.height = Math.round(depth * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'alphabetic';
  const starts = steps.map((step, index) => ({ step, index })).filter(({ step }) => step.year);
  starts.forEach(({ step, index }, order) => {
    const next = starts[order + 1]?.index ?? steps.length;
    const room = (next - index) * scale;
    ctx.font = `500 ${Math.round(canvas.height * 0.72)}px Commissioner, "Segoe UI", sans-serif`;
    // Un año con muy pocos meses no tiene sitio para su numero: mejor sin el que apretado.
    if (ctx.measureText(step.year!).width > room * 1.02) return;
    ctx.fillText(step.year!, index * scale + scale * 0.12, canvas.height * 0.84);
  });
  return canvas;
};
