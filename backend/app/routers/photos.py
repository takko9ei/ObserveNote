from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, Response, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import joinedload

from ..db import Database
from ..models import Observation, Photo
from ..photo_storage import delete_photo_files, prepare_photo
from ..schemas import PhotoCaption, PhotoPage, PhotoRead, PhotoWallItem, TripObservation
from .observations import get_observation

router = APIRouter(tags=["photos"])


def read_photo(photo: Photo) -> PhotoRead:
    return PhotoRead(
        id=photo.id,
        observation_id=photo.observation_id,
        caption=photo.caption,
        file_url=f"/uploads/{photo.file_path}",
        thumb_url=f"/uploads/{photo.thumb_path}",
    )


def get_photo(photo_id: int, db: Database) -> Photo:
    photo = db.get(Photo, photo_id)
    if photo is None:
        raise HTTPException(404, "未找到该照片")
    return photo


@router.post("/observations/{observation_id}/photos", response_model=list[PhotoRead], status_code=201)
def upload_photos(
    observation_id: int,
    request: Request,
    db: Database,
    files: Annotated[list[UploadFile], File()],
    caption: Annotated[list[str] | None, Form()] = None,
):
    get_observation(observation_id, db)
    captions = caption or []
    if len(captions) > len(files):
        raise HTTPException(400, "照片说明数量不能超过照片数量")

    upload_dir = request.app.state.upload_dir
    photos = []
    try:
        for index, upload in enumerate(files):
            extension, content, thumbnail = prepare_photo(upload)
            name = uuid4().hex
            photo = Photo(
                observation_id=observation_id,
                file_path=name + extension,
                thumb_path=f"thumbs/{name}.webp",
                caption=(captions[index].strip() or None) if index < len(captions) else None,
            )
            photos.append(photo)
            (upload_dir / photo.file_path).write_bytes(content)
            (upload_dir / photo.thumb_path).write_bytes(thumbnail)
        db.add_all(photos)
        db.flush()
        result = [read_photo(photo) for photo in photos]
        db.commit()
    except Exception:
        db.rollback()
        for photo in photos:
            delete_photo_files(upload_dir, photo.file_path, photo.thumb_path)
        raise
    return result


@router.get("/observations/{observation_id}/photos", response_model=list[PhotoRead])
def list_observation_photos(observation_id: int, db: Database):
    get_observation(observation_id, db)
    photos = db.scalars(
        select(Photo).where(Photo.observation_id == observation_id).order_by(Photo.id)
    )
    return [read_photo(photo) for photo in photos]


@router.get("/photos", response_model=PhotoPage)
def list_photos(
    db: Database,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
):
    total = db.scalar(select(func.count(Photo.id)))
    rows = db.execute(
        select(Photo, Observation)
        .join(Observation, Photo.observation_id == Observation.id)
        .options(joinedload(Observation.species))
        .order_by(Observation.observed_at.desc(), Photo.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    items = [
        PhotoWallItem(
            **read_photo(photo).model_dump(),
            observation=TripObservation.model_validate(observation),
        )
        for photo, observation in rows
    ]
    return PhotoPage(items=items, total=total, page=page, page_size=page_size)


@router.patch("/photos/{photo_id}", response_model=PhotoRead)
def update_caption(photo_id: int, data: PhotoCaption, db: Database):
    photo = get_photo(photo_id, db)
    photo.caption = (data.caption or "").strip() or None
    db.commit()
    return read_photo(photo)


@router.delete("/photos/{photo_id}", status_code=204)
def delete_photo(photo_id: int, request: Request, db: Database):
    photo = get_photo(photo_id, db)
    file_path, thumb_path = photo.file_path, photo.thumb_path
    db.delete(photo)
    db.commit()
    delete_photo_files(request.app.state.upload_dir, file_path, thumb_path)
    return Response(status_code=204)
