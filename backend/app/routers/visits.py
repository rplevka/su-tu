from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import aiofiles
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.database import get_db
from app.deps import get_current_user
from app.models.photo import Photo
from app.models.point import Point
from app.models.user import User
from app.models.visit import Visit
from app.schemas.photo import PhotoResponse
from app.schemas.visit import VisitCreate, VisitResponse, VisitUpdate

router = APIRouter(prefix="/visits", tags=["visits"])
MAX_PHOTO_SIZE_BYTES = 10 * 1024 * 1024


async def _get_visit_or_404(session: AsyncSession, visit_id: str) -> Visit:
    result = await session.execute(
        select(Visit).options(selectinload(Visit.photos)).where(Visit.id == visit_id)
    )
    visit = result.scalar_one_or_none()
    if not visit:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Visit not found")
    return visit


def _ensure_visit_owner(visit: Visit, current_user: User) -> None:
    if visit.user_id != current_user.id and not current_user.is_superuser:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not allowed to access this visit")


def _build_safe_destination(upload_dir: Path, visit_id: str, filename: str) -> tuple[Path, Path]:
    base_dir = upload_dir.resolve()
    visit_dir = (base_dir / visit_id).resolve()
    if base_dir not in visit_dir.parents:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid visit storage path")
    destination = (visit_dir / filename).resolve()
    if destination.parent != visit_dir:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid photo path")
    return visit_dir, destination


@router.post("/", response_model=VisitResponse, status_code=status.HTTP_201_CREATED)
async def create_visit(
    visit_in: VisitCreate,
    session: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Visit:
    point_result = await session.execute(select(Point).where(Point.id == visit_in.point_id, Point.is_active.is_(True)))
    point = point_result.scalar_one_or_none()
    if not point:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Point not found")

    visit = Visit(user_id=current_user.id, **visit_in.model_dump(exclude_none=True))
    session.add(visit)
    await session.commit()
    result = await session.execute(
        select(Visit).options(selectinload(Visit.photos)).where(Visit.id == visit.id)
    )
    return result.scalar_one()


@router.get("/", response_model=list[VisitResponse])
async def list_visits(
    session: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[Visit]:
    result = await session.execute(
        select(Visit)
        .options(selectinload(Visit.photos))
        .where(Visit.user_id == current_user.id)
        .order_by(Visit.visited_at.desc())
    )
    return result.scalars().all()


@router.post("/{visit_id}/photos", response_model=PhotoResponse, status_code=status.HTTP_201_CREATED)
async def upload_photo(
    visit_id: str,
    file: UploadFile = File(...),
    session: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Photo:
    visit = await _get_visit_or_404(session, visit_id)
    _ensure_visit_owner(visit, current_user)

    settings = get_settings()
    suffix = Path(file.filename or "upload.bin").suffix.lower()
    if suffix and (len(suffix) > 10 or not suffix[1:].isalnum()):
        suffix = ""
    filename = f"{uuid4()}{suffix}"
    visit_dir, destination = _build_safe_destination(Path(settings.upload_dir), visit.id, filename)
    visit_dir.mkdir(parents=True, exist_ok=True)
    file_size = 0

    async with aiofiles.open(destination, "wb") as output:
        while chunk := await file.read(1024 * 1024):
            file_size += len(chunk)
            if file_size > MAX_PHOTO_SIZE_BYTES:
                await output.close()
                destination.unlink(missing_ok=True)
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail="Photo exceeds maximum allowed size",
                )
            await output.write(chunk)

    photo = Photo(
        visit_id=visit.id,
        filename=filename,
        original_filename=file.filename or filename,
        file_path=str(destination),
        file_size=file_size,
    )
    session.add(photo)
    await session.commit()
    await session.refresh(photo)
    return photo


@router.get("/{visit_id}/photos", response_model=list[PhotoResponse])
async def list_photos(
    visit_id: str,
    session: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[Photo]:
    visit = await _get_visit_or_404(session, visit_id)
    _ensure_visit_owner(visit, current_user)
    return visit.photos


@router.delete("/{visit_id}/photos/{photo_id}")
async def delete_photo(
    visit_id: str,
    photo_id: str,
    session: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, str]:
    visit = await _get_visit_or_404(session, visit_id)
    _ensure_visit_owner(visit, current_user)

    result = await session.execute(select(Photo).where(Photo.id == photo_id, Photo.visit_id == visit_id))
    photo = result.scalar_one_or_none()
    if not photo:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Photo not found")

    file_path = Path(photo.file_path)
    if file_path.exists():
        file_path.unlink()

    await session.delete(photo)
    await session.commit()
    return {"detail": "Photo deleted"}


@router.get("/{visit_id}", response_model=VisitResponse)
async def get_visit(
    visit_id: str,
    session: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Visit:
    visit = await _get_visit_or_404(session, visit_id)
    _ensure_visit_owner(visit, current_user)
    return visit


@router.put("/{visit_id}", response_model=VisitResponse)
async def update_visit(
    visit_id: str,
    visit_in: VisitUpdate,
    session: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Visit:
    visit = await _get_visit_or_404(session, visit_id)
    _ensure_visit_owner(visit, current_user)

    for key, value in visit_in.model_dump(exclude_unset=True).items():
        setattr(visit, key, value)

    await session.commit()
    result = await session.execute(
        select(Visit).options(selectinload(Visit.photos)).where(Visit.id == visit.id)
    )
    return result.scalar_one()
