import './style.css';
import { generateWorld, nearestCity, type World } from './sim/world';
import { PRESETS, type DiseaseParams, type Preset } from './sim/disease';
import { Simulation, TUNING, formatDayOfYear, monthStartDay, type SimEvent } from './sim/model';
import { MapRenderer, LAYER_INFO, layerColor, type Layer, type Tool } from './render/mapRenderer';
import { drawDailyChart, drawStackChart, SERIES } from './render/charts';
import { createSlider, createToggle, type SliderHandle, type ToggleHandle } from './ui/controls';
import { formatCount, formatMoney, formatPercent } from './ui/format';
import { icon, type IconName } from './ui/icons';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

// ---------------------------------------------------------------- loading screen
// World generation and terrain painting are synchronous, so yield a frame between stages to let
// the progress bar move.
const TIPS = [
  'Silent carriers never show symptoms, so airport screening misses them.',
  'Lockdowns work best early. Long ones wear down morale and lose their grip.',
  'Testing has limited capacity. Once cases outgrow it, coverage collapses.',
  'Hospitals that overflow make the same disease far deadlier.',
  'Winter speeds spread up; the north and south of the map have opposite seasons.',
];
const loadStarted = performance.now();
$('#loader-tip').textContent = `Tip: ${TIPS[Math.floor(Math.random() * TIPS.length)]}`;
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
async function loadStep(percent: number, text: string) {
  $('#loader-fill').style.width = `${percent}%`;
  $('#loader-text').textContent = text;
  await nextFrame();
  await new Promise((r) => setTimeout(r, 120));
}
await loadStep(12, 'Raising continents…');

// ---------------------------------------------------------------- state
let worldSeed = Math.floor(Math.random() * 1e9);
let world: World = generateWorld(worldSeed);
let totalBeds = sumBeds(world);
await loadStep(45, 'Painting terrain…');
const params: DiseaseParams = { ...PRESETS[1].params };
let presetId = PRESETS[1].id;
const movement = { localMobility: 0.4, travelMultiplier: 1 };
let startMonth = 0;
let sim = createSim();

let running = false;
let speed = 5; // simulated days per real second
let stepAccumulator = 0;
let tool: Tool = 'seed';
let layer: Layer = 'infected';
let brushRadius = 10;
let hoverCell = -1;
let pointer = { x: 0, y: 0 };
let painting = false;
let renderedEvents = 0;
let selectedHub = -1;

function createSim(): Simulation {
  const s = new Simulation(world, params, worldSeed ^ 0x5eed);
  s.policy.localMobility = movement.localMobility;
  s.policy.travelMultiplier = movement.travelMultiplier;
  s.startDayOfYear = monthStartDay(startMonth);
  return s;
}

function sumBeds(w: World): number {
  let s = 0;
  for (let i = 0; i < w.beds.length; i++) s += w.beds[i];
  return s;
}

const canvas = $<HTMLCanvasElement>('#map');
const renderer = new MapRenderer(canvas, sim);
await loadStep(85, 'Opening airports…');
const tip = $('#tip');

// ---------------------------------------------------------------- pathogen look
const PRESET_COLORS: Record<string, string> = {
  flu: '#1fb6ff',
  covid: '#ff8a1f',
  measles: '#ff3b5c',
  ebola: '#b45cff',
  novel: '#14e0b4',
  custom: '#e2e8f0',
};
const logScale = (v: number, lo: number, hi: number) => Math.max(0.04, Math.min(1, Math.log(v / lo) / Math.log(hi / lo)));

const pips = (v: number) => {
  const n = Math.max(1, Math.round(v * 5));
  return `<span class="pips">${[0, 1, 2, 3, 4].map((k) => `<i${k < n ? ' class="on"' : ''}></i>`).join('')}</span>`;
};

function presetCard(p: Preset, compact: boolean): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'preset';
  b.dataset.preset = p.id;
  b.style.setProperty('--pc', PRESET_COLORS[p.id] ?? '#e2e8f0');
  const spread = logScale(p.params.R0, 0.8, 16);
  const lethal = logScale(p.params.ifr, 0.0005, 0.6);
  const stealth = Math.min(1, 0.65 * (p.params.asymptomaticShare / 0.5) + 0.35 * (p.params.incubationDays / 14));
  b.innerHTML = `
    <span class="ball">${icon('virus', compact ? 20 : 34)}</span>
    <span class="preset-name">${p.name}</span>
    <span class="preset-desc">${p.description}</span>
    <span class="preset-stats">
      <span>Spread</span>${pips(spread)}
      <span>Lethality</span>${pips(lethal)}
      <span>Stealth</span>${pips(stealth)}
    </span>
    <span class="preset-cta">Release</span>`;
  return b;
}

// ---------------------------------------------------------------- intro screen
const intro = $('#intro');
$('#intro-gear').innerHTML = icon('sliders', 13);

const THREATS: [number, string, string][] = [
  [0.3, 'Threat · Low', '#5ee07a'],
  [0.5, 'Threat · Moderate', '#ffd21f'],
  [0.7, 'Threat · High', '#ff9a1f'],
  [Infinity, 'Threat · Extreme', '#ff4b4b'],
];
let heroId = presetId;

function selectHero(id: string) {
  const p = PRESETS.find((q) => q.id === id);
  if (!p) return;
  heroId = id;
  const color = PRESET_COLORS[id] ?? '#e2e8f0';
  intro.style.setProperty('--pc', color);
  $('#roster').querySelectorAll<HTMLElement>('.tile').forEach((t) => {
    t.classList.toggle('active', t.dataset.preset === id);
    t.setAttribute('aria-selected', String(t.dataset.preset === id));
  });
  const spread = logScale(p.params.R0, 0.8, 16);
  const lethal = logScale(p.params.ifr, 0.0005, 0.6);
  const stealth = Math.min(1, 0.65 * (p.params.asymptomaticShare / 0.5) + 0.35 * (p.params.incubationDays / 14));
  const threat = THREATS.find(([limit]) => 0.45 * spread + 0.55 * lethal < limit)!;
  const tag = $('#hero-tag');
  tag.textContent = threat[1];
  tag.style.setProperty('--tag', threat[2]);
  $('#hero-name').textContent = p.name;
  $('#hero-desc').textContent = p.description;
  layoutWheel();
  const row = (ic: IconName, c: string, label: string, f: number, value: string) =>
    `<div class="stat-row" style="--c:${c}"><span class="ball">${icon(ic, 16)}</span><span class="label">${label}</span><span class="meter"><span style="width:${Math.max(0.05, Math.min(1, f)) * 100}%"></span></span><span class="value">${value}</span></div>`;
  $('#hero-stats').innerHTML = [
    row('virus', '#ff5a1f', 'Spread', spread, `R0 ${+p.params.R0.toFixed(1)}`),
    row('skull', '#a43dff', 'Lethality', lethal, formatPercent(p.params.ifr, p.params.ifr < 0.01 ? 2 : 1)),
    row('calendar', '#22b8ff', 'Incubation', p.params.incubationDays / 21, `${p.params.incubationDays} d`),
    row('users', '#ff4fa3', 'Stealth', stealth, formatPercent(p.params.asymptomaticShare, 0)),
  ].join('');
}

/**
 * The front of a turning cylinder: cards sit side by side on one centre line. The selected card
 * is nearest and largest; cards further round shrink toward the centre line and angle away, so
 * the row tapers into a lens shape at both ends.
 */
const CARD_STEP = 34; // degrees round the cylinder between neighbouring cards
let lastOffsets: number[] = [];
function layoutWheel() {
  const tiles = [...$('#roster').querySelectorAll<HTMLElement>('.tile')];
  const n = tiles.length;
  const k = PRESETS.findIndex((p) => p.id === heroId);
  const R = parseFloat(getComputedStyle($('#wheel')).getPropertyValue('--R')) || 420;
  tiles.forEach((t, i) => {
    let off = i - k;
    if (off > n / 2) off -= n;
    if (off < -n / 2) off += n;
    const dist = Math.abs(off);
    const a = off * CARD_STEP;
    const scale = off === 0 ? 1.08 : Math.max(0.55, 0.86 - (dist - 1) * 0.16);
    // A card that wraps from one end to the other jumps rather than sweeping across the front.
    const wrapped = lastOffsets.length === n && Math.abs(lastOffsets[i] - off) > 1;
    if (wrapped) t.style.transition = 'none';
    t.style.transform = `translate(-50%, -50%) translateZ(${-R}px) rotateY(${a}deg) translateZ(${R}px) rotateY(${-a * 0.6}deg) scale(${scale})`;
    t.style.opacity = String(off === 0 ? 1 : Math.max(0.25, 0.85 - (dist - 1) * 0.45));
    t.style.filter = dist >= 2 ? 'blur(1.5px) saturate(0.75)' : dist === 1 ? 'saturate(0.9)' : 'none';
    if (wrapped) {
      void t.offsetWidth;
      t.style.transition = '';
    }
    lastOffsets[i] = off;
  });
  $('#wheel-dots').innerHTML = PRESETS.map((p, i) => `<i class="${i === k ? 'on' : ''}" style="--pc:${PRESET_COLORS[p.id]}"></i>`).join('');
}

function turnWheel(step: number) {
  const n = PRESETS.length;
  const k = PRESETS.findIndex((p) => p.id === heroId);
  selectHero(PRESETS[(((k + step) % n) + n) % n].id);
}

function releaseHero() {
  if (intro.hidden || intro.classList.contains('out')) return;
  applyPreset(heroId);
  intro.classList.add('out');
  setTimeout(() => (intro.hidden = true), 700);
  setTool('seed');
  updateBanner();
}

PRESETS.forEach((p, i) => {
  const t = document.createElement('button');
  t.className = 'tile';
  t.dataset.preset = p.id;
  t.setAttribute('role', 'option');
  t.style.setProperty('--pc', PRESET_COLORS[p.id] ?? '#e2e8f0');
  t.style.setProperty('--i', String(i));
  t.innerHTML = `${icon('virus', 60)}<span class="tile-name">${p.name}</span>`;
  t.addEventListener('click', () => {
    if (wheelDragged) return;
    if (heroId === p.id) releaseHero();
    else selectHero(p.id);
  });
  $('#roster').append(t);
});
$('#hero-go').addEventListener('click', releaseHero);
$('#wheel-prev').innerHTML = icon('chevronLeft', 26);
$('#wheel-next').innerHTML = icon('chevronRight', 26);
$('#wheel-prev').addEventListener('click', () => turnWheel(-1));
$('#wheel-next').addEventListener('click', () => turnWheel(1));

// Scroll or drag to turn. Each gesture turns exactly one step: after a turn, input is ignored
// until the gesture (including a trackpad's momentum tail) has been quiet for a moment.
const SCROLL_THRESHOLD = 40; // accumulated scroll needed to count as a deliberate turn
const GESTURE_QUIET_MS = 320;
let scrollAccum = 0;
let scrollLocked = false;
let scrollQuietTimer = 0;
$('#wheel').addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    clearTimeout(scrollQuietTimer);
    scrollQuietTimer = window.setTimeout(() => {
      scrollLocked = false;
      scrollAccum = 0;
    }, GESTURE_QUIET_MS);
    if (scrollLocked) return;
    scrollAccum += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(scrollAccum) >= SCROLL_THRESHOLD) {
      turnWheel(scrollAccum > 0 ? 1 : -1);
      scrollLocked = true;
    }
  },
  { passive: false },
);
let dragX: number | null = null;
let wheelDragged = false;
$('#wheel').addEventListener('pointerdown', (e) => {
  if ((e.target as HTMLElement).closest('.wheel-arrow')) return;
  dragX = e.clientX;
  wheelDragged = false;
});
window.addEventListener('pointermove', (e) => {
  if (dragX === null || wheelDragged) return;
  const dx = e.clientX - dragX;
  if (Math.abs(dx) > 60) {
    turnWheel(dx < 0 ? 1 : -1);
    wheelDragged = true; // one step per drag
  }
});
window.addEventListener('pointerup', () => {
  dragX = null;
  setTimeout(() => (wheelDragged = false), 0);
});
window.addEventListener('resize', layoutWheel);
window.addEventListener('keydown', (e) => {
  if (intro.hidden || intro.classList.contains('out') || !$('#loader').hidden) return;
  if (e.repeat && e.key !== 'Enter') return; // holding a key still turns only one step
  const k = PRESETS.findIndex((p) => p.id === heroId);
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') selectHero(PRESETS[(k + 1) % PRESETS.length].id);
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') selectHero(PRESETS[(k - 1 + PRESETS.length) % PRESETS.length].id);
  else if (e.key === 'Enter') releaseHero();
  else return;
  e.preventDefault();
});
selectHero(heroId);

// ---------------------------------------------------------------- time controls
const playBtn = $<HTMLButtonElement>('#play');
function setRunning(on: boolean) {
  running = on;
  playBtn.innerHTML = icon(on ? 'pause' : 'play', 16);
  playBtn.classList.toggle('running', on);
  updateBanner();
}
playBtn.addEventListener('click', () => setRunning(!running));

$('#speed').addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button');
  if (!btn) return;
  speed = Number(btn.dataset.speed);
  $('#speed').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
});

function restart() {
  sim = createSim();
  renderer.setSimulation(sim);
  renderedEvents = 0;
  stepAccumulator = 0;
  $('#log').innerHTML = '';
  $('#toasts').innerHTML = '';
  closeInspector();
  setRunning(false);
  refreshPanels();
}
$('#reset').innerHTML = icon('restart', 17);
$('#reset').addEventListener('click', restart);

// ---------------------------------------------------------------- modes (top right)
const MODES: Record<Tool, { icon: IconName; color: string }> = {
  seed: { icon: 'target', color: '#ff3b30' },
  lockdown: { icon: 'lock', color: '#3d8bff' },
  lift: { icon: 'unlock', color: '#cfe3ee' },
  airport: { icon: 'plane', color: '#ffb400' },
};
const toolsEl = $('#tools');
toolsEl.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
  const m = MODES[b.dataset.tool as Tool];
  b.querySelector('.mi')!.innerHTML = icon(m.icon, 16);
  b.style.setProperty('--mc', m.color);
});
const toolKeys: Record<string, Tool> = { '1': 'seed', '2': 'lockdown', '3': 'lift', '4': 'airport' };

function setTool(t: Tool) {
  tool = t;
  toolsEl.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  $('#brush-wrap').classList.toggle('hidden', t !== 'lockdown' && t !== 'lift');
  if (t !== 'airport') closeInspector();
  positionModeIndicator();
  updateBanner();
}
function positionModeIndicator() {
  const active = toolsEl.querySelector<HTMLButtonElement>('button.active');
  const ind = $('#mode-indicator');
  if (!active) return;
  ind.style.setProperty('--mi', MODES[tool].color);
  ind.style.left = `${active.offsetLeft}px`;
  ind.style.width = `${active.offsetWidth}px`;
}
toolsEl.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button');
  if (btn?.dataset.tool) setTool(btn.dataset.tool as Tool);
});
const brushInput = $<HTMLInputElement>('#brush');
const paintBrushFill = () => brushInput.style.setProperty('--fill', `${((brushRadius - 2) / 28) * 100}%`);
brushInput.addEventListener('input', () => {
  brushRadius = Number(brushInput.value);
  paintBrushFill();
});
paintBrushFill();

// ---------------------------------------------------------------- map input
function applyTool(cell: number, x: number, y: number, isDown: boolean) {
  if (cell < 0) return;
  if (tool === 'seed' && isDown) {
    if (sim.seed(cell, 20)) {
      renderer.ripple(cell, '#ff3b30');
      flushEvents();
      refreshPanels();
      updateBanner();
    }
  } else if (tool === 'lockdown' || tool === 'lift') {
    sim.paintLockdown(x, y, brushRadius, tool === 'lockdown' ? 1 : 0);
  } else if (tool === 'airport' && isDown) {
    const hub = renderer.hubNear(cell);
    if (hub >= 0) {
      renderer.ripple(world.hubs[hub].cell, '#ffb400');
      selectHub(hub);
    } else closeInspector();
  }
}

canvas.addEventListener('pointerdown', (e) => {
  const { x, y, cell } = renderer.cellAt(e.clientX, e.clientY);
  painting = true;
  canvas.setPointerCapture(e.pointerId);
  applyTool(cell, x, y, true);
});
canvas.addEventListener('pointermove', (e) => {
  const { x, y, cell } = renderer.cellAt(e.clientX, e.clientY);
  hoverCell = cell;
  pointer = { x: e.clientX, y: e.clientY };
  if (painting && (tool === 'lockdown' || tool === 'lift')) applyTool(cell, x, y, false);
  updateMapTip();
});
const stopPainting = () => {
  painting = false;
};
canvas.addEventListener('pointerup', stopPainting);
canvas.addEventListener('pointercancel', stopPainting);
canvas.addEventListener('pointerleave', () => {
  hoverCell = -1;
  updateMapTip();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (settingsOpen) closeSettings();
    else if (selectedHub >= 0) closeInspector();
    else setReport(false);
    return;
  }
  if ((e.target as HTMLElement).matches('input, select, textarea') || !intro.hidden) return;
  if (e.code === 'Space') {
    e.preventDefault();
    // Don't let Space also press whichever button was clicked last.
    (document.activeElement as HTMLElement | null)?.blur();
    setRunning(!running);
  } else if (toolKeys[e.key]) {
    setTool(toolKeys[e.key]);
  } else if (e.key === 'r' || e.key === 'R') {
    setReport(!reportOpen);
  } else if (e.key === 's' || e.key === 'S') {
    if (settingsOpen) closeSettings();
    else openSettings();
  }
});

// ---------------------------------------------------------------- layers (bottom left)
const layersEl = $('#layers');
for (const key of Object.keys(LAYER_INFO) as Layer[]) {
  const b = document.createElement('button');
  b.textContent = LAYER_INFO[key].label;
  b.dataset.layer = key;
  b.style.setProperty('--lc', layerColor(key, 0.7));
  b.addEventListener('click', () => setLayer(key));
  layersEl.append(b);
}
function setLayer(l: Layer) {
  layer = l;
  layersEl.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('active', b.dataset.layer === l));
  const stops = [0, 0.5, 1].map((t) => layerColor(l, t)).join(',');
  $('#legend').innerHTML = `<span class="bar" style="background:linear-gradient(90deg,${stops})"></span>${LAYER_INFO[l].legend}`;
}
setLayer('infected');

// ---------------------------------------------------------------- settings drawer
const drawer = $('#settings');
const scrim = $('#scrim');
let settingsOpen = false;
$('#open-settings').innerHTML = icon('sliders', 20);
$('#close-settings').innerHTML = icon('close', 16);
function openSettings(tab?: string) {
  settingsOpen = true;
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
  scrim.hidden = false;
  if (tab) setTab(tab);
}
function closeSettings() {
  settingsOpen = false;
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
  scrim.hidden = true;
}
function setTab(tab: string) {
  $('#drawer-tabs').querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  drawer.querySelectorAll<HTMLElement>('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== tab));
}
$('#open-settings').addEventListener('click', () => (settingsOpen ? closeSettings() : openSettings()));
$('#close-settings').addEventListener('click', closeSettings);
scrim.addEventListener('click', closeSettings);
$('#drawer-tabs').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (b?.dataset.tab) setTab(b.dataset.tab);
});

// ---------------------------------------------------------------- pathogen settings
const presetGrid = $('#preset-grid');
for (const p of PRESETS) {
  const card = presetCard(p, true);
  card.addEventListener('click', () => applyPreset(p.id));
  presetGrid.append(card);
}

const diseaseBox = $('#disease-sliders');
const days = (v: number) => `${+v.toFixed(1)} days`;
const pct = (v: number) => formatPercent(v, v < 0.01 ? 2 : 1);
const markCustom = () => {
  presetId = 'custom';
  $('#preset-desc').textContent = 'Your own pathogen. Change any slider at any time, even mid-outbreak.';
  syncPresetUi();
};
const diseaseSliders: Record<keyof DiseaseParams, SliderHandle> = {
  R0: createSlider(diseaseBox, {
    label: 'R₀ (people infected by one case)', min: 0.5, max: 18, log: true, value: params.R0,
    format: (v) => v.toFixed(2),
    onInput: (v) => { params.R0 = v; markCustom(); },
  }),
  incubationDays: createSlider(diseaseBox, {
    label: 'Incubation period', min: 1, max: 21, step: 0.5, value: params.incubationDays, format: days,
    onInput: (v) => { params.incubationDays = v; markCustom(); },
  }),
  infectiousDays: createSlider(diseaseBox, {
    label: 'Infectious period', min: 1, max: 21, step: 0.5, value: params.infectiousDays, format: days,
    onInput: (v) => { params.infectiousDays = v; markCustom(); },
  }),
  ifr: createSlider(diseaseBox, {
    label: 'Fatality rate', min: 0.0001, max: 0.7, log: true, value: params.ifr, format: pct,
    hint: 'Up to 3× higher where hospitals run out of beds.',
    onInput: (v) => { params.ifr = v; markCustom(); },
  }),
  hospitalRate: createSlider(diseaseBox, {
    label: 'Need a hospital bed', min: 0.001, max: 0.9, log: true, value: params.hospitalRate, format: pct,
    onInput: (v) => { params.hospitalRate = v; markCustom(); },
  }),
  immunityDays: createSlider(diseaseBox, {
    label: 'Immunity lasts', min: 0, max: 730, step: 10, value: params.immunityDays,
    format: (v) => (v === 0 ? 'lifelong' : `${v} days`),
    onInput: (v) => { params.immunityDays = v; markCustom(); },
  }),
  sickMobility: createSlider(diseaseBox, {
    label: 'Sick people still travel', min: 0, max: 1, step: 0.05, value: params.sickMobility,
    format: (v) => formatPercent(v, 0),
    hint: 'Low values model illnesses that keep people in bed.',
    onInput: (v) => { params.sickMobility = v; markCustom(); },
  }),
  asymptomaticShare: createSlider(diseaseBox, {
    label: 'Silent carriers (no symptoms)', min: 0, max: 0.9, step: 0.05, value: params.asymptomaticShare,
    format: (v) => formatPercent(v, 0),
    hint: 'Half as infectious, but they move freely and slip past screening and testing.',
    onInput: (v) => { params.asymptomaticShare = v; markCustom(); },
  }),
  seasonality: createSlider(diseaseBox, {
    label: 'Seasonal swing', min: 0, max: 0.5, step: 0.05, value: params.seasonality,
    format: (v) => (v === 0 ? 'none' : `±${Math.round(v * 100)}%`),
    hint: 'Spreads faster in winter. The north and south of the map have opposite seasons.',
    onInput: (v) => { params.seasonality = v; markCustom(); },
  }),
};

function applyPreset(id: string) {
  const preset = PRESETS.find((p) => p.id === id);
  if (!preset) return;
  presetId = id;
  Object.assign(params, preset.params);
  for (const key of Object.keys(diseaseSliders) as (keyof DiseaseParams)[]) diseaseSliders[key].set(params[key]);
  $('#preset-desc').textContent = preset.description;
  syncPresetUi();
}
function syncPresetUi() {
  presetGrid.querySelectorAll<HTMLElement>('.preset').forEach((c) => c.classList.toggle('active', c.dataset.preset === presetId));
  const name = PRESETS.find((p) => p.id === presetId)?.name ?? 'Custom pathogen';
  $('#hud-pathogen').innerHTML = `<span class="dot" style="--c:${PRESET_COLORS[presetId] ?? '#e2e8f0'}"></span>${name}`;
}
applyPreset(presetId);

// ---------------------------------------------------------------- world settings
const startSelect = $<HTMLSelectElement>('#start-month');
startSelect.innerHTML = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  .map((m, i) => `<option value="${i}">${m}</option>`)
  .join('');
startSelect.addEventListener('change', () => {
  startMonth = Number(startSelect.value);
  if (sim.day === 0) sim.startDayOfYear = monthStartDay(startMonth);
  refreshPanels();
});

const moveBox = $('#movement-sliders');
createSlider(moveBox, {
  label: 'Local movement (diffusion D)', min: 0, max: 2, step: 0.05, value: movement.localMobility,
  format: (v) => v.toFixed(2),
  hint: 'Commuting and day-to-day travel between neighbouring areas.',
  onInput: (v) => { movement.localMobility = v; sim.policy.localMobility = v; },
});
const totalTravelers = () => world.links.reduce((s, _l, k) => s + sim.routeTravelers(k), 0);
const travelSlider = createSlider(moveBox, {
  label: 'Air travel volume', min: 0, max: 5, step: 0.1, value: movement.travelMultiplier,
  format: (v) => `${+v.toFixed(1)}×`,
  onInput: (v) => {
    movement.travelMultiplier = v;
    sim.policy.travelMultiplier = v;
    updateTravelHint();
  },
});
function updateTravelHint() {
  travelSlider.setHint(
    `About ${formatCount(totalTravelers())} travellers a day on ${world.links.length} routes between ${world.hubs.length} airports. Use the Airports mode to tune each one.`,
  );
}
updateTravelHint();

$('#restart-2').innerHTML = `${icon('restart', 16)}Restart`;
$('#new-map').innerHTML = `${icon('globe', 16)}New world`;
$('#restart-2').addEventListener('click', () => {
  restart();
  closeSettings();
});
$('#new-map').addEventListener('click', () => {
  worldSeed = Math.floor(Math.random() * 1e9);
  world = generateWorld(worldSeed);
  totalBeds = sumBeds(world);
  restart();
  updateTravelHint();
  closeSettings();
});

// ---------------------------------------------------------------- help
const HELP: [IconName, string, string, string][] = [
  ['target', '#ff3b30', 'Infect', 'Click land to start an outbreak of 20 people. You can add more at any time.'],
  ['lock', '#3d8bff', 'Lockdown', 'Drag to paint a lockdown. It cuts transmission and movement, but costs money and wears down morale.'],
  ['unlock', '#5f8197', 'Lift', 'Drag to remove lockdowns.'],
  ['plane', '#ffb400', 'Airports', 'Click an airport to set its traffic, close it or screen arrivals, and see infected arrivals per route.'],
  ['mask', '#22d3ee', 'Interventions', 'The ability bar at the bottom holds nationwide measures. Hover for effect and daily cost.'],
  ['globe', '#2ee07a', 'World health', 'The share of people alive and not infected. Keep it high while keeping cost and morale under control.'],
];
$('#help').innerHTML =
  `<ul class="help-list">${HELP.map(([ic, c, t, d]) => `<li><span class="ball" style="--c:${c}">${icon(ic, 18)}</span><div><strong>${t}</strong><span>${d}</span></div></li>`).join('')}</ul>
  <div class="keys">
    <span class="kbd">Space</span><span>Play or pause</span>
    <span class="kbd">1–4</span><span>Switch mode</span>
    <span class="kbd">R</span><span>Outbreak report</span>
    <span class="kbd">S</span><span>Settings</span>
    <span class="kbd">Esc</span><span>Close panels</span>
  </div>
  <p class="hint" style="margin-top:16px">Disease presets use rounded, illustrative numbers for gameplay. They are not epidemiological estimates.</p>`;

// ---------------------------------------------------------------- interventions dock
const c = TUNING.cost;
interface DockItem {
  id: string;
  icon: IconName;
  label: string;
  color: string;
  tip: () => string;
  isOn: () => boolean;
  click: () => void;
  disabled?: () => boolean;
  badge?: () => { text: string; cls?: string };
  progress?: () => number;
  cost: string;
}
const daily = (b: number) => `${formatMoney(b)}/d`;
const perDay = (b: number) => `<div class="tip-cost">${formatMoney(b)} per day while active</div>`;
const DOCK: (DockItem | 'sep')[] = [
  {
    id: 'masks', icon: 'mask', label: 'Masks', color: '#22d3ee', cost: daily(c.masks),
    tip: () => `<div class="tip-title">Masks and distancing</div><div class="tip-row">Cuts transmission by 30% × morale everywhere.</div>${perDay(c.masks)}`,
    isOn: () => sim.policy.masks,
    click: () => (sim.policy.masks = !sim.policy.masks),
  },
  {
    id: 'testing', icon: 'testTube', label: 'Testing', color: '#b45cff', cost: daily(c.testing),
    tip: () => {
      const cov = sim.policy.testing && sim.started ? `<div class="tip-row">Coverage now: <strong>${formatPercent(sim.testingCoverage, 0)}</strong> of cases found</div>` : '';
      return `<div class="tip-title">Testing and isolation</div><div class="tip-row">Isolates found cases: up to −${TUNING.isolationEffect * 100}% symptomatic spread. Capacity is limited, so coverage falls as cases grow. Silent carriers are mostly missed.</div>${cov}${perDay(c.testing)}`;
    },
    isOn: () => sim.policy.testing,
    click: () => (sim.policy.testing = !sim.policy.testing),
    badge: () =>
      sim.policy.testing && sim.started
        ? { text: formatPercent(sim.testingCoverage, 0), cls: sim.testingCoverage < 0.5 ? 'warn' : 'good' }
        : { text: '' },
  },
  {
    id: 'hospitals', icon: 'hospital', label: 'Hospitals', color: '#ff2e88', cost: daily(c.fieldHospitals),
    tip: () => `<div class="tip-title">Field hospitals</div><div class="tip-row">+50% hospital beds everywhere. Fewer deaths where hospitals overflow.</div>${perDay(c.fieldHospitals)}`,
    isOn: () => sim.policy.fieldHospitals,
    click: () => (sim.policy.fieldHospitals = !sim.policy.fieldHospitals),
  },
  {
    id: 'research', icon: 'flask', label: 'Research', color: '#2ee07a', cost: daily(c.vaccineResearch),
    tip: () => {
      const status = sim.vaccineReady
        ? 'Vaccine approved. Deploy it from the dock.'
        : `${sim.vaccineProgress} of ${TUNING.vaccineResearchDays} funded days done${sim.policy.vaccineResearch ? '' : ' (paused)'}.`;
      return `<div class="tip-title">Vaccine research</div><div class="tip-row">${status}</div>${sim.vaccineReady ? '' : perDay(c.vaccineResearch)}`;
    },
    isOn: () => sim.policy.vaccineResearch && !sim.vaccineReady,
    click: () => {
      if (!sim.vaccineReady) sim.policy.vaccineResearch = !sim.policy.vaccineResearch;
    },
    progress: () => Math.min(1, sim.vaccineProgress / TUNING.vaccineResearchDays),
    badge: () =>
      sim.vaccineReady
        ? { text: '✓', cls: 'good' }
        : sim.vaccineProgress > 0
          ? { text: `${TUNING.vaccineResearchDays - sim.vaccineProgress}d` }
          : { text: '' },
  },
  {
    id: 'deploy', icon: 'syringe', label: 'Vaccinate', color: '#00d9c0', cost: daily(c.vaccineDeploy),
    tip: () =>
      `<div class="tip-title">Deploy vaccine</div><div class="tip-row">${
        sim.vaccineReady
          ? `Vaccinates ${TUNING.vaccineRate * 100}% of susceptible people a day.`
          : 'Needs an approved vaccine first: fund Research.'
      }</div>${perDay(c.vaccineDeploy)}`,
    isOn: () => sim.policy.vaccineDeploy,
    click: () => (sim.policy.vaccineDeploy = !sim.policy.vaccineDeploy),
    disabled: () => !sim.vaccineReady,
  },
  'sep',
  {
    id: 'airports', icon: 'planeOff', label: 'Ground all', color: '#ffb400', cost: `≤${daily(c.allTravelHalted)}`,
    tip: () => {
      const all = sim.policy.closedHubs.size === world.hubs.length;
      return `<div class="tip-title">${all ? 'Reopen all airports' : 'Close all airports'}</div><div class="tip-row">${
        all ? 'Restores every route.' : 'Suspends every air route. Use Airports mode to control them one by one.'
      }</div><div class="tip-cost">Up to ${formatMoney(c.allTravelHalted)} per day while travel is down</div>`;
    },
    isOn: () => sim.policy.closedHubs.size === world.hubs.length,
    click: () => {
      const allClosed = sim.policy.closedHubs.size === world.hubs.length;
      for (const h of world.hubs) if (allClosed === sim.policy.closedHubs.has(h.id)) sim.toggleHub(h.id);
      flushEvents();
      refreshInspector();
      updateTravelHint();
    },
  },
  {
    id: 'lift', icon: 'unlock', label: 'Lift all', color: '#3d8bff', cost: 'free',
    tip: () => '<div class="tip-title">Lift all lockdowns</div><div class="tip-row">Removes every painted lockdown at once.</div>',
    isOn: () => false,
    click: () => sim.clearLockdowns(),
  },
];

const dockEl = $('#dock');
const dockButtons = new Map<string, { item: DockItem; el: HTMLButtonElement }>();
for (const item of DOCK) {
  if (item === 'sep') {
    const s = document.createElement('span');
    s.className = 'dock-sep';
    dockEl.append(s);
    continue;
  }
  const b = document.createElement('button');
  b.className = 'slot';
  b.style.setProperty('--dc', item.color);
  b.setAttribute('aria-label', item.label);
  b.innerHTML = `<span class="slot-frame">${icon(item.icon, 26)}${item.progress ? '<span class="sweep"></span>' : ''}<span class="slot-badge"></span>${
    item.disabled ? `<span class="ball slot-lock">${icon('lock', 12)}</span>` : ''
  }</span><span class="slot-label">${item.label}</span><span class="slot-cost">${item.cost}</span>`;
  b.addEventListener('click', () => {
    item.click();
    b.classList.remove('pop');
    void b.offsetWidth; // restart the squash animation
    b.classList.add('pop');
    syncDock();
    showDockTip(b, item);
  });
  b.addEventListener('mouseenter', () => showDockTip(b, item));
  b.addEventListener('mouseleave', hideTip);
  b.addEventListener('focus', () => showDockTip(b, item));
  b.addEventListener('blur', hideTip);
  dockEl.append(b);
  dockButtons.set(item.id, { item, el: b });
}

let tipOwner: HTMLElement | null = null;
function showDockTip(el: HTMLElement, item: DockItem) {
  tipOwner = el;
  tip.innerHTML = item.tip();
  tip.hidden = false;
  const r = el.getBoundingClientRect();
  const t = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(window.innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2))}px`;
  tip.style.top = `${r.top - t.height - 10}px`;
}
function hideTip() {
  tipOwner = null;
  tip.hidden = true;
}

function syncDock() {
  for (const { item, el } of dockButtons.values()) {
    el.classList.toggle('on', item.isOn());
    el.disabled = item.disabled?.() ?? false;
    const badge = el.querySelector<HTMLElement>('.slot-badge')!;
    const b = item.badge?.() ?? { text: '' };
    badge.textContent = b.text;
    badge.className = `slot-badge${b.cls ? ` ${b.cls}` : ''}`;
    if (item.progress) {
      const p = item.progress();
      const sweep = el.querySelector<HTMLElement>('.sweep')!;
      sweep.style.setProperty('--p', String(p));
      sweep.hidden = p <= 0 || p >= 1;
    }
  }
  if (tipOwner) {
    const entry = [...dockButtons.values()].find((d) => d.el === tipOwner);
    if (entry) tip.innerHTML = entry.item.tip();
  }
}

// ---------------------------------------------------------------- HUD
$('#portrait-core').innerHTML = icon('globe', 40);
const hudStats = $('#hud-stats');
const resources = $('#resources');

/** An icon-capped counter: a coloured ball overlapping a dark pill, with an optional fill. */
function chip(ic: IconName, color: string, value: string, sub: string, title: string, opts: { alert?: boolean; fill?: number } = {}) {
  const fill = opts.fill !== undefined ? `<span class="chip-fill" style="width:calc(${Math.min(1, Math.max(0, opts.fill)) * 100}% - 4px)"></span>` : '';
  return `<div class="chip${opts.alert ? ' alert' : ''}" style="--c:${color}" title="${title}">${fill}
    <span class="ball">${icon(ic, 18)}</span>
    <span class="chip-body"><span class="chip-val">${value}</span><span class="chip-sub">${sub}</span></span>
  </div>`;
}

function healthColor(h: number): string {
  return h >= 0.96 ? '#4ade80' : h >= 0.88 ? '#facc15' : '#ef4444';
}

function refreshHud() {
  const t = sim.totals();
  const last = sim.history[sim.history.length - 1];
  const total = world.totalPopulation;
  const infected = t.E + t.I + t.A;
  const healthy = Math.max(0, 1 - (infected + t.D) / total);

  // Unit frame: portrait ring, HP bar with a trailing "damage" ghost, and a threat bar.
  const hpc = healthColor(healthy);
  const portrait = $('#portrait');
  portrait.style.setProperty('--hp', String(healthy));
  portrait.style.setProperty('--hpc', hpc);
  $('#portrait-badge').textContent = formatPercent(healthy, healthy > 0.999 || healthy < 0.1 ? 0 : 1);
  const hp = $('#hpbar');
  hp.style.setProperty('--hpc', hpc);
  const width = `${healthy * 100}%`;
  (hp.querySelector('.bar-fill') as HTMLElement).style.width = width;
  // The ghost's CSS transition is delayed, so it trails behind the fill like damage taken.
  (hp.querySelector('.bar-ghost') as HTMLElement).style.width = width;
  $('#health-pct').textContent = `${formatCount(total * healthy)} / ${formatCount(total)}`;
  const share = infected / total;
  const threat = infected < 1 ? 0 : Math.max(0.03, Math.min(1, Math.log10(share / 1e-6) / 5));
  ($('#infbar').querySelector('.bar-fill') as HTMLElement).style.width = `${threat * 100}%`;
  $('#inf-count').textContent = infected < 1 ? 'none' : `${formatCount(infected)} · ${formatPercent(share)}`;

  const bedMult = sim.policy.fieldHospitals ? TUNING.fieldHospitalBedMultiplier : 1;
  const bedLoad = (t.I * params.hospitalRate) / (totalBeds * bedMult);
  const overloaded = (last?.overloadedPopulation ?? 0) > 0;
  const plus = (n: number) => (n >= 1 ? `<span class="up">▲ ${formatCount(n)}</span> today` : 'none today');

  hudStats.innerHTML = [
    chip('virus', '#ff5a1f', last ? formatCount(last.newInfections) : '0', 'new cases today', 'New infections in the last day'),
    chip('skull', '#a43dff', formatCount(t.D), last && last.newDeaths >= 1 ? plus(last.newDeaths) : 'deaths', 'Deaths so far'),
    chip('shield', '#22b8ff', formatPercent((t.R + t.V) / total, 0), `immune · ${formatCount(t.V)} vaccinated`,
      'Immune: recovered or vaccinated', { fill: (t.R + t.V) / total }),
    chip('bed', overloaded ? '#ff2e2e' : '#ff2e88', formatPercent(Math.min(9.99, bedLoad), 0), overloaded ? 'beds · overflowing' : 'beds in use',
      'Hospital beds in use worldwide. Where local hospitals overflow, more people die.', { alert: overloaded, fill: bedLoad }),
  ].join('');

  resources.innerHTML = [
    chip('coins', '#ffc21a', formatMoney(sim.economicCost), last && last.dailyCost > 0 ? `${formatMoney(last.dailyCost)} a day` : 'spent so far',
      'Economic cost of your interventions so far'),
    chip('users', sim.compliance < 0.5 ? '#ff9f1a' : '#2ee07a', formatPercent(sim.compliance, 0),
      last && last.lockedFraction > 0 ? `morale · ${formatPercent(last.lockedFraction, 0)} locked` : 'public morale',
      'Morale: how closely people follow your rules. Lockdowns and masks wear it down; it recovers when restrictions end.',
      { fill: sim.compliance, alert: sim.compliance < 0.4 }),
  ].join('');
}

// ---------------------------------------------------------------- report panel
const reportPanel = $('#stats-panel');
$('#open-stats').innerHTML = icon('chart', 20);
$('#close-stats').innerHTML = icon('close', 16);
$('#series-legend').innerHTML = [...SERIES]
  .reverse()
  .map((s) => `<span style="--c:${s.color}">${s.label}</span>`)
  .join('');
let reportOpen = false;
function setReport(open: boolean) {
  reportOpen = open;
  reportPanel.hidden = !open;
  $('#open-stats').classList.toggle('active', open);
  if (open) drawCharts();
}
$('#open-stats').addEventListener('click', () => setReport(!reportOpen));
$('#close-stats').addEventListener('click', () => setReport(false));
function drawCharts() {
  if (!reportOpen) return;
  drawStackChart($<HTMLCanvasElement>('#chart-stack'), sim.history);
  drawDailyChart($<HTMLCanvasElement>('#chart-daily'), sim.history);
}

// ---------------------------------------------------------------- readouts
function refreshPanels() {
  $('#day').textContent = String(sim.day);
  $('#date').textContent = formatDayOfYear(sim.dayOfYear);
  startSelect.disabled = sim.day > 0;
  startSelect.title = sim.day > 0 ? 'Restart to change the start month' : '';
  refreshHud();
  syncDock();
  drawCharts();
  refreshInspector();
  updateMapTip();
}

const EVENT_STYLE: Record<SimEvent['kind'], { icon: IconName; color: string; title: string }> = {
  danger: { icon: 'bolt', color: '#ff3b30', title: 'Alert' },
  warning: { icon: 'virus', color: '#ff9f1a', title: 'Spreading' },
  success: { icon: 'shield', color: '#2ee07a', title: 'Good news' },
  info: { icon: 'globe', color: '#22b8ff', title: 'Update' },
};

/** A big, bouncy banner for the moments that matter (at most one every few seconds). */
let lastSplash = 0;
function splash(ev: SimEvent) {
  if (ev.kind !== 'danger' && ev.kind !== 'success') return;
  const now = performance.now();
  if (now - lastSplash < 3000) return;
  lastSplash = now;
  const style = EVENT_STYLE[ev.kind];
  const el = document.createElement('div');
  el.className = 'splash-card';
  el.style.setProperty('--sc', style.color);
  el.innerHTML = `<div class="splash-kicker">${style.title} · Day ${ev.day}</div><div class="splash-text"></div>`;
  el.querySelector('.splash-text')!.textContent = ev.text;
  $('#splash').replaceChildren(el);
  setTimeout(() => el.remove(), 2500);
}
function flushEvents() {
  const log = $('#log');
  const toasts = $('#toasts');
  for (; renderedEvents < sim.events.length; renderedEvents++) {
    const ev = sim.events[renderedEvents];
    const li = document.createElement('li');
    li.className = ev.kind;
    li.innerHTML = `<span class="d">Day ${ev.day}</span><span></span>`;
    li.lastElementChild!.textContent = ev.text;
    log.prepend(li);

    const style = EVENT_STYLE[ev.kind] ?? EVENT_STYLE.info;
    if (ev.day > 0) splash(ev);
    const toast = document.createElement('li');
    toast.className = 'toast';
    toast.style.setProperty('--tc', style.color);
    toast.innerHTML = `<span class="ball">${icon(style.icon, 16)}</span><div><div class="t-head">${style.title} · Day ${ev.day}</div><div class="t-text"></div></div>`;
    toast.querySelector('.t-text')!.textContent = ev.text;
    toasts.append(toast);
    while (toasts.children.length > 3) toasts.firstElementChild!.remove();
    setTimeout(() => {
      toast.classList.add('out');
      setTimeout(() => toast.remove(), 400);
    }, 6500);
  }
}

function updateMapTip() {
  if (tipOwner) return; // A dock tooltip is showing.
  if (hoverCell < 0 || painting) {
    tip.hidden = true;
    return;
  }
  const x = hoverCell % world.width;
  const y = (hoverCell / world.width) | 0;
  let html = '';
  const hubId = tool === 'airport' ? renderer.hubNear(hoverCell) : -1;
  if (hubId >= 0) {
    const hub = world.hubs[hubId];
    const routes = sim.hubRoutes(hubId);
    const daily = routes.reduce((s, r) => s + r.travelers, 0);
    const closed = sim.policy.closedHubs.has(hubId);
    html = `<div class="tip-title">${hub.name} airport</div>
      <div class="tip-row">${routes.length} routes · ~${formatCount(daily)} travellers/day${closed ? ' · <span style="color:#fca5a5">closed</span>' : ''}</div>
      <div class="tip-row">Click to manage</div>`;
  } else if (world.land[hoverCell]) {
    const near = nearestCity(world, x, y);
    const place = near ? (near.distance < 3 ? near.city.name : `Near ${near.city.name}`) : 'Countryside';
    const n = sim.alive(hoverCell);
    const inf = sim.infected(hoverCell);
    const lock = sim.policy.lockdown[hoverCell] > 0 ? '<div class="lock">In lockdown</div>' : '';
    html = `<div class="tip-title">${place}</div>
      <div class="tip-row">Population ${formatCount(n)}</div>
      <div class="tip-row">Infected <strong style="color:${inf >= 1 ? '#fdba74' : 'inherit'}">${formatCount(inf)}</strong> · Deaths ${formatCount(sim.D[hoverCell])}</div>
      <div class="tip-row">Immune ${formatPercent(n > 0 ? (sim.R[hoverCell] + sim.V[hoverCell]) / n : 0, 0)}</div>${lock}`;
  } else {
    tip.hidden = true;
    return;
  }
  tip.innerHTML = html;
  tip.hidden = false;
  const t = tip.getBoundingClientRect();
  let left = pointer.x + 18;
  let top = pointer.y + 18;
  if (left + t.width > window.innerWidth - 8) left = pointer.x - t.width - 18;
  if (top + t.height > window.innerHeight - 8) top = pointer.y - t.height - 18;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function updateBanner() {
  const banner = $('#banner');
  if (!intro.hidden && !intro.classList.contains('out')) {
    banner.textContent = '';
  } else if (!sim.started) {
    banner.textContent = tool === 'seed' ? 'Click anywhere on land to release patient zero' : 'Pick Infect (top right), then click the map to start an outbreak';
  } else if (sim.ended) {
    const t = sim.totals();
    banner.textContent = `Outbreak over on day ${sim.day}: ${formatCount(sim.cumulativeInfections)} infected, ${formatCount(t.D)} deaths, ${formatMoney(sim.economicCost)} spent`;
  } else if (!running && sim.day === 0) {
    banner.textContent = 'Press play (Space) to let it spread';
  } else {
    banner.textContent = '';
  }
}

// ---------------------------------------------------------------- airport inspector
const inspector = $('#inspector');
let inspClosed: ToggleHandle | null = null;
let inspScreen: ToggleHandle | null = null;
$('#insp-close').innerHTML = icon('close', 16);
$('#insp-close').addEventListener('click', () => closeInspector());

function selectHub(id: number) {
  selectedHub = id;
  const hub = world.hubs[id];
  inspector.hidden = false;
  // Open on the far side of the map so the airport itself stays visible.
  const left = renderer.cellToClient(hub.x, hub.y).x > window.innerWidth / 2;
  inspector.classList.toggle('left', left);
  // On the left it sits under the HUD; either way it stops above the bottom controls.
  const top = (left ? $('#hud') : $('#resources')).getBoundingClientRect().bottom + 14;
  inspector.style.top = `${top}px`;
  inspector.style.maxHeight = `${window.innerHeight - top - (left ? 110 : 80)}px`;
  $('#insp-name').innerHTML = `<span style="color:#fbbf24">${icon('plane', 18)}</span>`;
  $('#insp-name').append(hub.name);
  const controls = $('#insp-controls');
  controls.innerHTML = '';
  createSlider(controls, {
    label: 'Traffic through this airport', min: 0, max: TUNING.maxHubTravel, step: 0.05, value: sim.policy.hubTravel[id],
    format: (v) => (v === 0 ? 'halted' : `${+v.toFixed(2)}× normal`),
    hint: 'Scales every route from here. Other airports\' settings multiply on top.',
    onInput: (v) => {
      sim.setHubTravel(id, v);
      refreshInspector();
      updateTravelHint();
    },
  });
  inspClosed = createToggle(controls, 'Close airport', 'Suspends every route in and out', (on) => {
    if (on !== sim.policy.closedHubs.has(id)) sim.toggleHub(id);
    flushEvents();
    syncDock();
    refreshInspector();
  });
  inspScreen = createToggle(
    controls,
    'Screen arrivals',
    `Turns back ${TUNING.screeningCatch * 100}% of symptomatic travellers. Misses incubating and silent cases · ${formatMoney(c.screeningPerAirport)}/day`,
    (on) => {
      if (on !== sim.policy.screenedHubs.has(id)) sim.toggleScreening(id);
      flushEvents();
      refreshInspector();
    },
  );
  refreshInspector();
  updateMapTip();
}

function closeInspector() {
  selectedHub = -1;
  inspector.hidden = true;
}

/** People infected in and around a city (within a few cells of its centre). */
function infectedNear(x: number, y: number, radius = 4): number {
  let sum = 0;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const cx = x + dx;
      const cy = y + dy;
      if (cx < 0 || cy < 0 || cx >= world.width || cy >= world.height) continue;
      sum += sim.infected(cy * world.width + cx);
    }
  }
  return sum;
}

function refreshInspector() {
  if (selectedHub < 0) return;
  const id = selectedHub;
  const hub = world.hubs[id];
  const routes = sim.hubRoutes(id);
  const traffic = routes.reduce((s, r) => s + r.travelers, 0);
  const arrivals = routes.reduce((s, r) => s + r.infectedArrivals, 0);
  const closed = sim.policy.closedHubs.has(id);
  const screening = sim.policy.screenedHubs.has(id);
  const status = [closed ? 'closed' : 'open', screening ? 'screening' : ''].filter(Boolean).join(' · ');
  $('#insp-sub').textContent = `${formatCount(hub.pop)} people · ${routes.length} routes · ${status}`;
  const rate = (v: number) => (v === 0 ? '0' : v < 1 ? v.toFixed(2) : formatCount(v));
  $('#insp-stats').innerHTML = [
    ['Travellers/day', formatCount(traffic)],
    ['Infected arriving', `${rate(arrivals)}/day`],
    ['Infected in city', formatCount(infectedNear(hub.x, hub.y))],
  ]
    .map(([l, v]) => `<div><div class="label">${l}</div><div class="value">${v}</div></div>`)
    .join('');
  $('#insp-routes').innerHTML = routes
    .map((r) => {
      const name = world.hubs[r.other].name;
      const hot = r.infectedArrivals >= 1 ? ' class="hot"' : '';
      return `<tr${r.suspended ? ' class="suspended"' : ''}><td>${name}</td><td>${formatCount(r.travelers)}</td><td${hot}>${rate(r.infectedArrivals)}</td></tr>`;
    })
    .join('');
  inspClosed?.set(closed);
  inspScreen?.set(screening);
}

// ---------------------------------------------------------------- layout + main loop
/** Fit the map inside the window (letterboxed by ocean), at device-pixel resolution. */
function resizeMap() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const aspect = world.width / world.height;
  let w = vw;
  let h = vw / aspect;
  if (h > vh) {
    h = vh;
    w = vh * aspect;
  }
  const left = (vw - w) / 2;
  const top = (vh - h) / 2;
  const style = canvas.style;
  if (style.width !== `${w}px` || style.height !== `${h}px`) {
    style.width = `${w}px`;
    style.height = `${h}px`;
    style.left = `${left}px`;
    style.top = `${top}px`;
  }
  const dpr = window.devicePixelRatio || 1;
  const pw = Math.round(w * dpr);
  const ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
}

let lastFrame = performance.now();
function frame(now: number) {
  const dtReal = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;

  if (running && sim.started && !sim.ended) {
    stepAccumulator += dtReal * speed * sim.stepsPerDay;
    const budgetEnd = performance.now() + 14;
    let dayDone = false;
    while (stepAccumulator >= 1 && performance.now() < budgetEnd) {
      stepAccumulator -= 1;
      if (sim.tick()) {
        dayDone = true;
        if (sim.ended) break;
      }
    }
    stepAccumulator = Math.min(stepAccumulator, sim.stepsPerDay * 2);
    if (dayDone) {
      flushEvents();
      refreshPanels();
      if (sim.ended) setRunning(false);
    }
  }

  renderer.render({ layer, tool, hoverCell, brushRadius, selectedHub, time: now });
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  resizeMap();
  positionModeIndicator();
  refreshPanels();
});

resizeMap();
setRunning(false);
setTool('seed');
refreshPanels();
updateBanner();
document.fonts?.ready.then(positionModeIndicator);
requestAnimationFrame(frame);

await loadStep(100, 'Ready!');
await new Promise((r) => setTimeout(r, Math.max(250, 1400 - (performance.now() - loadStarted))));
$('#loader').classList.add('out');
setTimeout(() => ($('#loader').hidden = true), 500);
