# Express Backend

A clean, modular Express.js backend template.

## Project Structure

```
src/
├── config/
│   └── env.js              # Environment configuration
├── controllers/
│   └── health.controller.js # Health check handler
├── middlewares/
│   ├── errorHandler.js     # Centralized error handler
│   └── notFound.js         # 404 handler
├── routes/
│   ├── health.routes.js    # /health route
│   └── index.js            # Route aggregator
├── app.js                  # Express app & middleware setup
└── server.js               # Server entry point & graceful shutdown
```

## Setup

```bash
npm install
cp .env.example .env
```

## Run

- Development (with auto-reload): `npm run dev`
- Production: `npm start`

## Endpoints

- `GET /health` — Returns `200 OK` with `{ "status": "ok" }`
