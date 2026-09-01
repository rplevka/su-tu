"""FastAPI app factory — lean monolith (§7)."""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.modules.health.router import router as health_router

# Module routers — imported but not yet implemented (scaffolding).
# Future sessions will add: auth, pois, visits, users, ingestion per §19.
# from app.modules.auth.router import router as auth_router
# from app.modules.pois.router import router as pois_router
# from app.modules.visits.router import router as visits_router
# from app.modules.users.router import router as users_router

app = FastAPI(
    title="su-tu API",
    version="0.1.0",
    description="Czech sibling to hory.app — soutoky & prameny (§1 Goals).",
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
)

# CORS — web + mobile (§18.1)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# v1 routers
app.include_router(health_router, prefix="/api/v1")

# TODO §13 API Design — uncomment as modules land:
# app.include_router(auth_router, prefix="/api/v1/auth", tags=["auth"])
# app.include_router(pois_router, prefix="/api/v1", tags=["pois"])
# app.include_router(visits_router, prefix="/api/v1/visits", tags=["visits"])
# app.include_router(users_router, prefix="/api/v1", tags=["users"])


@app.get("/", include_in_schema=False)
async def root():
    return {"name": "su-tu API", "version": "0.1.0", "docs": "/docs"}
