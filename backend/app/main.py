from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import RedirectResponse
from pillow_heif import register_heif_opener
from sqlalchemy import select, text
from sqlalchemy.orm import Session
from starlette.exceptions import HTTPException
from starlette.staticfiles import StaticFiles

from .db import Base, engine
from .models import Species
from .photo_storage import UPLOAD_DIR
from .routers import data_transfer, lifelist, locations, observations, photos, reports, species, stats, trips
from .seed import import_species
from .snapshots import create_database_snapshot

DIST_DIR = Path(__file__).resolve().parents[2] / "frontend" / "dist"


class FrontendFiles(StaticFiles):
    async def get_response(self, path, scope):
        try:
            return await super().get_response(path, scope)
        except HTTPException as error:
            accepts_html = b"text/html" in dict(scope["headers"]).get(b"accept", b"")
            if error.status_code != 404 or not accepts_html:
                raise
            if path == "api" or path.startswith("api/") or path.startswith("assets/"):
                raise
            return await super().get_response("index.html", scope)


def create_app(database_engine=engine, dist_dir=DIST_DIR, upload_dir=UPLOAD_DIR):
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        register_heif_opener()
        (upload_dir / "thumbs").mkdir(parents=True, exist_ok=True)
        database = database_engine.url.database
        if database_engine.dialect.name == "sqlite" and database and database != ":memory:":
            database_path = Path(database)
            create_database_snapshot(database_path, database_path.parent / "snapshots")
        Base.metadata.create_all(database_engine)
        with database_engine.begin() as connection:
            connection.execute(text("BEGIN IMMEDIATE"))
            columns = connection.execute(text("PRAGMA table_info(observations)"))
            if not any(column.name == "version" for column in columns):
                connection.execute(text("ALTER TABLE observations ADD COLUMN version VARCHAR NOT NULL DEFAULT ''"))
                connection.execute(text("UPDATE observations SET version = lower(hex(randomblob(16)))"))
        with Session(database_engine) as db:
            if db.scalar(select(Species.id).limit(1)) is None:
                import_species(db)
        yield

    app = FastAPI(title="ObserveNote", lifespan=lifespan)
    app.state.database_engine = database_engine
    app.state.upload_dir = upload_dir
    app.include_router(photos.router, prefix="/api")
    app.mount("/uploads", StaticFiles(directory=upload_dir, check_dir=False), name="uploads")
    app.include_router(observations.router, prefix="/api")
    app.include_router(locations.router, prefix="/api")
    app.include_router(species.router, prefix="/api")
    app.include_router(trips.router, prefix="/api")
    app.include_router(lifelist.router, prefix="/api")
    app.include_router(stats.router, prefix="/api")
    app.include_router(reports.router, prefix="/api")
    app.include_router(data_transfer.router, prefix="/api")
    if (dist_dir / "index.html").is_file():
        @app.get("/favicon.ico", include_in_schema=False)
        def legacy_favicon():
            return RedirectResponse("/favicon.svg")

        app.mount("/", FrontendFiles(directory=dist_dir, html=True), name="frontend")
    return app


app = create_app()
