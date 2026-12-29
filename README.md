# Floor plan

A to-scale 2D floor plan with draggable furniture. All lengths are inches. The layout lives in one file, `apartment.json`.

## Run locally

Needs Node 22 or newer.

```bash
npm install
npm start
```

Open http://localhost:5173. No password is needed; the server only accepts connections from the same computer.

## Host it

`render.yaml` sets up a [Render](https://render.com) web service with a 1 GB disk. In Render, choose **New > Blueprint**, pick this repository, and enter an `APP_PASSWORD` of at least 12 characters. Everyone who has the link and the password can edit.

Any host that runs the `Dockerfile` works if it:

- sets `APP_PASSWORD`
- mounts a persistent disk at `/data` (without one, the layout is lost on every deploy)
- runs exactly one instance
- serves the app over HTTPS (sign-in cookies need it)

Changing `APP_PASSWORD` signs everyone out.

The hosted layout is stored on the disk, not in this repository. The last version of each day with changes is kept in `/data/backups` for 30 such days. Those copies share the disk with the original, so use **Download** in the app for a copy elsewhere.

## Develop

| Command | Does |
|---|---|
| `npm test` | Builds the page and runs all tests |
| `npm run typecheck` | Checks types |

`src/core/store.ts` is the only code that writes the layout. Anything that edits it, including future agent tools, should go through `commit()`.
