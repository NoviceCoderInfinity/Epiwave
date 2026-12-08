import './style.css';
import { generateWorld, nearestCity, type World } from './sim/world';
import { PRESETS, type DiseaseParams } from './sim/disease';
import { Simulation, TUNING, formatDayOfYear, monthStartDay } from './sim/model';
import { MapRenderer, LAYER_INFO, layerColor, type Layer, type Tool } from './render/mapRenderer';
import { drawDailyChart, drawStackChart, SERIES } from './render/charts';
import { createSlider, createToggle, type SliderHandle, type ToggleHandle } from './ui/controls';
import { formatCount, formatMoney, formatPercent } from './ui/format';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

// ---------------------------------------------------------------- state
let worldSeed = Math.floor(Math.random() * 1e9);
let world: World = generateWorld(worldSeed);
const params: DiseaseParams = { ...PRESETS[1].params };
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

const canvas = $<HTMLCanvasElement>('#map');
const renderer = new MapRenderer(canvas, sim);

// ---------------------------------------------------------------- time controls
const playBtn = $<HTMLButtonElement>('#play');
function setRunning(on: boolean) {
  running = on;
  playBtn.textContent = on ? '❚❚ Pause' : '▶ Play';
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
  closeInspector();
  syncInterventionControls();
  setRunning(false);
  refreshPanels();
}
$('#reset').addEventListener('click', restart);
$('#new-map').addEventListener('click', () => {
  worldSeed = Math.floor(Math.random() * 1e9);
  world = generateWorld(worldSeed);
  restart();
});

// ---------------------------------------------------------------- tools
const toolKeys: Record<string, Tool> = { '1': 'seed', '2': 'lockdown', '3': 'lift', '4': 'airport' };
function setTool(t: Tool) {
  tool = t;
  $('#tools').querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  $('#brush-wrap').classList.toggle('hidden', t !== 'lockdown' && t !== 'lift');
  updateBanner();
}
$('#tools').addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button');
  if (btn?.dataset.tool) setTool(btn.dataset.tool as Tool);
});
$<HTMLInputElement>('#brush').addEventListener('input', (e) => {
  brushRadius = Number((e.target as HTMLInputElement).value);
});
setTool('seed');

function applyTool(cell: number, x: number, y: number, isDown: boolean) {
  if (cell < 0) return;
  if (tool === 'seed' && isDown) {
    if (sim.seed(cell, 20)) {
      flushEvents();
      refreshPanels();
    }
  } else if (tool === 'lockdown' || tool === 'lift') {
    sim.paintLockdown(x, y, brushRadius, tool === 'lockdown' ? 1 : 0);
  } else if (tool === 'airport' && isDown) {
    const hub = renderer.hubNear(cell);
    if (hub >= 0) selectHub(hub);
    else closeInspector();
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
  if (painting && (tool === 'lockdown' || tool === 'lift')) applyTool(cell, x, y, false);
  updateHoverInfo();
});
const stopPainting = () => {
  painting = false;
};
canvas.addEventListener('pointerup', stopPainting);
canvas.addEventListener('pointercancel', stopPainting);
canvas.addEventListener('pointerleave', () => {
  hoverCell = -1;
  updateHoverInfo();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeInspector();
    return;
  }
  if ((e.target as HTMLElement).matches('input, select, textarea')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    setRunning(!running);
  } else if (toolKeys[e.key]) {
    setTool(toolKeys[e.key]);
  }
});

// ---------------------------------------------------------------- layers
const layersEl = $('#layers');
for (const key of Object.keys(LAYER_INFO) as Layer[]) {
  const b = document.createElement('button');
  b.textContent = LAYER_INFO[key].label;
  b.dataset.layer = key;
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

$('#series-legend').innerHTML = [...SERIES]
  .reverse()
  .map((s) => `<span style="--c:${s.color}">${s.label}</span>`)
  .join('');

// ---------------------------------------------------------------- disease controls
const presetSelect = $<HTMLSelectElement>('#preset');
presetSelect.innerHTML =
  PRESETS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('') + '<option value="custom">Custom</option>';
presetSelect.value = PRESETS[1].id;

const diseaseBox = $('#disease-sliders');
const days = (v: number) => `${+v.toFixed(1)} days`;
const pct = (v: number) => formatPercent(v, v < 0.01 ? 2 : 1);
const markCustom = () => {
  presetSelect.value = 'custom';
  $('#preset-desc').textContent = 'Your own pathogen. Change any slider at any time, even mid-outbreak.';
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
  Object.assign(params, preset.params);
  for (const key of Object.keys(diseaseSliders) as (keyof DiseaseParams)[]) diseaseSliders[key].set(params[key]);
  $('#preset-desc').textContent = preset.description;
}
presetSelect.addEventListener('change', () => applyPreset(presetSelect.value));
applyPreset(PRESETS[1].id);

// ---------------------------------------------------------------- world controls
const startSelect = $<HTMLSelectElement>('#start-month');
startSelect.innerHTML = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  .map((m, i) => `<option value="${i}">${m}</option>`)
  .join('');
startSelect.addEventListener('change', () => {
  startMonth = Number(startSelect.value);
  if (sim.day === 0) sim.startDayOfYear = monthStartDay(startMonth);
  refreshPanels();
});

// ---------------------------------------------------------------- movement controls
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
    `About ${formatCount(totalTravelers())} travellers a day on ${world.links.length} routes between ${world.hubs.length} airports. Click an airport to tune it.`,
  );
}
updateTravelHint();

// ---------------------------------------------------------------- interventions
const ivBox = $('#interventions');
const c = TUNING.cost;
const masksToggle = createToggle(ivBox, 'Masks and distancing', `Transmission −30% × compliance · ${formatMoney(c.masks)}/day`, (on) => {
  sim.policy.masks = on;
});
const testingToggle = createToggle(ivBox, 'Testing and isolation', '', (on) => {
  sim.policy.testing = on;
  refreshTestingHint();
});
function refreshTestingHint() {
  const base = `Isolates found cases: up to −${TUNING.isolationEffect * 100}% symptomatic spread · ${formatMoney(c.testing)}/day`;
  const cov = sim.policy.testing && sim.started ? ` · coverage ${formatPercent(sim.testingCoverage, 0)}` : '';
  testingToggle.setHint(base + cov);
}
const hospitalsToggle = createToggle(ivBox, 'Field hospitals', `+50% hospital beds everywhere · ${formatMoney(c.fieldHospitals)}/day`, (on) => {
  sim.policy.fieldHospitals = on;
});
const researchToggle = createToggle(ivBox, 'Fund vaccine research', `${TUNING.vaccineResearchDays} days to approval · ${formatMoney(c.vaccineResearch)}/day`, (on) => {
  sim.policy.vaccineResearch = on;
  refreshVaccine();
});
const deployToggle = createToggle(ivBox, 'Deploy vaccine', `Vaccinates ${TUNING.vaccineRate * 100}% of susceptible people a day · ${formatMoney(c.vaccineDeploy)}/day`, (on) => {
  sim.policy.vaccineDeploy = on;
});

const closeAirportsBtn = $<HTMLButtonElement>('#close-airports');
closeAirportsBtn.addEventListener('click', () => {
  const allClosed = sim.policy.closedHubs.size === world.hubs.length;
  for (const h of world.hubs) {
    const isClosed = sim.policy.closedHubs.has(h.id);
    if (allClosed === isClosed) sim.toggleHub(h.id);
  }
  flushEvents();
  syncInterventionControls();
  refreshInspector();
});
$('#clear-lockdowns').addEventListener('click', () => sim.clearLockdowns());

function syncInterventionControls() {
  masksToggle.set(sim.policy.masks);
  testingToggle.set(sim.policy.testing);
  refreshTestingHint();
  hospitalsToggle.set(sim.policy.fieldHospitals);
  researchToggle.set(sim.policy.vaccineResearch);
  deployToggle.set(sim.policy.vaccineDeploy);
  closeAirportsBtn.textContent = sim.policy.closedHubs.size === world.hubs.length ? 'Reopen all airports' : 'Close all airports';
  refreshVaccine();
  updateTravelHint();
}

function refreshVaccine() {
  const p = Math.min(1, sim.vaccineProgress / TUNING.vaccineResearchDays);
  $('#vaccine-bar').style.width = `${p * 100}%`;
  $('#vaccine-status').textContent = sim.vaccineReady
    ? 'approved'
    : sim.vaccineProgress === 0 && !sim.policy.vaccineResearch
      ? 'not started'
      : `${sim.vaccineProgress} / ${TUNING.vaccineResearchDays} days${sim.policy.vaccineResearch ? '' : ' (paused)'}`;
  deployToggle.setDisabled(!sim.vaccineReady);
}
syncInterventionControls();

// ---------------------------------------------------------------- readouts
function refreshPanels() {
  const t = sim.totals();
  const last = sim.history[sim.history.length - 1];
  const total = world.totalPopulation;
  $('#day').textContent = String(sim.day);
  $('#date').textContent = formatDayOfYear(sim.dayOfYear);
  startSelect.disabled = sim.day > 0;
  startSelect.title = sim.day > 0 ? 'Restart to change the start month' : '';
  const infectedNow = t.E + t.I + t.A;

  const tiles: [string, string, string, string?][] = [
    ['Infected now', formatCount(infectedNow), `${formatPercent(infectedNow / total)} · ${formatCount(t.A)} silent`, '#fb923c'],
    ['Ever infected', formatCount(sim.cumulativeInfections), last ? `+${formatCount(last.newInfections)} today` : 'none yet'],
    ['Deaths', formatCount(t.D), last ? `+${formatCount(last.newDeaths)} today` : 'none yet', '#c4b5fd'],
    ['Immune', formatPercent((t.R + t.V) / total), `${formatCount(t.V)} vaccinated`, '#7dd3fc'],
    ['Economic cost', formatMoney(sim.economicCost), last ? `${formatMoney(last.dailyCost)} today` : 'no restrictions'],
    ['Compliance', formatPercent(sim.compliance, 0), last && last.lockedFraction > 0 ? `${formatPercent(last.lockedFraction, 0)} in lockdown` : 'no lockdowns',
      sim.compliance < 0.5 ? '#fbbf24' : undefined],
  ];
  $('#stats').innerHTML = tiles
    .map(([label, value, sub, color]) =>
      `<div class="stat"><div class="label">${label}</div><div class="value"${color ? ` style="color:${color}"` : ''}>${value}</div><div class="sub">${sub}</div></div>`)
    .join('');

  drawStackChart($<HTMLCanvasElement>('#chart-stack'), sim.history);
  drawDailyChart($<HTMLCanvasElement>('#chart-daily'), sim.history);
  refreshVaccine();
  refreshTestingHint();
  refreshInspector();
  updateHoverInfo();
}

function flushEvents() {
  const log = $('#log');
  for (; renderedEvents < sim.events.length; renderedEvents++) {
    const ev = sim.events[renderedEvents];
    const li = document.createElement('li');
    li.className = ev.kind;
    li.innerHTML = `<span class="d">Day ${ev.day}</span><span></span>`;
    li.lastElementChild!.textContent = ev.text;
    log.prepend(li);
  }
}

function updateHoverInfo() {
  const el = $('#hover-info');
  if (hoverCell < 0) {
    el.innerHTML = '&nbsp;';
    return;
  }
  const x = hoverCell % world.width;
  const y = (hoverCell / world.width) | 0;
  if (tool === 'airport') {
    const hubId = renderer.hubNear(hoverCell);
    if (hubId >= 0) {
      const hub = world.hubs[hubId];
      const routes = sim.hubRoutes(hubId);
      const daily = routes.reduce((s, r) => s + r.travelers, 0);
      const closed = sim.policy.closedHubs.has(hubId);
      el.innerHTML = `<strong>${hub.name} airport</strong> · ${routes.length} routes · ~${formatCount(daily)} travellers/day${closed ? ' · closed' : ''} · click to manage`;
      return;
    }
  }
  if (!world.land[hoverCell]) {
    el.textContent = 'Ocean';
    return;
  }
  const near = nearestCity(world, x, y);
  const place = near ? (near.distance < 3 ? near.city.name : `near ${near.city.name}`) : '';
  const n = sim.alive(hoverCell);
  const inf = sim.infected(hoverCell);
  const lock = sim.policy.lockdown[hoverCell] > 0 ? ' · <strong style="color:#93c5fd">lockdown</strong>' : '';
  el.innerHTML = `<strong>${place}</strong> · population ${formatCount(n)} · infected <strong>${formatCount(inf)}</strong> · deaths ${formatCount(sim.D[hoverCell])} · immune ${formatPercent(n > 0 ? (sim.R[hoverCell] + sim.V[hoverCell]) / n : 0, 0)}${lock}`;
}

function updateBanner() {
  const banner = $('#banner');
  if (!sim.started) {
    banner.textContent = tool === 'seed' ? 'Click anywhere on land to place patient zero' : 'Choose ✚ Seed infection, then click the map to start an outbreak';
  } else if (sim.ended) {
    const t = sim.totals();
    banner.textContent = `Outbreak over on day ${sim.day}: ${formatCount(sim.cumulativeInfections)} infected, ${formatCount(t.D)} deaths, ${formatMoney(sim.economicCost)} spent`;
  } else if (!running && sim.day === 0) {
    banner.textContent = 'Press Play (or Space) to let it spread. Add more outbreaks or paint lockdowns at any time.';
  } else {
    banner.textContent = '';
  }
}

// ---------------------------------------------------------------- airport inspector
const inspector = $('#inspector');
let inspClosed: ToggleHandle | null = null;
let inspScreen: ToggleHandle | null = null;
$('#insp-close').addEventListener('click', () => closeInspector());

function selectHub(id: number) {
  selectedHub = id;
  const hub = world.hubs[id];
  inspector.hidden = false;
  // Open on the far side of the map so the airport itself stays visible.
  inspector.classList.toggle('left', hub.x > world.width / 2);
  $('#insp-name').textContent = `✈ ${hub.name}`;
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
    syncInterventionControls();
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
  updateHoverInfo();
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

// ---------------------------------------------------------------- main loop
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

  resizeMap();
  renderer.render({ layer, tool, hoverCell, brushRadius, selectedHub, time: now });
  requestAnimationFrame(frame);
}

function resizeMap() {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const w = Math.round(rect.width * dpr);
  const h = Math.round((w * world.height) / world.width);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

window.addEventListener('resize', () => refreshPanels());
refreshPanels();
updateBanner();
requestAnimationFrame(frame);
