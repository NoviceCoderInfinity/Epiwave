import type { DayStats } from '../sim/model';
import { formatCount } from '../ui/format';

export const SERIES = [
  { key: 'D', label: 'Dead', color: '#a78bfa' },
  { key: 'I', label: 'Infectious', color: '#ef4444' },
  { key: 'A', label: 'Silent carriers', color: '#f472b6' },
  { key: 'E', label: 'Exposed', color: '#f59e0b' },
  { key: 'R', label: 'Recovered', color: '#38bdf8' },
  { key: 'V', label: 'Vaccinated', color: '#34d399' },
  { key: 'S', label: 'Susceptible', color: '#334155' },
] as const;

const AXIS = 'rgba(148,163,184,0.75)';
const GRID = 'rgba(148,163,184,0.12)';

function prepare(canvas: HTMLCanvasElement) {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.scale(dpr, dpr);
  return { ctx, w: rect.width, h: rect.height };
}

function placeholder(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = AXIS;
  ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Seed an infection and press play', w / 2, h / 2);
}

/** Stacked area chart of every compartment as a share of the population. */
export function drawStackChart(canvas: HTMLCanvasElement, history: DayStats[]): void {
  const { ctx, w, h } = prepare(canvas);
  if (history.length < 2) return placeholder(ctx, w, h);
  const pad = { l: 34, r: 8, t: 6, b: 18 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  const n = history.length;
  const X = (k: number) => pad.l + (k / (n - 1)) * pw;
  const Y = (f: number) => pad.t + (1 - f) * ph;

  const lower = new Float64Array(n);
  for (const s of SERIES) {
    const upper = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const d = history[k];
      const total = d.S + d.E + d.I + d.A + d.R + d.D + d.V;
      upper[k] = lower[k] + d[s.key] / total;
    }
    ctx.beginPath();
    ctx.moveTo(X(0), Y(upper[0]));
    for (let k = 1; k < n; k++) ctx.lineTo(X(k), Y(upper[k]));
    for (let k = n - 1; k >= 0; k--) ctx.lineTo(X(k), Y(lower[k]));
    ctx.closePath();
    ctx.fillStyle = s.color;
    ctx.fill();
    lower.set(upper);
  }

  ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = AXIS;
  ctx.strokeStyle = GRID;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const f of [0, 0.5, 1]) {
    ctx.fillText(`${f * 100}%`, pad.l - 5, Y(f));
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('day 0', pad.l, h - pad.b + 4);
  ctx.textAlign = 'right';
  ctx.fillText(`day ${history[n - 1].day}`, w - pad.r, h - pad.b + 4);
}

/** New infections per day (area) with deaths per day (line), each labelled with its peak. */
export function drawDailyChart(canvas: HTMLCanvasElement, history: DayStats[]): void {
  const { ctx, w, h } = prepare(canvas);
  if (history.length < 2) return placeholder(ctx, w, h);
  const pad = { l: 34, r: 8, t: 16, b: 18 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  const n = history.length;
  const X = (k: number) => pad.l + (k / (n - 1)) * pw;
  let maxInf = 1;
  let maxDead = 1;
  for (const d of history) {
    maxInf = Math.max(maxInf, d.newInfections);
    maxDead = Math.max(maxDead, d.newDeaths);
  }
  const Y = (v: number, max: number) => pad.t + (1 - v / max) * ph;

  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  for (const f of [0.25, 0.5, 0.75, 1]) {
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t + (1 - f) * ph);
    ctx.lineTo(w - pad.r, pad.t + (1 - f) * ph);
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.moveTo(X(0), Y(0, maxInf));
  for (let k = 0; k < n; k++) ctx.lineTo(X(k), Y(history[k].newInfections, maxInf));
  ctx.lineTo(X(n - 1), Y(0, maxInf));
  ctx.closePath();
  ctx.fillStyle = 'rgba(249,115,22,0.35)';
  ctx.fill();
  ctx.beginPath();
  for (let k = 0; k < n; k++) {
    const y = Y(history[k].newInfections, maxInf);
    if (k === 0) ctx.moveTo(X(k), y);
    else ctx.lineTo(X(k), y);
  }
  ctx.strokeStyle = '#f97316';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.beginPath();
  for (let k = 0; k < n; k++) {
    const y = Y(history[k].newDeaths, maxDead);
    if (k === 0) ctx.moveTo(X(k), y);
    else ctx.lineTo(X(k), y);
  }
  ctx.strokeStyle = '#a78bfa';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#fb923c';
  ctx.fillText(`infections, peak ${formatCount(maxInf)}/day`, pad.l, 2);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#c4b5fd';
  ctx.fillText(`deaths, peak ${formatCount(maxDead)}/day`, w - pad.r, 2);
  ctx.fillStyle = AXIS;
  ctx.textAlign = 'left';
  ctx.fillText('day 0', pad.l, h - pad.b + 4);
  ctx.textAlign = 'right';
  ctx.fillText(`day ${history[n - 1].day}`, w - pad.r, h - pad.b + 4);
}
