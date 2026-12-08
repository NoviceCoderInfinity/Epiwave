import { mulberry32, type Rng } from './rng';
import { ValueNoise } from './noise';

export interface City {
  name: string;
  x: number;
  y: number;
  cell: number;
  pop: number;
}

/** A travel hub (airport) sitting on a city's centre cell. */
export interface Hub {
  id: number;
  name: string;
  x: number;
  y: number;
  cell: number;
  pop: number;
}

/** An undirected travel route between two hubs. */
export interface Link {
  a: number;
  b: number;
  /** Baseline travellers per day in each direction. */
  dailyTravelers: number;
}

export interface World {
  seed: number;
  width: number;
  height: number;
  /** 1 = land, 0 = ocean. */
  land: Uint8Array;
  /** Land: 0 (coast) .. 1 (peaks). Ocean: 0 .. -1 (deepest). */
  elevation: Float32Array;
  /** Initial people per cell. */
  population: Float64Array;
  /** Hospital beds per cell. */
  beds: Float64Array;
  landCells: Int32Array;
  /** Edges between 4-neighbouring land cells, each listed once. */
  edgeA: Int32Array;
  edgeB: Int32Array;
  /** Terrain mobility factor per edge (mountains slow movement). */
  edgeTerrain: Float32Array;
  cities: City[];
  hubs: Hub[];
  links: Link[];
  totalPopulation: number;
}

export const BEDS_PER_CAPITA = 0.003;

const SYLLABLES = [
  'ka', 'ra', 'to', 'mi', 'sen', 'dor', 'va', 'lin', 'mar', 'os', 'tel', 'qu', 'an', 'bri',
  'co', 'zel', 'fa', 'nor', 'ith', 'ul', 've', 'sar', 'gan', 'pe', 'lo', 'du', 'hal', 'ry',
];
const ENDINGS = ['', '', 'a', 'ia', 'on', 'ar', 'is', 'um', 'or', 'en'];

function makeName(rng: Rng, used: Set<string>): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    const count = rng() < 0.3 ? 3 : 2;
    let s = '';
    for (let i = 0; i < count; i++) s += SYLLABLES[Math.floor(rng() * SYLLABLES.length)];
    s += ENDINGS[Math.floor(rng() * ENDINGS.length)];
    const name = s[0].toUpperCase() + s.slice(1);
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
  return `City ${used.size + 1}`;
}

export function generateWorld(seed: number, width = 320, height = 200): World {
  const rng = mulberry32(seed);
  const terrainNoise = new ValueNoise(rng);
  const warpNoise = new ValueNoise(rng);
  const size = width * height;

  // --- Terrain: warped fBm with an ocean falloff toward the map edges.
  const raw = new Float32Array(size);
  const featureScale = Math.max(width, height) / 4.5;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = (x / width) * 2 - 1;
      const ny = (y / height) * 2 - 1;
      const warp = warpNoise.fbm(x / (featureScale * 0.7), y / (featureScale * 0.7), 3) * 1.5;
      let e = terrainNoise.fbm(x / featureScale + warp, y / featureScale + warp, 6);
      e -= 0.55 * (nx * nx * 0.7 + ny * ny);
      raw[y * width + x] = e;
    }
  }
  const sorted = Float32Array.from(raw).sort();
  const sea = sorted[Math.floor(size * 0.56)];
  const lo = sorted[0];
  const hi = sorted[size - 1];

  const land = new Uint8Array(size);
  const elevation = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const x = i % width;
    const y = (i / width) | 0;
    const border = x === 0 || y === 0 || x === width - 1 || y === height - 1;
    const isLand = raw[i] > sea && !border;
    land[i] = isLand ? 1 : 0;
    elevation[i] = isLand ? (raw[i] - sea) / (hi - sea) : -Math.max(0, Math.min(1, (sea - raw[i]) / (sea - lo)));
  }

  // --- Rural population: textured, thinner in the mountains.
  const population = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    if (!land[i]) continue;
    const x = i % width;
    const y = (i / width) | 0;
    const texture = 0.3 + 1.4 * warpNoise.fbm(x / 25 + 100, y / 25 + 100, 4);
    population[i] = 1500 * texture * Math.pow(1 - elevation[i], 2.5);
  }

  // --- Cities: Zipf-distributed sizes, spaced apart, in lowlands.
  const cities: City[] = [];
  const usedNames = new Set<string>();
  const targetCities = Math.max(8, Math.round((36 * size) / 64000));
  const minSpacing = Math.max(6, Math.round(Math.sqrt(size / targetCities) * 0.55));
  for (let attempt = 0; attempt < 20000 && cities.length < targetCities; attempt++) {
    const x = 1 + Math.floor(rng() * (width - 2));
    const y = 1 + Math.floor(rng() * (height - 2));
    const cell = y * width + x;
    if (!land[cell] || elevation[cell] > 0.45) continue;
    if (cities.some((c) => Math.hypot(c.x - x, c.y - y) < minSpacing)) continue;
    const rank = cities.length + 1;
    cities.push({ name: makeName(rng, usedNames), x, y, cell, pop: 9e6 / rank });
  }
  for (const city of cities) {
    const radius = 1 + 2.2 * Math.sqrt(city.pop / 9e6);
    const reach = Math.ceil(radius * 3);
    const cells: number[] = [];
    const weights: number[] = [];
    let sum = 0;
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const x = city.x + dx;
        const y = city.y + dy;
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const cell = y * width + x;
        if (!land[cell]) continue;
        const w = Math.exp(-(dx * dx + dy * dy) / (2 * radius * radius));
        cells.push(cell);
        weights.push(w);
        sum += w;
      }
    }
    for (let k = 0; k < cells.length; k++) population[cells[k]] += (city.pop * weights[k]) / sum;
  }

  // --- Travel hubs and routes (gravity model: big, close cities connect most).
  const hubs: Hub[] = cities.slice(0, Math.min(12, cities.length)).map((c, id) => ({
    id,
    name: c.name,
    x: c.x,
    y: c.y,
    cell: c.cell,
    pop: c.pop,
  }));
  const links: Link[] = [];
  const seen = new Set<string>();
  for (const a of hubs) {
    const candidates = hubs
      .filter((b) => b.id !== a.id)
      .map((b) => {
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        return { b, d, g: (a.pop * b.pop) / Math.pow(d, 1.2) };
      })
      .sort((p, q) => q.g - p.g)
      .slice(0, 3);
    for (const { b, d } of candidates) {
      const key = `${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({
        a: Math.min(a.id, b.id),
        b: Math.max(a.id, b.id),
        dailyTravelers: Math.round((0.0005 * Math.sqrt(a.pop * b.pop)) / (1 + d / 200)),
      });
    }
  }

  // --- Land cells, edges and hospital capacity.
  const landList: number[] = [];
  const edgeA: number[] = [];
  const edgeB: number[] = [];
  const edgeTerrain: number[] = [];
  const beds = new Float64Array(size);
  let totalPopulation = 0;
  for (let i = 0; i < size; i++) {
    if (!land[i]) continue;
    landList.push(i);
    totalPopulation += population[i];
    beds[i] = population[i] * BEDS_PER_CAPITA;
    const x = i % width;
    const neighbours = [x < width - 1 ? i + 1 : -1, i + width < size ? i + width : -1];
    for (const j of neighbours) {
      if (j < 0 || !land[j]) continue;
      edgeA.push(i);
      edgeB.push(j);
      const h = Math.max(elevation[i], elevation[j]);
      edgeTerrain.push(1 - 0.75 * Math.pow(h, 1.5));
    }
  }

  return {
    seed,
    width,
    height,
    land,
    elevation,
    population,
    beds,
    landCells: Int32Array.from(landList),
    edgeA: Int32Array.from(edgeA),
    edgeB: Int32Array.from(edgeB),
    edgeTerrain: Float32Array.from(edgeTerrain),
    cities,
    hubs,
    links,
    totalPopulation,
  };
}

export function nearestCity(world: World, x: number, y: number): { city: City; distance: number } | null {
  let best: City | null = null;
  let bestD = Infinity;
  for (const c of world.cities) {
    const d = Math.hypot(c.x - x, c.y - y);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best ? { city: best, distance: bestD } : null;
}
