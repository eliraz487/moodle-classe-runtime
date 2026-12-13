# Classe To Module Client

## Purpose

This project is the web client for the Classe-to-Moodle workflow.

It is responsible for:

- browsing imported datasets, units, lessons, and tasks
- selecting lesson tasks for processing
- triggering server-side XML rendering
- editing rendered HTML and XML before export
- previewing Moodle module output and split-screen output

Main runtime areas:

- `src/pages` - route-level screens
- `src/components` - UI building blocks
- `src/hooks/data` - React Query data access
- `src/functions/api` - internal API clients
- `src/scss` - SCSS entrypoint and partials

## Tech Stack

- Node.js 20+
- React 19
- Vite
- TypeScript
- Ant Design
- Sass

## Local Development

### Prerequisites

- Node.js 20 or newer
- npm
- the server project running locally or remotely

### Environment Setup

Create a local env file from the example:

```bash
cp .env.example .env
```

Available variables:

- `VITE_INTERNAL_RENDER_BASE_URL`
- `VITE_TINYMCE_LICENSE_KEY`
- `VITE_HTML_SANITIZE_MODE`
- `VITE_EMBED_POLICY`
- `VITE_EMBED_ALLOWED_DOMAINS`

### How API routing works

- If `VITE_INTERNAL_RENDER_BASE_URL` is empty, the app uses `/api/...`
- In local Vite dev mode, `/api` is proxied to `http://localhost:3002`
- If `VITE_INTERNAL_RENDER_BASE_URL` is set, the client calls that backend directly

For standard local development, keep it empty and run the server on `http://localhost:3002`.

### Install

```bash
npm ci
```

### Run the client

```bash
npm run dev
```

Default local URL:

- `http://localhost:5175`

### Build and preview

Build:

```bash
npm run build
```

Preview the production bundle:

```bash
npm run preview
```

## Docker

This project ships with a production Docker image based on nginx.

### Build the image

```bash
docker build -t classetomodule-client .
```

### Run the image locally

```bash
docker run --rm -p 8080:80 -e API_UPSTREAM=http://host.docker.internal:3002 classetomodule-client
```

Open:

- `http://localhost:8080`

### Runtime proxy behavior

The nginx image serves the static app and proxies `/api/*` to `API_UPSTREAM`.

Default runtime upstream:

- `http://host.docker.internal:3002`

If the backend runs elsewhere, override `API_UPSTREAM`.

## Cloud Deployment

### Recommended Option: deploy as a container

This is the safest option when you want runtime control over the API target without rebuilding the app.

### Production container flow

1. Build an image from this directory.
2. Deploy it to your container platform.
3. Set `API_UPSTREAM` to the server service URL.
4. Expose port `80` from the container.

Example runtime variable:

```bash
API_UPSTREAM=https://api.example.com
```

This keeps the browser talking to the same origin, while nginx proxies requests to the backend.

### Alternative Option: deploy as static files

If you deploy to a static host such as Vercel, Netlify, S3, or a CDN, build the app with the backend URL baked in:

```bash
VITE_INTERNAL_RENDER_BASE_URL=https://api.example.com npm run build
```

Then upload the generated `dist/` directory.

Use this mode only if:

- your backend is already reachable from the browser
- CORS is configured correctly on the backend
- you are fine with the API URL being fixed at build time

## Suggested production topology

- deploy the `server` project separately
- point this client to the server container through `API_UPSTREAM`, or to a public API URL via `VITE_INTERNAL_RENDER_BASE_URL`

## Project Notes

- [`src/scss/main.scss`](./src/scss/main.scss) is the SCSS entrypoint and imports all partials.
- Each visual component has its own SCSS partial under `src/scss/components/...`.
- The client does not store business data locally; it depends on the server APIs for datasets and rendering.
