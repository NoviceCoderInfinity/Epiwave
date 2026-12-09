import type { Simulation } from '../sim/model';
import type { World } from '../sim/world';
import { mulberry32 } from '../sim/rng';
import { ValueNoise } from '../sim/noise';

export type Layer = 'infected' | 'deaths' | 'immune' | 'susceptible' | 'population';
export type Tool = 'seed' | 'lockdown' | 'lift' | 'airport';

type Rgb = [number, number, number];

const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function ramp(stops: Rgb[], t: number): Rgb {
  const k = clamp01(t) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(k));
  return mix(stops[i], stops[i + 1], k - i);
}

/** Vivid data ramps. Each layer keeps the colour it has everywhere else in the UI. */
const RAMPS: Record<Layer, Rgb[]> = {
  infected: ['#ffe14d', '#ff7a1a', '#f0142f'].map(hex),
  deaths: ['#e6c2ff', '#a43dff', '#5a12b0'].map(hex),
  immune: ['#c4f4ff', '#22b8ff', '#0a63d6'].map(hex),
  susceptible: ['#eaffb5', '#7bd23a', '#23861b'].map(hex),
  population: ['#fff4b8', '#ffb400', '#ff5e00'].map(hex),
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

// Terrain palette: readable real-world biomes, saturated like a strategy-game map.
const T = {
  deep: hex('#0a3a78'),
  mid: hex('#1479c4'),
  coastal: hex('#33c4e3'),
  foam: hex('#e9fbff'),
  beach: hex('#f0dca0'),
  grass: hex('#6cb83c'),
  plains: hex('#b0c457'),
  forest: hex('#2f8a3a'),
  jungle: hex('#1f9a56'),
  desert: hex('#ebc777'),
  tundra: hex('#a9b89c'),
  rock: hex('#8f8273'),
  snow: hex('#f6f9fc'),
};

/** Terrain is rendered once at this many pixels per grid cell, then scaled smoothly. */
const TERRAIN_SCALE = 5;

export interface RenderOptions {
  layer: Layer;
  tool: Tool;
  hoverCell: number;
  brushRadius: number;
  selectedHub: number;
  time: number;
}

interface Ripple {
  x: number;
  y: number;
  start: number;
  color: string;
}

export class MapRenderer {
  private sim!: Simulation;
  private world: World | null = null;
  private terrain = document.createElement('canvas');
  private landMask = document.createElement('canvas');
  private overlay = document.createElement('canvas');
  private overlayImage!: ImageData;
  private composite = document.createElement('canvas');
  private lockPath: Path2D | null = null;
  private lockVersion = -1;
  private ripples: Ripple[] = [];

  constructor(private readonly canvas: HTMLCanvasElement, sim: Simulation) {
    this.setSimulation(sim);
  }

  setSimulation(sim: Simulation): void {
    this.sim = sim;
    this.lockVersion = -1;
    this.ripples = [];
    if (this.world !== sim.world) {
      this.world = sim.world;
      this.overlay.width = sim.world.width;
      this.overlay.height = sim.world.height;
      this.overlayImage = this.overlay.getContext('2d')!.createImageData(sim.world.width, sim.world.height);
      this.buildTerrain(sim.world);
    }
  }

  /** Convert a pointer position into a grid cell (or -1 if outside). */
  cellAt(clientX: number, clientY: number): { x: number; y: number; cell: number } {
    const w = this.sim.world;
    const rect = this.canvas.getBoundingClientRect();
    const x = Math.floor(((clientX - rect.left) / rect.width) * w.width);
    const y = Math.floor(((clientY - rect.top) / rect.height) * w.height);
    if (x < 0 || y < 0 || x >= w.width || y >= w.height) return { x, y, cell: -1 };
    return { x, y, cell: y * w.width + x };
  }

  /** Screen position of the centre of a grid cell. */
  cellToClient(x: number, y: number): { x: number; y: number } {
    const w = this.sim.world;
    const rect = this.canvas.getBoundingClientRect();
    return { x: rect.left + ((x + 0.5) / w.width) * rect.width, y: rect.top + ((y + 0.5) / w.height) * rect.height };
  }

  /** A shockwave ring at a cell, for feedback when the player acts. */
  ripple(cell: number, color: string): void {
    const w = this.sim.world;
    this.ripples.push({ x: cell % w.width, y: (cell / w.width) | 0, start: performance.now(), color });
  }

  // ------------------------------------------------------------ terrain (built once per world)
  private buildTerrain(w: World): void {
    const S = TERRAIN_SCALE;
    const W = w.width * S;
    const H = w.height * S;
    this.terrain.width = this.landMask.width = W;
    this.terrain.height = this.landMask.height = H;
    const img = new ImageData(W, H);
    const mask = new ImageData(W, H);
    const d = img.data;
    const m = mask.data;
    const moisture = new ValueNoise(mulberry32(w.seed ^ 0x6b10e));
    const detail = new ValueNoise(mulberry32(w.seed ^ 0x7ee5));

    // Bilinear elevation: land is 0..1, ocean 0..-1, so the coastline is the smooth zero crossing.
    const ew = w.width;
    const eh = w.height;
    const elev = w.elevation;
    const land = w.land;
    const sample = (gx: number, gy: number): number => {
      const x = Math.max(0, Math.min(ew - 1.001, gx));
      const y = Math.max(0, Math.min(eh - 1.001, gy));
      const x0 = x | 0;
      const y0 = y | 0;
      const fx = x - x0;
      const fy = y - y0;
      const at = (cx: number, cy: number) => {
        const i = cy * ew + cx;
        // Coastal land cells have elevation ~0; nudge them up so the coast sits between cells.
        return land[i] ? Math.max(0.02, elev[i]) : Math.min(-0.02, elev[i]);
      };
      const a = at(x0, y0);
      const b = at(x0 + 1, y0);
      const c = at(x0, y0 + 1);
      const e = at(x0 + 1, y0 + 1);
      return a + (b - a) * fx + (c - a) * fy + (a - b - c + e) * fx * fy;
    };

    for (let v = 0; v < H; v++) {
      const gy = (v + 0.5) / S - 0.5;
      const lat = Math.abs((gy / eh) * 2 - 1);
      for (let u = 0; u < W; u++) {
        const gx = (u + 0.5) / S - 0.5;
        const e = sample(gx, gy);
        const p = (v * W + u) * 4;
        let c: Rgb;
        let alphaLand = smooth(-0.004, 0.004, e);
        if (e > 0) {
          const temp = 1 - lat * 0.95 - e * 0.55;
          const wet = moisture.fbm(gx / 38, gy / 38, 4) + (moisture.noise(gx / 6, gy / 6) - 0.5) * 0.05;
          // Biomes blend smoothly into each other instead of switching at hard thresholds.
          const dry = temp > 0.5 ? T.desert : T.plains;
          c = mix(dry, T.plains, smooth(0.37, 0.43, wet));
          c = mix(c, T.grass, smooth(0.45, 0.51, wet));
          const forestAmount = smooth(0.56, 0.62, wet);
          c = mix(c, temp > 0.62 ? T.jungle : T.forest, forestAmount);
          c = mix(c, T.tundra, smooth(0.26, 0.16, temp));
          c = mix(c, T.beach, smooth(0.045, 0.02, e));
          c = mix(c, T.rock, smooth(0.5, 0.66, e) * 0.9);
          c = mix(c, T.snow, Math.max(smooth(0.8, 0.88, e), smooth(0.1, 0.03, temp)));

          if (forestAmount > 0.01 && e < 0.66) {
            // Forest canopy texture.
            const n = detail.noise(gx * 7.5, gy * 7.5);
            c = mix(c, n > 0.55 ? hex('#1c5a26') : hex('#4fae4a'), Math.abs(n - 0.5) * 0.9 * forestAmount);
          } else {
            const n = detail.noise(gx * 3, gy * 3) - 0.5;
            c = [c[0] * (1 + n * 0.08), c[1] * (1 + n * 0.08), c[2] * (1 + n * 0.08)];
          }

          // Hillshade, lit from the north-west.
          const dzdx = sample(gx + 0.5, gy) - sample(gx - 0.5, gy);
          const dzdy = sample(gx, gy + 0.5) - sample(gx, gy - 0.5);
          const shade = Math.max(-0.45, Math.min(0.35, (-dzdx - dzdy) * 5.5));
          c = [c[0] * (1 + shade), c[1] * (1 + shade), c[2] * (1 + shade)];
        } else {
          const depth = -e;
          c = depth < 0.12 ? mix(T.coastal, T.mid, smooth(0, 0.12, depth)) : mix(T.mid, T.deep, smooth(0.12, 0.7, depth));
          const wave = detail.noise(gx * 2.2, gy * 4.5) - 0.5;
          c = [c[0] * (1 + wave * 0.06), c[1] * (1 + wave * 0.06), c[2] * (1 + wave * 0.06)];
          // Surf line along the coast.
          const foam = smooth(0.03, 0.0, depth) * 0.75;
          c = mix(c, T.foam, foam);
          // Fade into the page background at the map edges, so there is no visible seam.
          const edge = Math.min(gx, gy, ew - 1 - gx, eh - 1 - gy);
          c = mix(c, T.deep, smooth(10, 0, edge));
          alphaLand = 0;
        }
        d[p] = c[0];
        d[p + 1] = c[1];
        d[p + 2] = c[2];
        d[p + 3] = 255;
        m[p] = m[p + 1] = m[p + 2] = 255;
        m[p + 3] = alphaLand * 255;
      }
    }
    this.terrain.getContext('2d')!.putImageData(img, 0, 0);
    this.landMask.getContext('2d')!.putImageData(mask, 0, 0);
  }

  // ------------------------------------------------------------ per frame
  render(opts: RenderOptions): void {
    const ctx = this.canvas.getContext('2d')!;
    const { width: cw, height: ch } = this.canvas;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.terrain, 0, 0, cw, ch);

    // Data overlay at grid resolution, scaled smoothly and clipped to land.
    this.paintOverlay(opts.layer);
    if (this.composite.width !== cw || this.composite.height !== ch) {
      this.composite.width = cw;
      this.composite.height = ch;
    }
    const cx = this.composite.getContext('2d')!;
    cx.globalCompositeOperation = 'source-over';
    cx.clearRect(0, 0, cw, ch);
    cx.imageSmoothingEnabled = true;
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(this.overlay, 0, 0, cw, ch);
    cx.globalCompositeOperation = 'destination-in';
    cx.drawImage(this.landMask, 0, 0, cw, ch);
    cx.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.composite, 0, 0);

    this.drawLockdownBorders(ctx);
    this.drawNetwork(ctx, opts);
    this.drawRipples(ctx, opts.time);
    this.drawCursor(ctx, opts);
  }

  private paintOverlay(layer: Layer): void {
    const sim = this.sim;
    const w = sim.world;
    const data = this.overlayImage.data;
    data.fill(0);
    const stops = RAMPS[layer];
    const lockColor = hex('#3d8bff');
    const lock = sim.policy.lockdown;
    const cells = w.landCells;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      const n0 = w.population[i];
      let t = -1;
      if (n0 > 0) {
        switch (layer) {
          case 'infected': {
            const inf = sim.E[i] + sim.I[i] + sim.A[i];
            if (inf >= 0.5) t = Math.max(0.06, clamp01(Math.log10(inf / n0 / 1e-5) / 4.3)); // 0.001% .. 20%
            break;
          }
          case 'deaths': {
            const dd = sim.D[i];
            if (dd >= 0.5) t = Math.max(0.06, clamp01(Math.log10((dd / n0) * 1e5) / 4.5));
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
      }
      // Start from the lockdown tint, then lay the data colour over it.
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      if (lock[i] > 0) {
        r = lockColor[0];
        g = lockColor[1];
        b = lockColor[2];
        a = 0.3;
      }
      if (t >= 0) {
        const c = ramp(stops, t);
        const ca = layer === 'susceptible' || layer === 'population' ? 0.3 + 0.5 * t : 0.42 + 0.53 * t;
        const outA = ca + a * (1 - ca);
        r = (c[0] * ca + r * a * (1 - ca)) / outA;
        g = (c[1] * ca + g * a * (1 - ca)) / outA;
        b = (c[2] * ca + b * a * (1 - ca)) / outA;
        a = outA;
      }
      const p = i * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a * 255;
    }
    this.overlay.getContext('2d')!.putImageData(this.overlayImage, 0, 0);
  }

  /** Glowing borders around locked-down areas, like territory borders on a strategy map. */
  private drawLockdownBorders(ctx: CanvasRenderingContext2D): void {
    const sim = this.sim;
    if (this.lockVersion !== sim.lockdownVersion) {
      this.lockVersion = sim.lockdownVersion;
      const w = sim.world;
      const lock = sim.policy.lockdown;
      const path = new Path2D();
      let any = false;
      for (let y = 0; y < w.height; y++) {
        for (let x = 0; x < w.width; x++) {
          const i = y * w.width + x;
          if (!(lock[i] > 0)) continue;
          any = true;
          const out = (nx: number, ny: number) =>
            nx < 0 || ny < 0 || nx >= w.width || ny >= w.height || !(lock[ny * w.width + nx] > 0);
          if (out(x, y - 1)) {
            path.moveTo(x, y);
            path.lineTo(x + 1, y);
          }
          if (out(x, y + 1)) {
            path.moveTo(x, y + 1);
            path.lineTo(x + 1, y + 1);
          }
          if (out(x - 1, y)) {
            path.moveTo(x, y);
            path.lineTo(x, y + 1);
          }
          if (out(x + 1, y)) {
            path.moveTo(x + 1, y);
            path.lineTo(x + 1, y + 1);
          }
        }
      }
      this.lockPath = any ? path : null;
    }
    if (!this.lockPath) return;
    const s = this.canvas.width / sim.world.width;
    const dpr = this.dpr();
    ctx.save();
    ctx.scale(s, s);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(61,139,255,0.35)';
    ctx.lineWidth = (7 * dpr) / s;
    ctx.stroke(this.lockPath);
    ctx.strokeStyle = '#8fc4ff';
    ctx.lineWidth = (2.2 * dpr) / s;
    ctx.stroke(this.lockPath);
    ctx.restore();
  }

  private dpr(): number {
    return this.canvas.width / this.canvas.getBoundingClientRect().width || 1;
  }

  private drawNetwork(ctx: CanvasRenderingContext2D, opts: RenderOptions): void {
    const sim = this.sim;
    const w = sim.world;
    const s = this.canvas.width / w.width;
    const dpr = this.dpr();
    const px = (x: number) => (x + 0.5) * s;
    const infectedAt = (cell: number) => sim.infected(cell) >= 5;
    const closed = sim.policy.closedHubs;
    const screened = sim.policy.screenedHubs;

    // Flight arcs.
    ctx.save();
    ctx.lineCap = 'round';
    w.links.forEach((link, k) => {
      const a = w.hubs[link.a];
      const b = w.hubs[link.b];
      const ax = px(a.x);
      const ay = px(a.y);
      const bx = px(b.x);
      const by = px(b.y);
      const len = Math.hypot(bx - ax, by - ay);
      const qx = (ax + bx) / 2 + ((by - ay) / len) * len * 0.16;
      const qy = (ay + by) / 2 - ((bx - ax) / len) * len * 0.16;
      const traffic = sim.routeTravelers(k);
      const selected = opts.selectedHub === a.id || opts.selectedHub === b.id;
      const hot = infectedAt(a.cell) || infectedAt(b.cell);
      const arc = () => {
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo(qx, qy, bx, by);
      };
      if (traffic <= 0) {
        arc();
        ctx.setLineDash([2 * dpr, 6 * dpr]);
        ctx.strokeStyle = 'rgba(255,90,90,0.55)';
        ctx.lineWidth = 1.4 * dpr;
        ctx.stroke();
        return;
      }
      const ratio = traffic / link.dailyTravelers;
      const width = Math.max(1.2, 0.8 + Math.log10(Math.max(10, traffic)) / 2.6) * Math.min(2, 0.5 + Math.sqrt(ratio) / 2) * (selected ? 1.4 : 1);
      arc();
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(6,20,40,0.22)';
      ctx.lineWidth = (width + 2) * dpr;
      ctx.stroke();
      arc();
      ctx.setLineDash([7 * dpr, 6 * dpr]);
      ctx.lineDashOffset = -opts.time * 0.025 * dpr * (0.6 + Math.min(3, ratio));
      ctx.strokeStyle = hot ? (selected ? '#ffd166' : 'rgba(255,122,26,0.95)') : selected ? '#ffffff' : 'rgba(255,255,255,0.5)';
      ctx.lineWidth = width * dpr;
      ctx.stroke();
      // A plane-dot travelling along the arc.
      const t = ((opts.time / (5200 / (0.6 + Math.min(2, ratio))) + k * 0.37) % 1);
      const mx = (1 - t) * (1 - t) * ax + 2 * (1 - t) * t * qx + t * t * bx;
      const my = (1 - t) * (1 - t) * ay + 2 * (1 - t) * t * qy + t * t * by;
      ctx.beginPath();
      ctx.arc(mx, my, 2.6 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = hot ? '#ff4d2e' : '#ffffff';
      ctx.fill();
    });
    ctx.setLineDash([]);

    // Smaller towns.
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.strokeStyle = 'rgba(10,25,40,0.7)';
    ctx.lineWidth = 1 * dpr;
    for (const c of w.cities.slice(w.hubs.length)) {
      ctx.beginPath();
      ctx.arc(px(c.x), px(c.y), 1.9 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // City banners for airport cities.
    const hoverHub = opts.tool === 'airport' ? this.hubNear(opts.hoverCell) : -1;
    for (const h of w.hubs) {
      const x = px(h.x);
      const y = px(h.y);
      const isClosed = closed.has(h.id);
      const infected = infectedAt(h.cell);
      const selected = h.id === opts.selectedHub;
      const hovered = h.id === hoverHub;

      // Pin on the city itself.
      if (screened.has(h.id)) {
        ctx.beginPath();
        ctx.arc(x, y, 8 * dpr, 0, Math.PI * 2);
        ctx.strokeStyle = '#2ee6ff';
        ctx.lineWidth = 2 * dpr;
        ctx.stroke();
      }
      if (selected || hovered) {
        ctx.beginPath();
        ctx.arc(x, y, (selected ? 13 : 11) * dpr, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = (selected ? 2.5 : 1.5) * dpr;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x, y, 4.5 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = infected ? '#ff3b30' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2 * dpr;
      ctx.strokeStyle = '#0b1a2c';
      ctx.stroke();

      this.drawBanner(ctx, x, y - 10 * dpr, h.name, formatPop(h.pop), dpr, infected ? 'infected' : isClosed ? 'closed' : 'ok', selected);
    }
    ctx.restore();
  }

  private drawBanner(
    ctx: CanvasRenderingContext2D,
    x: number,
    bottom: number,
    name: string,
    pop: string,
    dpr: number,
    state: 'ok' | 'infected' | 'closed',
    selected: boolean,
  ): void {
    const h = 18 * dpr;
    ctx.font = `700 ${11.5 * dpr}px "Avenir Next Condensed", "Avenir Next", "Arial Narrow", sans-serif`;
    const nameW = ctx.measureText(name.toUpperCase()).width;
    ctx.font = `800 ${10.5 * dpr}px "Avenir Next Condensed", "Avenir Next", "Arial Narrow", sans-serif`;
    const popW = ctx.measureText(pop).width;
    const badgeW = popW + 10 * dpr;
    const w = badgeW + nameW + 14 * dpr;
    const left = x - w / 2;
    const top = bottom - h;
    const r = h / 2;
    const body = state === 'infected' ? ['#ff5a3c', '#c8102e'] : state === 'closed' ? ['#6b7488', '#3f475a'] : ['#1fb5d6', '#0b6f9e'];

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 6 * dpr;
    ctx.shadowOffsetY = 2 * dpr;
    ctx.beginPath();
    ctx.roundRect(left, top, w, h, r);
    const grad = ctx.createLinearGradient(0, top, 0, top + h);
    grad.addColorStop(0, body[0]);
    grad.addColorStop(1, body[1]);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.roundRect(left, top, w, h, r);
    ctx.lineWidth = (selected ? 2 : 1.2) * dpr;
    ctx.strokeStyle = selected ? '#ffffff' : '#f2c75c';
    ctx.stroke();
    // Population badge.
    ctx.beginPath();
    ctx.roundRect(left + 2 * dpr, top + 2 * dpr, badgeW, h - 4 * dpr, (h - 4 * dpr) / 2);
    ctx.fillStyle = 'rgba(5,15,30,0.55)';
    ctx.fill();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffe28a';
    ctx.fillText(pop, left + 2 * dpr + badgeW / 2, top + h / 2 + 0.5 * dpr);
    ctx.font = `700 ${11.5 * dpr}px "Avenir Next Condensed", "Avenir Next", "Arial Narrow", sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillText(name.toUpperCase(), left + badgeW + 8 * dpr, top + h / 2 + 1.5 * dpr);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(name.toUpperCase(), left + badgeW + 8 * dpr, top + h / 2 + 0.5 * dpr);
    if (state === 'closed') {
      ctx.strokeStyle = '#ff6b6b';
      ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath();
      ctx.moveTo(left + badgeW + 6 * dpr, top + h / 2);
      ctx.lineTo(left + w - 6 * dpr, top + h / 2);
      ctx.stroke();
    }
    ctx.textAlign = 'start';
  }

  private drawRipples(ctx: CanvasRenderingContext2D, now: number): void {
    if (this.ripples.length === 0) return;
    const s = this.canvas.width / this.sim.world.width;
    const dpr = this.dpr();
    const t0 = performance.now();
    this.ripples = this.ripples.filter((r) => t0 - r.start < 900);
    ctx.save();
    for (const r of this.ripples) {
      const k = (t0 - r.start) / 900;
      const ease = 1 - (1 - k) * (1 - k);
      for (const [delay, width] of [
        [0, 3],
        [0.18, 2],
      ] as const) {
        const kk = clamp01((k - delay) / (1 - delay));
        if (kk <= 0) continue;
        ctx.beginPath();
        ctx.arc((r.x + 0.5) * s, (r.y + 0.5) * s, (6 + 46 * (delay ? kk : ease)) * dpr, 0, Math.PI * 2);
        ctx.strokeStyle = r.color;
        ctx.globalAlpha = 1 - kk;
        ctx.lineWidth = width * dpr;
        ctx.stroke();
      }
    }
    ctx.restore();
    void now;
  }

  private drawCursor(ctx: CanvasRenderingContext2D, opts: RenderOptions): void {
    if (opts.hoverCell < 0) return;
    const w = this.sim.world;
    const s = this.canvas.width / w.width;
    const dpr = this.dpr();
    const x = ((opts.hoverCell % w.width) + 0.5) * s;
    const y = (((opts.hoverCell / w.width) | 0) + 0.5) * s;
    ctx.save();
    if (opts.tool === 'lockdown' || opts.tool === 'lift') {
      ctx.beginPath();
      ctx.arc(x, y, opts.brushRadius * s, 0, Math.PI * 2);
      ctx.fillStyle = opts.tool === 'lockdown' ? 'rgba(61,139,255,0.14)' : 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.setLineDash([5 * dpr, 4 * dpr]);
      ctx.strokeStyle = opts.tool === 'lockdown' ? '#8fc4ff' : '#ffffff';
      ctx.lineWidth = 2 * dpr;
      ctx.stroke();
    } else if (opts.tool === 'seed') {
      const pulse = 1 + Math.sin(opts.time / 180) * 0.08;
      const r = 8 * dpr * pulse;
      ctx.strokeStyle = '#ff3b30';
      ctx.lineWidth = 2 * dpr;
      ctx.shadowColor = 'rgba(255,59,48,0.7)';
      ctx.shadowBlur = 8 * dpr;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.moveTo(x - r * 1.7, y);
      ctx.lineTo(x - r * 0.55, y);
      ctx.moveTo(x + r * 0.55, y);
      ctx.lineTo(x + r * 1.7, y);
      ctx.moveTo(x, y - r * 1.7);
      ctx.lineTo(x, y - r * 0.55);
      ctx.moveTo(x, y + r * 0.55);
      ctx.lineTo(x, y + r * 1.7);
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

function formatPop(n: number): string {
  if (n >= 1e6) return `${+(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(Math.round(n));
}
