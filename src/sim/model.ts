import type { World } from './world';
import { nearestCity } from './world';
import { ASYMPTOMATIC_INFECTIOUSNESS, rates, type DiseaseParams } from './disease';
import { mulberry32, type Rng } from './rng';

export interface Policy {
  /** Lockdown strength per cell, 0..1. */
  lockdown: Float32Array;
  masks: boolean;
  testing: boolean;
  fieldHospitals: boolean;
  vaccineResearch: boolean;
  vaccineDeploy: boolean;
  /** Local diffusion coefficient D, in cells^2 per day. */
  localMobility: number;
  /** Multiplier on baseline long-range travel, for every route. */
  travelMultiplier: number;
  /** Per-airport traffic multiplier (0..3). A route carries base × global × hubA × hubB. */
  hubTravel: Float32Array;
  closedHubs: Set<number>;
  /** Airports that screen arriving passengers (catches symptomatic travellers only). */
  screenedHubs: Set<number>;
}

export interface DayStats {
  day: number;
  S: number;
  E: number;
  I: number;
  A: number;
  R: number;
  D: number;
  V: number;
  newInfections: number;
  newDeaths: number;
  cumulativeInfections: number;
  overloadedPopulation: number;
  lockedFraction: number;
  testingCoverage: number;
  dailyCost: number;
}

export interface Totals {
  S: number;
  E: number;
  I: number;
  A: number;
  R: number;
  D: number;
  V: number;
}

export interface RouteInfo {
  other: number;
  /** Effective travellers per day each way after all multipliers (0 if suspended). */
  travelers: number;
  /** Expected infected people arriving here per day on this route. */
  infectedArrivals: number;
  suspended: boolean;
}

export type EventKind = 'info' | 'warning' | 'danger' | 'success';
export interface SimEvent {
  day: number;
  kind: EventKind;
  text: string;
}

// Intervention strengths and costs. Costs are in billions per day.
export const TUNING = {
  lockdownBetaCut: 0.7,
  lockdownMobilityCut: 0.85,
  maskBetaCut: 0.3,
  /** Share of symptomatic transmission removed by isolation at full test coverage. */
  isolationEffect: 0.7,
  /** Share of asymptomatic cases found through contact tracing. */
  tracingAsymptomatic: 0.2,
  /** Daily test capacity per person, and tests needed per new symptomatic case. */
  testsPerCapita: 0.002,
  testsPerCase: 5,
  /** Share of symptomatic travellers stopped by arrival screening. */
  screeningCatch: 0.8,
  vaccineRate: 0.005,
  vaccineEfficacy: 0.9,
  vaccineResearchDays: 180,
  fieldHospitalBedMultiplier: 1.5,
  overloadFatalityMultiplier: 2,
  maxDiffusionStep: 0.2,
  minCompliance: 0.3,
  maxHubTravel: 3,
  cost: {
    fullLockdown: 5,
    masks: 0.05,
    testing: 0.15,
    screeningPerAirport: 0.02,
    allTravelHalted: 2,
    vaccineResearch: 0.1,
    vaccineDeploy: 0.4,
    fieldHospitals: 0.25,
  },
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_START = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

export function monthStartDay(month: number): number {
  return MONTH_START[month] ?? 0;
}

export function formatDayOfYear(doy: number): string {
  let m = 11;
  while (m > 0 && MONTH_START[m] > doy) m--;
  return `${MONTHS[m]} ${doy - MONTH_START[m] + 1}`;
}

export class Simulation {
  readonly world: World;
  readonly S: Float64Array;
  readonly E: Float64Array;
  /** Symptomatic infectious. */
  readonly I: Float64Array;
  /** Asymptomatic infectious. */
  readonly A: Float64Array;
  readonly R: Float64Array;
  readonly D: Float64Array;
  readonly V: Float64Array;
  params: DiseaseParams;
  readonly policy: Policy;

  day = 0;
  /** Day of the year (0 = Jan 1) when the simulation starts. */
  startDayOfYear = 0;
  stepInDay = 0;
  stepsPerDay = 4;
  compliance = 1;
  testingCoverage = 1;
  vaccineProgress = 0;
  economicCost = 0;
  cumulativeInfections = 0;
  started = false;
  ended = false;
  readonly history: DayStats[] = [];
  readonly events: SimEvent[] = [];

  private readonly rng: Rng;
  private readonly N: Float64Array;
  private readonly dS: Float64Array;
  private readonly dE: Float64Array;
  private readonly dI: Float64Array;
  private readonly dA: Float64Array;
  private readonly dR: Float64Array;
  private readonly dV: Float64Array;
  /** Per-row latitude, +1 at the top (north) to −1 at the bottom (south). */
  private readonly latitude: Float32Array;
  private readonly hubReached: boolean[];
  private readonly baselineTravel: number;
  private readonly fired = new Set<string>();
  private dayNewInfections = 0;
  private dayNewSymptomatic = 0;
  private dayNewDeaths = 0;
  private overloadedPopulation = 0;
  private hospitalsOverwhelmed = false;
  private testingOverwhelmed = false;

  constructor(world: World, params: DiseaseParams, seed = 1) {
    this.world = world;
    this.params = params;
    const size = world.width * world.height;
    this.S = Float64Array.from(world.population);
    this.E = new Float64Array(size);
    this.I = new Float64Array(size);
    this.A = new Float64Array(size);
    this.R = new Float64Array(size);
    this.D = new Float64Array(size);
    this.V = new Float64Array(size);
    this.N = new Float64Array(size);
    this.dS = new Float64Array(size);
    this.dE = new Float64Array(size);
    this.dI = new Float64Array(size);
    this.dA = new Float64Array(size);
    this.dR = new Float64Array(size);
    this.dV = new Float64Array(size);
    this.latitude = new Float32Array(world.height);
    for (let y = 0; y < world.height; y++) this.latitude[y] = 1 - (2 * (y + 0.5)) / world.height;
    this.rng = mulberry32(seed);
    this.hubReached = world.hubs.map(() => false);
    this.baselineTravel = world.links.reduce((s, l) => s + l.dailyTravelers, 0);
    this.policy = {
      lockdown: new Float32Array(size),
      masks: false,
      testing: false,
      fieldHospitals: false,
      vaccineResearch: false,
      vaccineDeploy: false,
      localMobility: 0.4,
      travelMultiplier: 1,
      hubTravel: new Float32Array(world.hubs.length).fill(1),
      closedHubs: new Set(),
      screenedHubs: new Set(),
    };
  }

  get vaccineReady(): boolean {
    return this.vaccineProgress >= TUNING.vaccineResearchDays;
  }

  get dayOfYear(): number {
    return (this.startDayOfYear + this.day) % 365;
  }

  /** Seasonal transmission multiplier at a latitude (+1 north .. −1 south) on a fractional day of year. */
  seasonFactor(latitude: number, dayOfYear = this.dayOfYear): number {
    // Northern winter peaks around Jan 15; the southern half is in the opposite season.
    return 1 + this.params.seasonality * latitude * Math.cos((2 * Math.PI * (dayOfYear - 15)) / 365);
  }

  alive(cell: number): number {
    return this.S[cell] + this.E[cell] + this.I[cell] + this.A[cell] + this.R[cell] + this.V[cell];
  }

  infected(cell: number): number {
    return this.E[cell] + this.I[cell] + this.A[cell];
  }

  /** Move up to `count` susceptible people in a cell to infectious. */
  seed(cell: number, count = 20): boolean {
    const w = this.world;
    if (!w.land[cell] || this.S[cell] < 1) return false;
    const c = Math.min(count, this.S[cell]);
    this.S[cell] -= c;
    this.I[cell] += c;
    if (!this.started) {
      const near = nearestCity(w, cell % w.width, (cell / w.width) | 0);
      const where = near ? (near.distance < 4 ? `in ${near.city.name}` : `near ${near.city.name}`) : 'in the wild';
      this.log('danger', `Patient zero: ${Math.round(c)} infected ${where}`);
    }
    this.started = true;
    this.ended = false;
    return true;
  }

  /** Bumped whenever the lockdown map changes, so renderers can cache derived shapes. */
  lockdownVersion = 0;

  paintLockdown(cx: number, cy: number, radius: number, value: number): void {
    const w = this.world;
    const r = Math.ceil(radius);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > radius * radius) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= w.width || y >= w.height) continue;
        const cell = y * w.width + x;
        if (w.land[cell]) this.policy.lockdown[cell] = value;
      }
    }
    this.lockdownVersion++;
  }

  clearLockdowns(): void {
    this.policy.lockdown.fill(0);
    this.lockdownVersion++;
  }

  private hubName(id: number): string {
    return this.world.hubs[id]?.name ?? `Hub ${id}`;
  }

  /** Close or reopen an airport. Returns true if it is now open. */
  toggleHub(id: number): boolean {
    const closed = this.policy.closedHubs;
    if (closed.has(id)) {
      closed.delete(id);
      this.log('info', `${this.hubName(id)} airport reopened`);
      return true;
    }
    closed.add(id);
    this.log('info', `${this.hubName(id)} airport closed`);
    return false;
  }

  /** Turn arrival screening on or off at an airport. Returns true if it is now on. */
  toggleScreening(id: number): boolean {
    const s = this.policy.screenedHubs;
    if (s.has(id)) {
      s.delete(id);
      this.log('info', `${this.hubName(id)} stopped screening arrivals`);
      return false;
    }
    s.add(id);
    this.log('info', `${this.hubName(id)} is screening arrivals`);
    return true;
  }

  setHubTravel(id: number, multiplier: number): void {
    this.policy.hubTravel[id] = Math.max(0, Math.min(TUNING.maxHubTravel, multiplier));
  }

  /** Travellers per day each way on a route right now (0 if suspended). */
  routeTravelers(linkIndex: number): number {
    const pol = this.policy;
    const link = this.world.links[linkIndex];
    if (pol.closedHubs.has(link.a) || pol.closedHubs.has(link.b)) return 0;
    return link.dailyTravelers * pol.travelMultiplier * pol.hubTravel[link.a] * pol.hubTravel[link.b];
  }

  /** Routes touching a hub, with live traffic and expected infected arrivals per day. */
  hubRoutes(hubId: number): RouteInfo[] {
    const w = this.world;
    const sick = this.params.sickMobility;
    const screened = this.policy.screenedHubs.has(hubId) ? TUNING.screeningCatch : 0;
    const out: RouteInfo[] = [];
    w.links.forEach((link, k) => {
      if (link.a !== hubId && link.b !== hubId) return;
      const other = link.a === hubId ? link.b : link.a;
      const travelers = this.routeTravelers(k);
      const cell = w.hubs[other].cell;
      const n = this.alive(cell);
      const share = n > 0 ? (this.E[cell] + this.A[cell] + sick * (1 - screened) * this.I[cell]) / n : 0;
      out.push({ other, travelers, infectedArrivals: travelers * share, suspended: travelers === 0 });
    });
    return out.sort((p, q) => q.travelers - p.travelers);
  }

  /** Advance one sub-step. Returns true when a whole day has completed. */
  tick(): boolean {
    if (this.stepInDay === 0) {
      this.stepsPerDay = Math.max(4, Math.ceil(this.policy.localMobility / TUNING.maxDiffusionStep));
    }
    this.step(1 / this.stepsPerDay);
    this.stepInDay++;
    if (this.stepInDay >= this.stepsPerDay) {
      this.stepInDay = 0;
      this.day++;
      this.endOfDay();
      return true;
    }
    return false;
  }

  runDays(days: number): void {
    const target = this.day + days;
    while (this.day < target) this.tick();
  }

  private step(dt: number): void {
    this.react(dt);
    this.diffuse(dt);
    this.travel(dt);
  }

  /** Local SEIARDV dynamics in every cell (the "reaction" term). */
  private react(dt: number): void {
    const { S, E, I, A, R, D, V } = this;
    const w = this.world;
    const p = this.params;
    const pol = this.policy;
    const { beta, sigma, gamma, omega } = rates(p);
    const maskFactor = pol.masks ? 1 - TUNING.maskBetaCut * this.compliance : 1;
    const lockCut = TUNING.lockdownBetaCut * this.compliance;
    const iso = pol.testing ? TUNING.isolationEffect * this.compliance * this.testingCoverage : 0;
    const isoA = iso * TUNING.tracingAsymptomatic;
    const wI = 1 - iso;
    const wA = ASYMPTOMATIC_INFECTIOUSNESS * (1 - isoA);
    const nu = pol.vaccineDeploy && this.vaccineReady ? TUNING.vaccineRate : 0;
    const bedMult = pol.fieldHospitals ? TUNING.fieldHospitalBedMultiplier : 1;
    const pa = p.asymptomaticShare;

    const pEI = 1 - Math.exp(-sigma * dt);
    const pRemove = 1 - Math.exp(-gamma * dt);
    const pWane = omega > 0 ? 1 - Math.exp(-omega * dt) : 0;
    const pVacc = nu > 0 ? (1 - Math.exp(-nu * dt)) * TUNING.vaccineEfficacy : 0;
    const doy = this.startDayOfYear + this.day + this.stepInDay * dt;
    const seasonCos = p.seasonality > 0 ? Math.cos((2 * Math.PI * (doy - 15)) / 365) : 0;

    const cells = w.landCells;
    const beds = w.beds;
    const width = w.width;
    let overloaded = 0;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      const n = S[i] + E[i] + I[i] + A[i] + R[i] + V[i];
      if (n <= 0) continue;

      const season = 1 + p.seasonality * this.latitude[(i / width) | 0] * seasonCos;
      const b = beta * season * maskFactor * (1 - lockCut * pol.lockdown[i]);
      const pInfect = 1 - Math.exp(-b * ((wI * I[i] + wA * A[i]) / n) * dt);
      const newE = S[i] * pInfect;
      const newV = (S[i] - newE) * pVacc;
      const leaveE = E[i] * pEI;
      const newA = leaveE * pa;
      const newI = leaveE - newA;
      const removedI = I[i] * pRemove;
      const removedA = A[i] * pRemove;

      let ifr = p.ifr;
      const needBeds = I[i] * p.hospitalRate;
      const haveBeds = beds[i] * bedMult;
      if (needBeds > haveBeds && needBeds > 1) {
        const overflow = 1 - haveBeds / needBeds;
        ifr = Math.min(0.95, ifr * (1 + TUNING.overloadFatalityMultiplier * overflow));
        overloaded += n;
      }
      // Deaths come from symptomatic cases; scale so the overall IFR matches the slider.
      const newD = Math.min(removedI, (removedI * ifr) / Math.max(1 - pa, 1e-6));
      const waneR = R[i] * pWane;
      const waneV = V[i] * pWane;

      S[i] += waneR + waneV - newE - newV;
      E[i] += newE - leaveE;
      I[i] += newI - removedI;
      A[i] += newA - removedA;
      R[i] += removedI - newD + removedA - waneR;
      D[i] += newD;
      V[i] += newV - waneV;

      this.dayNewInfections += newE;
      this.dayNewSymptomatic += newI;
      this.dayNewDeaths += newD;
    }
    this.overloadedPopulation = overloaded;
  }

  /**
   * Local movement: div(N * grad(X / N)) on the land graph.
   * Moving compartment *fractions* rather than raw counts keeps the population map in place
   * (cities don't drain into the countryside) while infection still spreads between neighbours.
   */
  private diffuse(dt: number): void {
    const { S, E, I, A, R, V, N, dS, dE, dI, dA, dR, dV } = this;
    const w = this.world;
    const pol = this.policy;
    const Dcoef = pol.localMobility;
    if (Dcoef <= 0) return;
    const sick = this.params.sickMobility;
    const lockCut = TUNING.lockdownMobilityCut * this.compliance;
    const cells = w.landCells;

    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      N[i] = S[i] + E[i] + I[i] + A[i] + R[i] + V[i];
      dS[i] = dE[i] = dI[i] = dA[i] = dR[i] = dV[i] = 0;
    }

    const { edgeA, edgeB, edgeTerrain } = w;
    const lock = pol.lockdown;
    for (let e = 0; e < edgeA.length; e++) {
      const a = edgeA[e];
      const b = edgeB[e];
      const na = N[a];
      const nb = N[b];
      if (na <= 0 || nb <= 0) continue;
      const mob = (1 - lockCut * lock[a]) * (1 - lockCut * lock[b]);
      const wgt = Dcoef * dt * edgeTerrain[e] * mob * Math.min(na, nb);
      const ia = 1 / na;
      const ib = 1 / nb;
      let f = wgt * (S[b] * ib - S[a] * ia);
      dS[a] += f;
      dS[b] -= f;
      f = wgt * (E[b] * ib - E[a] * ia);
      dE[a] += f;
      dE[b] -= f;
      f = wgt * sick * (I[b] * ib - I[a] * ia);
      dI[a] += f;
      dI[b] -= f;
      f = wgt * (A[b] * ib - A[a] * ia);
      dA[a] += f;
      dA[b] -= f;
      f = wgt * (R[b] * ib - R[a] * ia);
      dR[a] += f;
      dR[b] -= f;
      f = wgt * (V[b] * ib - V[a] * ia);
      dV[a] += f;
      dV[b] -= f;
    }

    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      S[i] += dS[i];
      E[i] += dE[i];
      I[i] += dI[i];
      A[i] += dA[i];
      R[i] += dR[i];
      V[i] += dV[i];
    }
  }

  /**
   * Long-range travel between hubs: a non-local exchange term on top of diffusion.
   * Healthy, exposed and asymptomatic travellers swap freely. Symptomatic travellers are
   * tracked per direction, because screening at the arrival airport turns some of them back.
   */
  private travel(dt: number): void {
    const pol = this.policy;
    if (pol.travelMultiplier <= 0) return;
    const { S, E, I, A, R, V } = this;
    const w = this.world;
    const sick = this.params.sickMobility;
    const lockCut = TUNING.lockdownMobilityCut * this.compliance;
    const catchRate = TUNING.screeningCatch;
    for (let k = 0; k < w.links.length; k++) {
      const daily = this.routeTravelers(k);
      if (daily <= 0) continue;
      const link = w.links[k];
      const a = w.hubs[link.a].cell;
      const b = w.hubs[link.b].cell;
      const na = this.alive(a);
      const nb = this.alive(b);
      if (na <= 0 || nb <= 0) continue;
      const lockFactor = (1 - lockCut * pol.lockdown[a]) * (1 - lockCut * pol.lockdown[b]);
      const t = Math.min(daily * lockFactor * dt, 0.05 * na, 0.05 * nb);
      const ia = 1 / na;
      const ib = 1 / nb;
      for (const X of [S, E, A, R, V]) {
        const f = t * (X[b] * ib - X[a] * ia);
        X[a] += f;
        X[b] -= f;
      }
      const screenAtB = pol.screenedHubs.has(link.b) ? 1 - catchRate : 1;
      const screenAtA = pol.screenedHubs.has(link.a) ? 1 - catchRate : 1;
      const aToB = t * sick * I[a] * ia * screenAtB;
      const bToA = t * sick * I[b] * ib * screenAtA;
      I[a] += bToA - aToB;
      I[b] += aToB - bToA;
    }
  }

  /**
   * Fixes the "fractional infection" problem: a deterministic PDE leaks tiny amounts of
   * infection everywhere at once. Once a day, any cell holding less than one exposed or
   * infectious person either rounds up to one person or down to zero, with the probability
   * set by the fraction. On average nothing changes, but infection now has to actually
   * arrive somewhere before it can take hold.
   */
  private roundSmallInfections(): void {
    const { S, E, I, A } = this;
    const cells = this.world.landCells;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      for (const X of [E, I, A]) {
        const x = X[i];
        if (x <= 0 || x >= 1) continue;
        if (this.rng() < x) {
          const need = 1 - x;
          if (S[i] >= need) {
            S[i] -= need;
            X[i] = 1;
          }
        } else {
          S[i] += x;
          X[i] = 0;
        }
      }
    }
  }

  private endOfDay(): void {
    this.roundSmallInfections();
    const w = this.world;
    const pol = this.policy;
    const t = this.totals();

    let lockedPop = 0;
    for (let k = 0; k < w.landCells.length; k++) {
      const i = w.landCells[k];
      if (pol.lockdown[i] > 0) lockedPop += pol.lockdown[i] * this.alive(i);
    }
    const alive = t.S + t.E + t.I + t.A + t.R + t.V;
    const lockedFraction = alive > 0 ? lockedPop / alive : 0;

    // Public fatigue: compliance erodes under restrictions and recovers without them.
    if (lockedFraction > 0.001 || pol.masks) {
      this.compliance -= 0.012 * lockedFraction + (pol.masks ? 0.002 : 0);
    } else {
      this.compliance += 0.01;
    }
    this.compliance = Math.min(1, Math.max(TUNING.minCompliance, this.compliance));

    // Testing coverage for tomorrow: capacity vs. demand from today's new symptomatic cases.
    const capacity = TUNING.testsPerCapita * w.totalPopulation;
    const demand = this.dayNewSymptomatic * TUNING.testsPerCase;
    this.testingCoverage = demand > 0 ? Math.min(1, capacity / demand) : 1;

    if (pol.vaccineResearch && !this.vaccineReady) {
      this.vaccineProgress++;
      if (this.vaccineReady) this.log('success', 'Vaccine approved. Switch on deployment to start immunising people.');
    }

    // Economic cost of today's policies.
    let effectiveTravel = 0;
    for (let k = 0; k < w.links.length; k++) {
      effectiveTravel += Math.min(w.links[k].dailyTravelers, this.routeTravelers(k));
    }
    const travelLoss = this.baselineTravel > 0 ? 1 - effectiveTravel / this.baselineTravel : 0;
    const c = TUNING.cost;
    const dailyCost =
      c.fullLockdown * lockedFraction +
      (pol.masks ? c.masks : 0) +
      (pol.testing ? c.testing : 0) +
      c.screeningPerAirport * pol.screenedHubs.size +
      c.allTravelHalted * travelLoss +
      (pol.vaccineResearch && !this.vaccineReady ? c.vaccineResearch : 0) +
      (pol.vaccineDeploy && this.vaccineReady ? c.vaccineDeploy : 0) +
      (pol.fieldHospitals ? c.fieldHospitals : 0);
    this.economicCost += dailyCost;
    this.cumulativeInfections += this.dayNewInfections;

    this.history.push({
      day: this.day,
      ...t,
      newInfections: this.dayNewInfections,
      newDeaths: this.dayNewDeaths,
      cumulativeInfections: this.cumulativeInfections,
      overloadedPopulation: this.overloadedPopulation,
      lockedFraction,
      testingCoverage: this.testingCoverage,
      dailyCost,
    });
    this.dayNewInfections = 0;
    this.dayNewSymptomatic = 0;
    this.dayNewDeaths = 0;

    this.checkEvents(t, alive);
  }

  private checkEvents(t: Totals, alive: number): void {
    const w = this.world;
    if (!this.started) return;

    w.hubs.forEach((hub, h) => {
      if (!this.hubReached[h] && this.infected(hub.cell) >= 5) {
        this.hubReached[h] = true;
        this.log('warning', `Outbreak reaches ${hub.name}`);
      }
    });

    const overloaded = this.overloadedPopulation;
    if (!this.hospitalsOverwhelmed && overloaded > 0.005 * alive) {
      this.hospitalsOverwhelmed = true;
      this.log('danger', `Hospitals overwhelmed: ${fmt(overloaded)} people live where beds have run out`);
    } else if (this.hospitalsOverwhelmed && overloaded === 0) {
      this.hospitalsOverwhelmed = false;
      this.log('success', 'Hospital pressure has eased');
    }

    if (this.policy.testing) {
      if (!this.testingOverwhelmed && this.testingCoverage < 0.5) {
        this.testingOverwhelmed = true;
        this.log('warning', 'Testing overwhelmed: fewer than half of new cases can be found and isolated');
      } else if (this.testingOverwhelmed && this.testingCoverage >= 0.95) {
        this.testingOverwhelmed = false;
        this.log('success', 'Testing has caught up with new cases');
      }
    }

    for (const n of [1e3, 1e5, 1e6, 1e7]) {
      this.once(`inf${n}`, this.cumulativeInfections >= n, 'warning', `${fmt(n)} people infected so far`);
    }
    for (const n of [100, 1e4, 1e5, 1e6]) {
      this.once(`dead${n}`, t.D >= n, 'danger', `${fmt(n)} deaths`);
    }
    this.once('fatigue', this.compliance < 0.5, 'warning', 'Public fatigue: compliance with restrictions is below 50%');

    if (t.E + t.I + t.A < 1) {
      this.ended = true;
      this.log('success', `Outbreak over after ${this.day} days`);
    }
  }

  private once(key: string, cond: boolean, kind: EventKind, text: string): void {
    if (cond && !this.fired.has(key)) {
      this.fired.add(key);
      this.log(kind, text);
    }
  }

  private log(kind: EventKind, text: string): void {
    this.events.push({ day: this.day, kind, text });
  }

  totals(): Totals {
    let S = 0, E = 0, I = 0, A = 0, R = 0, D = 0, V = 0;
    const cells = this.world.landCells;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      S += this.S[i];
      E += this.E[i];
      I += this.I[i];
      A += this.A[i];
      R += this.R[i];
      D += this.D[i];
      V += this.V[i];
    }
    return { S, E, I, A, R, D, V };
  }
}

function fmt(n: number): string {
  if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${+(n / 1e3).toFixed(1)}K`;
  return `${Math.round(n)}`;
}
