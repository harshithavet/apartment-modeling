# Floor plan

A to-scale 2D floor plan with draggable furniture, shared live between devices. All lengths are inches. It runs on Cloudflare Workers.

## Put it online

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), create a Worker by importing this repository. Keep the name `apartment-modeling`, which must match `name` in `wrangler.jsonc`. The deploy command is `npx wrangler deploy`; no build command is needed.
2. In the Worker's settings, add a **Secret** named `APP_PASSWORD` with at least 12 characters. Choose the type **Secret**, not Text, so an update can never erase or show it.
3. Open the Worker's `workers.dev` link and sign in.

Until step 2 is done, the app only shows a setup message. Everyone who has the link and password can edit. Changing the password signs everyone out. Every push to `main` deploys again and keeps the saved layout.

## Where the layout lives

The layout is one JSON document stored in Cloudflare, not in this repository. **Saved copies** in the app downloads it as `apartment.json`, lists one backup for each day with changes (up to 30), and restores from a file. The backups are in the same place as the layout, so download a copy now and then.

## Adding your floor plan

Choose **Add floor plan** and upload an image, screenshot or PDF. The app finds the walls, doors and windows, and works out the scale from the printed total area or room sizes. If neither can be read, it estimates the scale from the door widths and says so. Check one length you know, and use **Mark a known length** to correct the scale if needed.

This works best on plans with solid dark walls that run level and upright. Folding and double doors are left as open gaps. If the walls can't be read, set the scale and trace them by hand.

Everything is read in the browser with [Tesseract](https://github.com/naptha/tesseract.js), so the plan isn't sent to an outside service. Furniture snaps to walls, and the app warns when a piece hits a wall or blocks a door.

The browser converts the picture to a JPEG under 2 MB, the most one stored value can hold. The newest five pictures are kept. A downloaded layout file does not include the picture.


Each room is labeled with its clear wall-to-wall size, worked out from the walls. Turn the labels off with **Show room sizes**.

## Adding furniture

Pieces can be rectangles, L-shapes, U-shapes, corner pieces with an angled front, or round. Warnings and snapping follow the real outline, so a coffee table can sit inside a sectional. Pieces you import or make yourself are kept in **My furniture** for adding again.

The app tries to read any store link; there is no list of allowed stores. Some stores refuse requests from servers, so there are other ways, under **Link not working?**:

- **Send to floor plan**: a bookmark you click while on a product page. It copies that page's text, name and link into the app, and only runs when clicked.
- **Read a screenshot** of the dimensions. It is read in your browser.
- Paste text copied from the page.

When a page lists each piece of a sectional or desk, the shape is worked out from those. Otherwise the inner sizes are typical ones, marked as estimated.

## Match a product's design

Adding a piece from a store also reads its photos: a rug gets its real pattern, in 2D and 3D, and other pieces get their main color, leg color and material. **Adjust design** opens the photos, where you can choose another one, drag a rug's corners, pick a color by tapping, or repeat a sample of the fabric. For a piece that is already in the plan, select it and press **Match design**. If a store blocks its photos, upload one or paste a screenshot.

In 3D, chairs, sofas, tables, storage and beds are built from parts that match the product: a round or slatted back, rolled arms, wheels, a pedestal, tufting and so on, always at the stated size. Cloudflare Workers AI picks the parts from the store's photo, using the free daily allowance. If it's used up or unavailable, the app guesses from the product's name and description. Either way it's a likeness, not a copy: check it in **Adjust design**, where you can drag the piece around and tap a picture to change any part. Only the product photo and name are sent. A photo you upload yourself is sent only if you press **Read the shape from this photo**.

A few stores publish a 3D model of the product itself. If the page links to one, the app uses it instead of building the piece. You can also add a `.glb` file of up to 15 MB with **Upload a 3D model** in **Adjust design** or **Match design**. Turn it there if its front faces the wrong way.

Pictures and models are stored in the app. A downloaded layout refers to them but doesn't contain them.

The pictures are stored in Cloudflare next to the layout, and kept while the plan, My furniture or a saved copy uses them. A downloaded layout file refers to them but does not include them. Lighting and screens change colors, so order a swatch before relying on an exact match.

## See it in 3D

Press **3D** at the top. It is the same apartment, so anything you move shows up in the flat plan too.

- Drag a piece to move it, or its round handle to turn it. Drag anywhere else to look around, and scroll or pinch to zoom.
- **Stand inside** puts you at eye level. Drag to look around and tap the floor to walk.
- **Finishes** changes the wall color, trim, floor and ceiling height. Until you set them, they are placeholders, and the ceiling is assumed to be 9 ft.
- Select a piece to set its height and material. Pieces from a store use the store's height when it is given; others use a typical one.

**Load 3D details** adds a kitchen, bathrooms, closet doors and matching finishes from a details file made for your floor plan. It leaves your furniture alone, and one undo takes it back. The file describes your home, so keep it out of this repository. `src/core/details.ts` has its format.

Pieces match the size, shape and color, not the exact product.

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
