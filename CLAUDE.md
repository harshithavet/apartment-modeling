# Floor plan

An apartment layout model that allows people to place furniture into a scaled floor plan using real product metrics. It runs on Cloudflare Workers.

## Measurements
- All dimensions are in inches. Convert other units.
- An item's `x` and `y` mark the middle of its overall width and depth, not the corner. For L-shapes, that point can be empty space.

## Making changes
- Every change must go through `FloorPlan.edit()` so that it gets checked for impossible values.

## Checking work
- Run `npm test` and `npm run typecheck` after every code change, before saying it's done.

## Where code goes
- `src/core`: measurements and rules only. No screen or saving code.
- `src/web`: what people see and click.
- `src/worker`: login, saving, and backups.
