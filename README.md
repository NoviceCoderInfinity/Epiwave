# Epiwave

An interactive epidemic sandbox. Pick a disease, click the map to place patient zero, and
watch it spread through a generated world. Then try to stop it with lockdowns, airport
controls, testing, masks, field hospitals and vaccines, without wrecking the economy or
wearing out the public.

Under the hood, each cell of the map runs an SEIARDV model, including silent carriers who
never show symptoms. A reaction–diffusion PDE spreads infection between neighbouring areas,
and a gravity-model air-travel network carries it between cities. See [docs/DESIGN.md](docs/DESIGN.md) for the equations and design decisions.

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
```

```bash
npm test         # model tests (conservation, positivity, extinction, interventions)
npm run build    # type-check and production build into dist/
```

## How to play

| Control | What it does |
|---|---|
| **✚ Seed infection** (1) | Click land to infect 20 people there. Add as many outbreaks as you like. |
| **▦ Lockdown brush** (2) | Drag to lock down an area: less transmission and movement. |
| **◌ Lift lockdown** (3) | Drag to remove lockdowns. |
| **✈ Airports** (4) | Click an airport to open its panel: set its traffic (0–3×), close it, screen arrivals, and see infected arrivals per route. Esc closes the panel. |
| **Space** | Play or pause. Speeds run from 1× to 60× (simulated days per second). |
| **Layers** | Infected, deaths, immune, susceptible, population. |
| **Disease panel** | Presets (flu, COVID, measles, Ebola, Pathogen X) or custom R₀, incubation, infectious period, fatality, hospitalisation, immunity, how much sick people travel, share of silent carriers, and seasonal swing. |
| **World and movement** | Start month (seasons are opposite in the north and south of the map), local movement (diffusion D), and overall air travel volume. |
| **Interventions** | Masks, testing and isolation (limited capacity), field hospitals, vaccine research and deployment. Each costs money, and restrictions erode public compliance over time. |

Disease presets use rounded, illustrative numbers for gameplay. They are not epidemiological
estimates.

## Stack

TypeScript and Vite, with no runtime dependencies. The solver (`src/sim`) has no DOM code and
can be tested or moved to a worker or GPU on its own.
