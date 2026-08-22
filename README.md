# su-tu

A full-stack microservice application with a **FastAPI** backend and a **React** frontend.

## Architecture

```
su-tu/
├── services/
│   └── users/              # Users microservice (FastAPI + PostgreSQL)
│       ├── app/
│       │   ├── api/v1/     # REST API endpoints
│       │   ├── core/       # Config, security
│       │   ├── db/         # Database engine & session
│       │   ├── models/     # SQLAlchemy ORM models
│       │   ├── schemas/    # Pydantic request/response schemas
│       │   ├── repositories/  # Data access layer
│       │   └── services/   # Business logic layer
│       ├── alembic/        # Database migrations
│       └── tests/          # Unit & integration tests
├── frontend/               # React SPA (Vite + TypeScript + Tailwind)
│   ├── src/
│   │   ├── api/            # Axios client + endpoint modules
│   │   ├── components/     # Shared UI components (shadcn/ui)
│   │   ├── hooks/          # Custom React hooks
│   │   ├── pages/          # Route-level page components
│   │   ├── router/         # React Router config + ProtectedRoute
│   │   └── store/          # Zustand auth store
│   └── e2e/                # Playwright end-to-end tests
├── mock-api/               # json-server mock for local frontend dev
├── docker-compose.yml      # Local development (all services)
└── docker-compose.test.yml # Backend integration test runner
```

## Services

| Service        | Port | Description              |
|----------------|------|--------------------------|
| users-service  | 8001 | User management REST API |
| users-db       | 5432 | PostgreSQL database      |
| frontend       | 3000 | React SPA (nginx)        |
| mock-api       | 3001 | json-server mock API     |

## Quick Start

### Run everything with Docker Compose

```bash
docker-compose up --build
```

- Frontend: http://localhost:3000
- Users API: http://localhost:8001 · Docs: http://localhost:8001/docs
- Mock API: http://localhost:3001

### Backend — local development

```bash
cd services/users
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env  # edit as needed

alembic upgrade head
uvicorn app.main:app --reload
```

Run backend tests:

```bash
pytest
```

### Frontend — local development

```bash
cd frontend
npm install
npm run dev
```

Run frontend tests:

```bash
npm test
```

### Backend integration tests (Docker)

```bash
docker-compose -f docker-compose.test.yml up --build --abort-on-container-exit
```

## API Endpoints

### Users Service (`/api/v1`)

| Method | Path               | Description        |
|--------|--------------------|--------------------|
| GET    | /health            | Health check       |
| POST   | /api/v1/users/     | Create user        |
| GET    | /api/v1/users/     | List users (paged) |
| GET    | /api/v1/users/{id} | Get user by ID     |
| PATCH  | /api/v1/users/{id} | Update user        |
| DELETE | /api/v1/users/{id} | Delete user        |

## Stack

**Backend**
- FastAPI · SQLAlchemy 2.0 (async) · Alembic · PostgreSQL 16
- asyncpg · Pydantic v2 · passlib/bcrypt · pytest + pytest-asyncio

**Frontend**
- React 18 · Vite · TypeScript · Tailwind CSS · shadcn/ui
- React Router v6 · Zustand · Axios · Vitest · Playwright
