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

Pick a pathogen on the start screen, click land to release it, and press play. The map fills
the screen and the controls float over it:

| Where | What it does |
|---|---|
| **Top left: world health** | Share of people alive and not infected, plus infected, deaths, immunity, hospital load, money spent and public morale. |
| **Top centre: time** | Play or pause (Space), speed from 1× to 60× simulated days per second, date, restart. |
| **Top right: modes** (keys 1–4) | **Infect**: click land to infect 20 people. **Lockdown**: drag to paint a lockdown, which cuts transmission and movement. **Lift**: drag to remove lockdowns. **Airports**: click an airport to set its traffic (0–3×), close it, screen arrivals, and see infected arrivals per route. |
| **Settings** (S) | Disease presets and every disease parameter, start month, local movement and air travel volume, a new world, and a how-to-play page. |
| **Bottom centre: ability bar** | Masks, testing and isolation (limited capacity), field hospitals, vaccine research and rollout, grounding all flights, lifting all lockdowns. Each slot shows its daily cost; hover for details. |
| **Bottom left: layers** | Infected, deaths, immune, susceptible, population. |
| **Bottom right: report** (R) | Population and daily-case charts and the full event log. Events also pop up as notifications. |

Every intervention costs money, and restrictions wear down public morale over time. Esc closes
any open panel.

Disease presets use rounded, illustrative numbers for gameplay. They are not epidemiological
estimates.

## Stack

TypeScript and Vite, with no runtime dependencies. The solver (`src/sim`) has no DOM code and
can be tested or moved to a worker or GPU on its own.
