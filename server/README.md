# Classe To Module Server

## Purpose

This project is the backend service for the Classe-to-Moodle workflow.

It is responsible for:

- importing and indexing CSV datasets into PostgreSQL
- exposing dataset, unit, lesson, and task APIs
- fetching task payloads for selected lessons/tasks
- rendering Moodle `module.xml` and split-screen XML from Class-E payloads
- running local QA and Moodle automation scripts when needed

Main runtime areas:

- `src/csv-dataset` - dataset import and navigation APIs
- `src/render` - XML rendering endpoints
- `src/database` - PostgreSQL / TypeORM setup
- `scripts/` - local automation and QA helpers

## Tech Stack

- Node.js 20+
- NestJS 11
- TypeORM
- PostgreSQL
- TypeScript

## Local Development

### Prerequisites

- Node.js 20 or newer
- npm
- PostgreSQL

You can use either:

1. a local PostgreSQL instance, or
2. the included Docker Compose database

### Environment Setup

Create a local env file from the example:

```bash
cp .env.example .env
```

Important local variables:

- `PORT` - API port, default `3002`
- `POSTGRES_HOST` - local database host
- `POSTGRES_PORT` - local database port
- `POSTGRES_USER`
- `POSTGRES_PASSWORD`
- `POSTGRES_DB`
- `TYPEORM_SYNCHRONIZE` - keep `true` for local development

Optional runtime integrations:

- `CLASSE_*` - live Classe API access
- `MOODLE_*` - Moodle import and QA automation
- `QA_*` - local QA helper URLs

### Install

```bash
npm ci
```

### Start PostgreSQL with Docker

If you do not already have PostgreSQL running locally:

```bash
npm run dev:db
```

This starts the local database defined in [`docker-compose.yml`](./docker-compose.yml).

Default local ports:

- API: `http://localhost:3002`
- PostgreSQL: `localhost:5433`

### Run the API

Watch mode:

```bash
npm run dev
```

Single run:

```bash
npm run start
```

Type-check:

```bash
npm run build
```

### Useful Endpoints

- `GET /datasets`
- `POST /datasets/import`
- `GET /datasets/:datasetId/status`
- `GET /datasets/:datasetId/units`
- `GET /datasets/:datasetId/units/:unitId/lessons`
- `GET /datasets/:datasetId/lessons/:lessonId`
- `GET /datasets/:datasetId/lessons/:lessonId/tasks`
- `POST /datasets/:datasetId/tasks/payloads`
- `POST /render`
- `POST /renderSplitScreen`

## Local Docker

### Full local stack for the server project

```bash
docker compose up --build
```

Stop the stack:

```bash
docker compose down
```

Override exposed ports if needed:

```bash
POSTGRES_HOST_PORT=5434 BACKEND_HOST_PORT=3003 docker compose up --build
```

## Cloud Deployment

### Recommended Production Topology

- deploy the API as a container
- use a managed PostgreSQL instance
- do not use the local Compose database in production
- set `TYPEORM_SYNCHRONIZE=false` in production

### Build the container image

```bash
docker build -t classetomodule-server .
```

### Run the container locally like a cloud runtime

```bash
docker run --rm -p 3002:3002 --env-file .env classetomodule-server
```

### Required production environment variables

- `PORT`
- `POSTGRES_HOST`
- `POSTGRES_PORT`
- `POSTGRES_USER`
- `POSTGRES_PASSWORD`
- `POSTGRES_DB`
- `TYPEORM_SYNCHRONIZE=false`

### Optional production environment variables

Set these only if you use the related flows:

- `CLASSE_API_BASE_URL`
- `CLASSE_AUTH_BASE_URL`
- `CLASSE_API_TOKEN` or `CLASSE_USERNAME` / `CLASSE_PASSWORD`
- `MOODLE_*`
- `QA_*`

### Notes for cloud platforms

- The included `Dockerfile` is a slim API image. It is intended for the HTTP server.
- The runtime image does not include the `scripts/` directory, so local QA / Playwright / MBZ helper scripts are not part of the default cloud container.
- If you want scheduled automation or Playwright tasks in the cloud, create a separate worker image or extend the Dockerfile to include those files and their runtime dependencies.
- If your platform injects a port dynamically, keep `PORT` mapped to that value.

### Suggested deployment flow

1. Provision PostgreSQL.
2. Create a container service from this directory.
3. Inject the production env vars.
4. Expose the HTTP service publicly or to your internal network.
5. Point the client project to this API.

## Project Notes

- Local QA artifacts are written under `output/qa/...` when QA scripts run.
- Local XML output paths are controlled by `MOODLE_MODULE_XML_PATH` and `MOODLE_SPLIT_XML_PATH`.
- The API starts with CORS enabled, so the client can call it from local development.
