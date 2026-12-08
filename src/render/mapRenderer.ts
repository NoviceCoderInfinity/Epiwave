import type { Simulation } from '../sim/model';
import type { World } from '../sim/world';

export type Layer = 'infected' | 'deaths' | 'immune' | 'susceptible' | 'population';
export type Tool = 'seed' | 'lockdown' | 'lift' | 'airport';

type Rgb = [number, number, number];

const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

function ramp(stops: [number, Rgb][], t: number): Rgb {
  if (t <= stops[0][0]) return stops[0][1];
  for (let k = 1; k < stops.length; k++) {
    if (t <= stops[k][0]) {
      const [t0, c0] = stops[k - 1];
      const [t1, c1] = stops[k];
      return mix(c0, c1, (t - t0) / (t1 - t0));
    }
  }
  return stops[stops.length - 1][1];
}

const RAMPS: Record<Layer, [number, Rgb][]> = {
  infected: [[0, hex('#fde68a')], [0.45, hex('#f97316')], [1, hex('#dc2626')]],
  deaths: [[0, hex('#c4b5fd')], [1, hex('#7c3aed')]],
  immune: [[0, hex('#bae6fd')], [1, hex('#0ea5e9')]],
  susceptible: [[0, hex('#d9f99d')], [1, hex('#65a30d')]],
  population: [[0, hex('#fef3c7')], [1, hex('#f59e0b')]],
};

export const LAYER_INFO: Record<Layer, { label: string; legend: string }> = {
  infected: { label: 'Infected', legend: 'Exposed + infectious (incl. silent) per person, log scale' },
  deaths: { label: 'Deaths', legend: 'Deaths per person (log scale)' },
  immune: { label: 'Immune', legend: 'Recovered + vaccinated share' },
  susceptible: { label: 'Susceptible', legend: 'Share who can still be infected' },
  population: { label: 'Population', legend: 'People per cell (log scale)' },
};

export function layerColor(layer: Layer, t: number): string {
  const [r, g, b] = ramp(RAMPS[layer], t);
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

export interface RenderOptions {
  layer: Layer;
  tool: Tool;
  hoverCell: number;
  brushRadius: number;
  selectedHub: number;
  time: number;
}

export class MapRenderer {
  private sim!: Simulation;
  private world: World | null = null;
  private terrain = new Uint8ClampedArray(0);
  private readonly buffer = document.createElement('canvas');
  private readonly bctx = this.buffer.getContext('2d')!;
  private image!: ImageData;

  constructor(private readonly canvas: HTMLCanvasElement, sim: Simulation) {
    this.setSimulation(sim);
  }

  setSimulation(sim: Simulation): void {
    this.sim = sim;
    if (this.world !== sim.world) {
      this.world = sim.world;
      this.buffer.width = sim.world.width;
      this.buffer.height = sim.world.height;
      this.image = this.bctx.createImageData(sim.world.width, sim.world.height);
      this.buildTerrain(sim.world);
    }
  }

  /** Convert a pointer event into a grid cell (or -1 if outside). */
  cellAt(clientX: number, clientY: number): { x: number; y: number; cell: number } {
    const w = this.sim.world;
    const rect = this.canvas.getBoundingClientRect();
    const x = Math.floor(((clientX - rect.left) / rect.width) * w.width);
    const y = Math.floor(((clientY - rect.top) / rect.height) * w.height);
    if (x < 0 || y < 0 || x >= w.width || y >= w.height) return { x, y, cell: -1 };
    return { x, y, cell: y * w.width + x };
  }

  private buildTerrain(w: World): void {
    const size = w.width * w.height;
    this.terrain = new Uint8ClampedArray(size * 4);
    const deep = hex('#081320');
    const shallow = hex('#12304a');
    const low = hex('#253529');
    const mid = hex('#3c4436');
    const high = hex('#6f6a5c');
    for (let i = 0; i < size; i++) {
      const e = w.elevation[i];
      let c: Rgb;
      if (w.land[i]) {
        c = e < 0.5 ? mix(low, mid, e / 0.5) : mix(mid, high, (e - 0.5) / 0.5);
        const up = i - w.width - 1;
        if (up >= 0 && w.land[up]) {
          const shade = Math.max(-0.25, Math.min(0.25, (e - w.elevation[up]) * 8));
          c = [c[0] * (1 + shade), c[1] * (1 + shade), c[2] * (1 + shade)];
        }
      } else {
        c = mix(shallow, deep, Math.sqrt(-e));
      }
      this.terrain[i * 4] = c[0];
      this.terrain[i * 4 + 1] = c[1];
      this.terrain[i * 4 + 2] = c[2];
      this.terrain[i * 4 + 3] = 255;
    }
  }

  render(opts: RenderOptions): void {
    this.paintCells(opts.layer);
    const ctx = this.canvas.getContext('2d')!;
    const { width: cw, height: ch } = this.canvas;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.buffer, 0, 0, cw, ch);
    this.drawNetwork(ctx, opts);
    this.drawCursor(ctx, opts);
  }

  private paintCells(layer: Layer): void {
    const sim = this.sim;
    const w = sim.world;
    const data = this.image.data;
    data.set(this.terrain);
    const stops = RAMPS[layer];
    const lockColor = hex('#3b82f6');
    const lock = sim.policy.lockdown;
    const cells = w.landCells;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      const n0 = w.population[i];
      if (n0 <= 0) continue;
      let t = -1;
      switch (layer) {
        case 'infected': {
          const inf = sim.E[i] + sim.I[i] + sim.A[i];
          if (inf >= 0.5) t = clamp01(Math.log10((inf / n0) / 1e-5) / 4.3); // 0.001% .. 20%
          if (inf >= 0.5 && t < 0.04) t = 0.04;
          break;
        }
        case 'deaths': {
          const d = sim.D[i];
          if (d >= 0.5) t = clamp01(Math.log10((d / n0) * 1e5) / 4.5);
          if (d >= 0.5 && t < 0.04) t = 0.04;
          break;
        }
        case 'immune':
          t = (sim.R[i] + sim.V[i]) / n0;
          if (t < 0.002) t = -1;
          break;
        case 'susceptible':
          t = sim.S[i] / n0;
          break;
        case 'population':
          t = clamp01((Math.log10(n0 + 1) - 1.5) / 4.5);
          break;
      }
      const p = i * 4;
      if (t >= 0) {
        const c = ramp(stops, t);
        const a = layer === 'susceptible' || layer === 'population' ? 0.25 + 0.6 * t : 0.2 + 0.8 * t * t;
        data[p] = data[p] * (1 - a) + c[0] * a;
        data[p + 1] = data[p + 1] * (1 - a) + c[1] * a;
        data[p + 2] = data[p + 2] * (1 - a) + c[2] * a;
      }
      if (lock[i] > 0) {
        const x = i % w.width;
        const y = (i / w.width) | 0;
        const stripe = (x + y) % 4 === 0;
        const a = stripe ? 0.55 : 0.28;
        data[p] = data[p] * (1 - a) + lockColor[0] * a;
        data[p + 1] = data[p + 1] * (1 - a) + lockColor[1] * a;
        data[p + 2] = data[p + 2] * (1 - a) + lockColor[2] * a;
      }
    }
    this.bctx.putImageData(this.image, 0, 0);
  }

  private drawNetwork(ctx: CanvasRenderingContext2D, opts: RenderOptions): void {
    const sim = this.sim;
    const w = sim.world;
    const s = this.canvas.width / w.width;
    const dpr = this.canvas.width / this.canvas.getBoundingClientRect().width || 1;
    const px = (x: number) => (x + 0.5) * s;
    const infectedAt = (cell: number) => sim.infected(cell) >= 5;
    const closed = sim.policy.closedHubs;
    const screened = sim.policy.screenedHubs;

    ctx.save();
    ctx.lineCap = 'round';
    w.links.forEach((link, k) => {
      const a = w.hubs[link.a];
      const b = w.hubs[link.b];
      const traffic = sim.routeTravelers(k);
      const isClosed = traffic <= 0;
      const selected = opts.selectedHub === a.id || opts.selectedHub === b.id;
      const hot = infectedAt(a.cell) || infectedAt(b.cell);
      ctx.beginPath();
      ctx.moveTo(px(a.x), px(a.y));
      ctx.lineTo(px(b.x), px(b.y));
      if (isClosed) {
        ctx.strokeStyle = 'rgba(248,113,113,0.35)';
        ctx.lineWidth = 1 * dpr;
        ctx.setLineDash([2 * dpr, 6 * dpr]);
        ctx.lineDashOffset = 0;
      } else {
        const alpha = selected ? 0.95 : hot ? 0.75 : 0.38;
        ctx.strokeStyle = hot ? `rgba(251,146,60,${alpha})` : `rgba(203,213,225,${alpha})`;
        const ratio = traffic / link.dailyTravelers;
        ctx.lineWidth = Math.max(0.6, 0.5 + Math.log10(Math.max(10, traffic)) / 3) * dpr * Math.min(2, 0.5 + Math.sqrt(ratio) / 2) * (selected ? 1.4 : 1);
        ctx.setLineDash([5 * dpr, 7 * dpr]);
        ctx.lineDashOffset = -opts.time * 0.02 * dpr * (0.5 + Math.min(3, ratio));
      }
      ctx.stroke();
    });
    ctx.setLineDash([]);

    // Smaller cities.
    ctx.fillStyle = 'rgba(241,245,249,0.45)';
    for (const c of w.cities.slice(w.hubs.length)) {
      ctx.beginPath();
      ctx.arc(px(c.x), px(c.y), 1.6 * dpr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Hubs.
    const hoverHub = opts.tool === 'airport' ? this.hubNear(opts.hoverCell) : -1;
    ctx.font = `600 ${11 * dpr}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    for (const h of w.hubs) {
      const x = px(h.x);
      const y = px(h.y);
      const r = 4.5 * dpr;
      const isClosed = closed.has(h.id);
      if (screened.has(h.id)) {
        ctx.beginPath();
        ctx.arc(x, y, r + 2.5 * dpr, 0, Math.PI * 2);
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.5 * dpr;
        ctx.stroke();
      }
      if (h.id === opts.selectedHub) {
        ctx.beginPath();
        ctx.arc(x, y, r + 6 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2 * dpr;
        ctx.stroke();
      } else if (h.id === hoverHub) {
        ctx.beginPath();
        ctx.arc(x, y, r + 5 * dpr, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.lineWidth = 1.5 * dpr;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = infectedAt(h.cell) ? '#ef4444' : '#e2e8f0';
      ctx.fill();
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeStyle = '#0b0f17';
      ctx.stroke();
      if (isClosed) {
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath();
        ctx.moveTo(x - r * 1.3, y - r * 1.3);
        ctx.lineTo(x + r * 1.3, y + r * 1.3);
        ctx.moveTo(x + r * 1.3, y - r * 1.3);
        ctx.lineTo(x - r * 1.3, y + r * 1.3);
        ctx.stroke();
      }
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = 'rgba(8,12,20,0.85)';
      ctx.strokeText(h.name, x + r + 4 * dpr, y);
      ctx.fillStyle = isClosed ? 'rgba(252,165,165,0.9)' : 'rgba(241,245,249,0.92)';
      ctx.fillText(h.name, x + r + 4 * dpr, y);
    }
    ctx.restore();
  }

  private drawCursor(ctx: CanvasRenderingContext2D, opts: RenderOptions): void {
    if (opts.hoverCell < 0) return;
    const w = this.sim.world;
    const s = this.canvas.width / w.width;
    const dpr = this.canvas.width / this.canvas.getBoundingClientRect().width || 1;
    const x = ((opts.hoverCell % w.width) + 0.5) * s;
    const y = (((opts.hoverCell / w.width) | 0) + 0.5) * s;
    ctx.save();
    if (opts.tool === 'lockdown' || opts.tool === 'lift') {
      ctx.beginPath();
      ctx.arc(x, y, opts.brushRadius * s, 0, Math.PI * 2);
      ctx.setLineDash([4 * dpr, 4 * dpr]);
      ctx.strokeStyle = opts.tool === 'lockdown' ? 'rgba(147,197,253,0.95)' : 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();
    } else if (opts.tool === 'seed') {
      ctx.strokeStyle = '#f87171';
      ctx.lineWidth = 1.5 * dpr;
      const r = 7 * dpr;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.moveTo(x - r * 1.6, y);
      ctx.lineTo(x - r * 0.5, y);
      ctx.moveTo(x + r * 0.5, y);
      ctx.lineTo(x + r * 1.6, y);
      ctx.moveTo(x, y - r * 1.6);
      ctx.lineTo(x, y - r * 0.5);
      ctx.moveTo(x, y + r * 0.5);
      ctx.lineTo(x, y + r * 1.6);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Nearest hub within a few cells of a cell, or -1. */
  hubNear(cell: number, maxDistance = 6): number {
    if (cell < 0) return -1;
    const w = this.sim.world;
    const x = cell % w.width;
    const y = (cell / w.width) | 0;
    let best = -1;
    let bestD = maxDistance;
    for (const h of w.hubs) {
      const d = Math.hypot(h.x - x, h.y - y);
      if (d <= bestD) {
        bestD = d;
        best = h.id;
      }
    }
    return best;
  }
}
