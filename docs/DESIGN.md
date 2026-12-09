# Epiwave design

Epiwave is an interactive epidemic sandbox. A disease spreads across a generated world as a
**reaction–diffusion system** (local disease dynamics plus movement between neighbouring
cells) coupled to a **long-range travel network**. The player picks the disease, places
outbreaks, and fights back with lockdowns, travel bans, masks, hospitals and vaccines, each of
which has an economic and social cost.

## 1. State

The world is a `W × H` grid (default 320 × 200). Every land cell `i` holds seven compartments,
in people:

| | Meaning |
|---|---|
| `S` | Susceptible |
| `E` | Exposed: infected, not yet infectious |
| `I` | Infectious with symptoms |
| `A` | Infectious without symptoms ("silent carriers") |
| `R` | Recovered (immune, possibly temporarily) |
| `D` | Dead (does not move) |
| `V` | Vaccinated (immune, possibly temporarily) |

`N = S + E + I + A + R + V` is the living population of a cell.

## 2. Equations

```
λ      = β_eff · ( (1 − q)·I + ½·(1 − q_A)·A ) / N
∂S/∂t = −λS − ν·S + ω(R + V)                + M[S]  + T[S]
∂E/∂t =  λS − σE                            + M[E]  + T[E]
∂I/∂t =  (1 − p_a)·σE − γI                  + m·M[I] + m·T[I]   (T[I] is screened)
∂A/∂t =  p_a·σE − γA                        + M[A]  + T[A]
∂R/∂t =  (1 − f')·γI + γA − ωR              + M[R]  + T[R]
∂D/∂t =  f'·γI
∂V/∂t =  ν·S − ωV                           + M[V]  + T[V]
```

| Symbol | Source | Notes |
|---|---|---|
| `γ = 1 / infectiousDays` | disease | |
| `β = R₀ · γ / ((1 − p_a) + ½·p_a)` | disease | scaled so the slider R₀ stays the true basic reproduction number |
| `p_a` | "silent carriers" | share of infections that never show symptoms. They are half as infectious, move freely and are never screened |
| `σ = 1 / incubationDays` | disease | |
| `ω = 1 / immunityDays` | disease | 0 means lifelong immunity |
| `f' = f / (1 − p_a)` | fatality rate (IFR) | deaths come from symptomatic cases, so the overall IFR matches the slider. Raised up to ×3 where hospital demand exceeds beds |
| `m` | "sick people still travel" | scales the movement of `I` only |
| `β_eff = β · season(y, t) · (1 − 0.3·C·masks) · (1 − 0.7·C·L_i)` | policy | `L_i` = lockdown in the cell, `C` = compliance |
| `season = 1 + s · lat(y) · cos(2π(t − 15)/365)` | disease + map | `s` = seasonal swing, `lat` = +1 at the top of the map to −1 at the bottom, so the two halves have opposite seasons. `t` is the day of the year, set by the start month |
| `q = 0.7 · C · coverage`, `q_A = 0.2·q` | testing | isolation of found cases. `coverage = min(1, capacity / (5 × yesterday's new symptomatic cases))`, with capacity = 0.2% of the population per day |
| `ν` | vaccine rollout | 0.5%/day × 90% efficacy, once approved and deployed |

### Local movement `M[X]`: fraction diffusion

Plain diffusion `D∇²X` of head counts would drain cities into the countryside, because people
flow from dense to sparse areas until the map is flat. Epiwave instead diffuses each
compartment's **share** of the population:

```
M[X] = ∇ · ( D · N · ∇(X / N) )
```

On the grid, each pair of neighbouring land cells `(a, b)` exchanges

```
flux = D · dt · terrain_ab · mobility_a · mobility_b · min(N_a, N_b) · (X_b/N_b − X_a/N_a)
```

The shares of all compartments sum to 1, so the population map stays put while infection
still moves between neighbours. The flux is antisymmetric, so the total is conserved exactly.
Mountains reduce `terrain_ab` and lockdowns reduce `mobility`. Ocean cells have no edges,
which gives no-flux coastlines for free.

### Long-range travel `T[X]`

The largest 12 cities are airports. Routes come from a gravity model (big, close cities
connect most), and each route carries

```
travellers/day = base × global slider × traffic(airport A) × traffic(airport B)
```

in each direction, where each airport's traffic setting runs from 0× to 3×. A route stops if
either airport is closed or set to 0×. Every step a route exchanges people between the two hub
cells using the same share rule as above. Symptomatic travellers are tracked per direction,
because **arrival screening** turns back 80% of them. Exposed and silent travellers always get
through, so screening barely helps against diseases with long incubation or many silent
carriers. This non-local term is what lets an outbreak jump across the map in days instead of
crawling there by diffusion.

## 3. Numerics

- **Operator splitting:** each sub-step runs reaction, then diffusion, then travel.
- **Reaction** uses exponential transition probabilities (`1 − e^{−rate·dt}`), so no
  compartment can go negative however large the rates.
- **Diffusion** is explicit. Stability and positivity need `D · dt ≤ 1/4` (4 neighbours).
  The sim picks `stepsPerDay = max(4, ⌈D / 0.2⌉)` at the start of each day.
- **Fractional infection:** a deterministic PDE leaks tiny amounts like 10⁻⁹ infected people
  everywhere at once, so the disease would be "everywhere" on day 2. Once a day, any cell with
  `0 < E < 1` or `0 < I < 1` rounds up to one person or down to zero, with the probability
  set by the fraction. On average nothing changes, but infection has to actually arrive
  before it can grow, and small outbreaks can die out by chance.
- **Performance:** about 28k land cells and 55k edges take about 5 ms per simulated day on
  one CPU core in plain TypeScript. The main loop runs sub-steps within a 14 ms budget per
  frame.

## 4. Game layer

| Lever | Effect | Cost per day |
|---|---|---|
| Lockdown brush | `β` −70% and movement −85% (× compliance) in painted cells | $5B × share of population locked down |
| Close airport, or its traffic set to 0× | removes all of a hub's routes | $2B × share of baseline travel lost |
| Airport traffic (0–3×) | scales that airport's routes | as above when traffic falls |
| Screen arrivals (per airport) | turns back 80% of symptomatic arrivals | $0.02B per airport |
| Air travel slider | scales all routes 0–5× | as above when below 1× |
| Masks and distancing | `β` −30% × compliance | $0.05B |
| Testing and isolation | symptomatic spread −70% × compliance × coverage | $0.15B |
| Field hospitals | +50% beds (base 3 per 1,000 people) | $0.25B |
| Vaccine research | approved after 180 funded days | $0.1B |
| Deploy vaccine | 0.5% of susceptible people a day | $0.4B |

**Compliance** starts at 100%. It drops each day by `1.2% × locked-down share` (+0.2% while
masks are mandated) and recovers 1%/day when there are no restrictions, with a floor of 30%.
Long lockdowns become less effective, which forces trade-offs.

**Events** are logged when the outbreak reaches an airport city, when hospitals are
overwhelmed or recover, when testing is overwhelmed or catches up, at infection and death
milestones, on vaccine approval, when public fatigue sets in, and when the outbreak ends.

**The airport panel** (✈ tool, then click an airport) shows live traffic per route and the
expected infected arrivals per day, `travellers × (E + A + m·(1 − screening)·I) / N` at the
far end. It is where the player controls travel to and from a specific place.

All tuning constants live in `TUNING` in `src/sim/model.ts`.

## 5. Code map

```
src/sim/world.ts        procedural world: terrain, population, cities, airports, routes
src/sim/disease.ts      disease parameters and presets
src/sim/model.ts        Simulation: state, sub-stepping, interventions, events
src/render/mapRenderer  grid → ImageData, plus routes, airports and cursor overlays
src/render/charts.ts    stacked compartment chart, daily infections and deaths chart
src/ui/icons.ts         inline SVG icon set
src/main.ts             UI wiring (HUD, modes, dock, drawer, panels) and the main loop
tests/model.test.ts     conservation, positivity, R₀ < 1 extinction, travel, interventions
```

## 6. Roadmap

Done: silent carriers with testing and isolation, seasons, and per-airport traffic and
screening.

1. **Scenario mode** with objectives and scoring (deaths vs. cost), plus rewind via snapshots.
2. **Age structure** for severity and targeted vaccination.
3. **Real geography:** load a gridded population raster and real airport routes.
4. **Mutation events** that shift R₀ or the fatality rate mid-game.
5. **Ground routes** (roads and rail) alongside air travel, with per-route controls.
6. **GPU solver** (WebGPU compute) for finer grids. The solver already has no DOM dependencies.
7. **Regional policy** (per-country borders and budgets) and behaviour such as people
   fleeing hotspots (an advection term).
