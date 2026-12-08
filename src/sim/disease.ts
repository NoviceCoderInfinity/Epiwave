export interface DiseaseParams {
  /** Basic reproduction number. */
  R0: number;
  /** Mean days from infection to becoming infectious (1/sigma). */
  incubationDays: number;
  /** Mean days spent infectious (1/gamma). */
  infectiousDays: number;
  /** Infection fatality rate when hospitals have room (0..1). */
  ifr: number;
  /** Share of infectious people who need a hospital bed (0..1). */
  hospitalRate: number;
  /** Mean days of immunity after recovery or vaccination; 0 = lifelong. */
  immunityDays: number;
  /** How much symptomatic people still move and travel compared with healthy people (0..1). */
  sickMobility: number;
  /** Share of infections that never show symptoms (0..1). They move freely and dodge screening. */
  asymptomaticShare: number;
  /** Seasonal swing in transmission (0..0.5): winter raises it, summer lowers it. */
  seasonality: number;
}

export interface Preset {
  id: string;
  name: string;
  description: string;
  params: DiseaseParams;
}

/** Illustrative, rounded parameters. These are game presets, not clinical estimates. */
export const PRESETS: Preset[] = [
  {
    id: 'flu',
    name: 'Flu-like',
    description: 'Short incubation, mild, spreads steadily. Immunity fades within a year.',
    params: { R0: 1.4, incubationDays: 2, infectiousDays: 4, ifr: 0.001, hospitalRate: 0.01, immunityDays: 365, sickMobility: 0.5, asymptomaticShare: 0.3, seasonality: 0.35 },
  },
  {
    id: 'covid',
    name: 'COVID-like',
    description: 'Moderately contagious, spreads before symptoms, strains hospitals.',
    params: { R0: 2.8, incubationDays: 5, infectiousDays: 7, ifr: 0.008, hospitalRate: 0.05, immunityDays: 240, sickMobility: 0.6, asymptomaticShare: 0.35, seasonality: 0.15 },
  },
  {
    id: 'measles',
    name: 'Measles-like',
    description: 'Extremely contagious, but recovery gives lifelong immunity.',
    params: { R0: 14, incubationDays: 10, infectiousDays: 8, ifr: 0.002, hospitalRate: 0.1, immunityDays: 0, sickMobility: 0.3, asymptomaticShare: 0.05, seasonality: 0.2 },
  },
  {
    id: 'ebola',
    name: 'Ebola-like',
    description: 'Deadly but slow. The sick rarely travel, so travel bans work well.',
    params: { R0: 1.9, incubationDays: 9, infectiousDays: 10, ifr: 0.5, hospitalRate: 0.8, immunityDays: 0, sickMobility: 0.15, asymptomaticShare: 0.02, seasonality: 0 },
  },
  {
    id: 'novel',
    name: 'Pathogen X',
    description: 'A fast, fairly deadly new pathogen. A stress test for your interventions.',
    params: { R0: 4, incubationDays: 4, infectiousDays: 6, ifr: 0.03, hospitalRate: 0.1, immunityDays: 0, sickMobility: 0.7, asymptomaticShare: 0.25, seasonality: 0 },
  },
];

/** Asymptomatic people are this infectious relative to symptomatic ones. */
export const ASYMPTOMATIC_INFECTIOUSNESS = 0.5;

export interface Rates {
  /** Transmission rate, scaled so the R0 slider stays the true basic reproduction number. */
  beta: number;
  sigma: number;
  gamma: number;
  omega: number;
}

export function rates(p: DiseaseParams): Rates {
  const gamma = 1 / p.infectiousDays;
  return {
    beta: (p.R0 * gamma) / (1 - p.asymptomaticShare + ASYMPTOMATIC_INFECTIOUSNESS * p.asymptomaticShare),
    sigma: 1 / p.incubationDays,
    gamma,
    omega: p.immunityDays > 0 ? 1 / p.immunityDays : 0,
  };
}
