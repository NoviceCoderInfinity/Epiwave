import { describe, expect, it } from 'vitest';
import { generateWorld } from '../src/sim/world';
import { Simulation } from '../src/sim/model';
import { PRESETS, type DiseaseParams } from '../src/sim/disease';

const world = generateWorld(7, 160, 100);
const covid = (): DiseaseParams => ({ ...PRESETS.find((p) => p.id === 'covid')!.params });
const biggestHubCell = () => world.hubs[0].cell;

function sum(sim: Simulation): number {
  const t = sim.totals();
  return t.S + t.E + t.I + t.A + t.R + t.D + t.V;
}

describe('world generation', () => {
  it('is deterministic for a seed', () => {
    const again = generateWorld(7, 160, 100);
    expect(again.totalPopulation).toBe(world.totalPopulation);
    expect(again.cities.map((c) => c.name)).toEqual(world.cities.map((c) => c.name));
  });

  it('has land, cities, hubs and routes', () => {
    expect(world.landCells.length).toBeGreaterThan(1000);
    expect(world.hubs.length).toBeGreaterThan(3);
    expect(world.links.length).toBeGreaterThan(3);
    for (const h of world.hubs) expect(world.land[h.cell]).toBe(1);
  });
});

describe('simulation', () => {
  it('conserves the total population', () => {
    const sim = new Simulation(world, covid(), 1);
    const before = sum(sim);
    sim.seed(biggestHubCell(), 50);
    sim.runDays(120);
    expect(Math.abs(sum(sim) - before) / before).toBeLessThan(1e-9);
  });

  it('never produces negative compartments', () => {
    const sim = new Simulation(world, { ...covid(), R0: 8 }, 2);
    sim.policy.localMobility = 2;
    sim.policy.travelMultiplier = 5;
    sim.seed(biggestHubCell(), 50);
    sim.runDays(60);
    for (const X of [sim.S, sim.E, sim.I, sim.A, sim.R, sim.D, sim.V]) {
      let min = Infinity;
      for (let k = 0; k < world.landCells.length; k++) min = Math.min(min, X[world.landCells[k]]);
      expect(min).toBeGreaterThanOrEqual(-1e-9);
    }
  });

  it('dies out when R0 < 1', () => {
    const sim = new Simulation(world, { ...covid(), R0: 0.6 }, 3);
    sim.seed(biggestHubCell(), 100);
    sim.runDays(200);
    const t = sim.totals();
    expect(t.E + t.I + t.A).toBeLessThan(1);
    expect(sim.ended).toBe(true);
  });

  it('spreads further with a higher R0', () => {
    const run = (R0: number) => {
      const sim = new Simulation(world, { ...covid(), R0 }, 4);
      sim.seed(biggestHubCell(), 50);
      sim.runDays(90);
      return sim.cumulativeInfections;
    };
    expect(run(4)).toBeGreaterThan(run(1.5) * 2);
  });

  it('reaches other hubs through the travel network', () => {
    const sim = new Simulation(world, covid(), 5);
    sim.policy.localMobility = 0;
    sim.seed(biggestHubCell(), 50);
    sim.runDays(150);
    const reached = world.hubs.filter((h) => sim.infected(h.cell) + sim.R[h.cell] >= 1).length;
    expect(reached).toBeGreaterThan(1);
  });

  it('a lockdown around patient zero reduces infections', () => {
    const run = (lockdown: boolean) => {
      const sim = new Simulation(world, covid(), 6);
      const hub = world.hubs[0];
      sim.seed(hub.cell, 50);
      if (lockdown) {
        sim.paintLockdown(hub.x, hub.y, 20, 1);
        for (const h of world.hubs) sim.policy.closedHubs.add(h.id);
      }
      sim.runDays(60);
      return sim.cumulativeInfections;
    };
    expect(run(true)).toBeLessThan(run(false) * 0.5);
  });

  it('vaccination moves people into V once research completes', () => {
    const sim = new Simulation(world, covid(), 8);
    sim.policy.vaccineResearch = true;
    sim.policy.vaccineDeploy = true;
    sim.runDays(200);
    expect(sim.vaccineReady).toBe(true);
    expect(sim.totals().V).toBeGreaterThan(0.05 * world.totalPopulation);
  });

  it('conserves population with screening and per-airport travel changes', () => {
    const sim = new Simulation(world, { ...covid(), asymptomaticShare: 0.5 }, 9);
    const before = sum(sim);
    for (const h of world.hubs) sim.policy.screenedHubs.add(h.id);
    sim.setHubTravel(0, 3);
    sim.setHubTravel(1, 0.2);
    sim.policy.travelMultiplier = 4;
    sim.seed(biggestHubCell(), 200);
    sim.runDays(80);
    expect(Math.abs(sum(sim) - before) / before).toBeLessThan(1e-9);
  });

  it('an airport turned down to 0× is cut off like a closed one', () => {
    const sim = new Simulation(world, covid(), 10);
    sim.policy.localMobility = 0;
    sim.setHubTravel(0, 0);
    sim.seed(biggestHubCell(), 200);
    sim.runDays(60);
    const elsewhere = world.hubs.slice(1).reduce((s, h) => s + sim.infected(h.cell) + sim.R[h.cell], 0);
    expect(elsewhere).toBe(0);
    expect(sim.hubRoutes(0).every((r) => r.suspended)).toBe(true);
  });

  it('screening stops symptomatic travellers but not silent carriers', () => {
    const seededElsewhere = (screen: boolean, asymptomaticShare: number) => {
      // R0 < 1 keeps local growth small, so what arrives at other hubs is mostly imported.
      const sim = new Simulation(world, { ...covid(), R0: 0.9, asymptomaticShare, sickMobility: 1, incubationDays: 1 }, 11);
      sim.policy.localMobility = 0;
      if (screen) for (const h of world.hubs) sim.policy.screenedHubs.add(h.id);
      sim.seed(biggestHubCell(), 2000);
      sim.runDays(15);
      // Count only current infections: recovered people from the seed city fly too.
      return world.hubs.slice(1).reduce((s, h) => s + sim.infected(h.cell), 0);
    };
    // Mostly symptomatic disease: screening makes a big difference.
    expect(seededElsewhere(true, 0)).toBeLessThan(seededElsewhere(false, 0) * 0.6);
    // Mostly silent disease: screening barely helps.
    expect(seededElsewhere(true, 0.9)).toBeGreaterThan(seededElsewhere(false, 0.9) * 0.6);
  });

  it('testing and isolation slow the outbreak', () => {
    const run = (testing: boolean) => {
      const sim = new Simulation(world, covid(), 12);
      sim.policy.testing = testing;
      sim.seed(biggestHubCell(), 50);
      sim.runDays(90);
      return sim.cumulativeInfections;
    };
    expect(run(true)).toBeLessThan(run(false) * 0.7);
  });

  it('seasons raise transmission in the northern winter and the southern summer is the opposite', () => {
    const sim = new Simulation(world, { ...covid(), seasonality: 0.4 }, 13);
    expect(sim.seasonFactor(1, 15)).toBeCloseTo(1.4);
    expect(sim.seasonFactor(-1, 15)).toBeCloseTo(0.6);
    expect(sim.seasonFactor(1, 197)).toBeLessThan(0.62);
  });
});
