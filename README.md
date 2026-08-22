# su-tu — Microservice Backend

A scalable microservice backend built with **FastAPI**, **PostgreSQL**, **SQLAlchemy**, and **Alembic**.

## Architecture

```
su-tu/
├── services/
│   └── users/          # Users microservice
│       ├── app/
│       │   ├── api/v1/ # REST API endpoints
│       │   ├── core/   # Config, security
│       │   ├── db/     # Database engine & session
│       │   ├── models/ # SQLAlchemy ORM models
│       │   ├── schemas/        # Pydantic request/response schemas
│       │   ├── repositories/   # Data access layer
│       │   └── services/       # Business logic layer
│       ├── alembic/    # Database migrations
│       └── tests/      # Unit & integration tests
├── docker-compose.yml       # Local development
└── docker-compose.test.yml  # E2E test runner
```

## Services

| Service        | Port | Description        |
|----------------|------|--------------------|
| users-service  | 8001 | User management API |
| users-db       | 5432 | PostgreSQL database |

## Quick Start

### Local development with Docker Compose

```bash
docker-compose up --build
```

API available at: http://localhost:8001  
Docs available at: http://localhost:8001/docs

### Run E2E tests

```bash
docker-compose -f docker-compose.test.yml up --build --abort-on-container-exit
```

### Local development without Docker

```bash
cd services/users
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env  # edit as needed

alembic upgrade head
uvicorn app.main:app --reload
```

Run tests:

```bash
pytest
```

## API Endpoints

### Users Service (`/api/v1`)

| Method | Path                  | Description        |
|--------|-----------------------|--------------------|
| GET    | /health               | Health check       |
| POST   | /api/v1/users/        | Create user        |
| GET    | /api/v1/users/        | List users (paged) |
| GET    | /api/v1/users/{id}    | Get user by ID     |
| PATCH  | /api/v1/users/{id}    | Update user        |
| DELETE | /api/v1/users/{id}    | Delete user        |

## Adding a new microservice

1. Create `services/<service-name>/` following the same structure
2. Add a new DB service to `docker-compose.yml`
3. Add the service container to both compose files
4. Services communicate via Docker network (or can be fronted by an API gateway)

## Stack

- **FastAPI** — async REST API framework
- **SQLAlchemy 2.0** (async) — ORM
- **Alembic** — schema migrations
- **PostgreSQL 16** — relational database
- **asyncpg** — async PostgreSQL driver
- **Pydantic v2** — data validation
- **passlib/bcrypt** — password hashing
- **pytest + pytest-asyncio** — test framework
