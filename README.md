# Floor plan

A to-scale 2D floor plan with draggable furniture, shared live between devices. All lengths are inches. It runs on Cloudflare Workers.

## Put it online

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), create a Worker by importing this repository. Keep the name `apartment-modeling`, which must match `name` in `wrangler.jsonc`. The deploy command is `npx wrangler deploy`; no build command is needed.
2. In the Worker's settings, add a **Secret** named `APP_PASSWORD` with at least 12 characters.
3. Open the Worker's `workers.dev` link and sign in.

Until step 2 is done, the app only shows a setup message. Everyone who has the link and password can edit. Changing the password signs everyone out. Every push to `main` deploys again and keeps the saved layout.

## Where the layout lives

The layout is one JSON document stored in Cloudflare, not in this repository. **Saved copies** in the app downloads it as `apartment.json`, lists one backup for each day with changes (up to 30), and restores from a file. The backups are in the same place as the layout, so download a copy now and then.

## Adding your floor plan

Choose **Add floor plan** and upload an image, screenshot or PDF. The app finds the walls, doors and windows, and works out the scale from the printed total area or room sizes. If neither can be read, it estimates the scale from the door widths and says so. Check one length you know, and use **Mark a known length** to correct the scale if needed.

This works best on plans with solid dark walls that run level and upright. Folding and double doors are left as open gaps. If the walls can't be read, set the scale and trace them by hand.

Everything is read in the browser with [Tesseract](https://github.com/naptha/tesseract.js), so the plan isn't sent to an outside service. Furniture snaps to walls, and the app warns when a piece hits a wall or blocks a door.

The browser converts the picture to a JPEG under 2 MB, the most one stored value can hold. The newest five pictures are kept. A downloaded layout file does not include the picture.

## Adding from a store link

Paste a product page link and the app looks for the name, width and depth, then shows them for you to check before adding. Some stores block automated reading. When that happens, paste the dimensions text from the page instead; the app reads it the same way.

The Worker only downloads the page (`src/worker/product.ts`). The browser finds the size (`src/core/product.ts`), which keeps the Worker within the free CPU limit.

## Run locally

Needs Node 22 or newer.

```bash
npm install
```

```bash
cp .dev.vars.example .dev.vars
```

Set a password in `.dev.vars`, then:

```bash
npm start
```

Local data is separate from the hosted layout.

## Develop

| Path | Holds |
|---|---|
| `src/core` | Layout format, geometry and warnings, edit operations |
| `src/worker` | Login, storage, backups, live updates |
| `src/web` | The page |

`npm test` runs everything against Cloudflare's local runtime; `npm run typecheck` checks types. Every edit goes through `FloorPlan.edit()` in `src/worker/plan.ts`, and future agent tools should use it too.
