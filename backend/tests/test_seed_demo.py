from pathlib import Path
import subprocess
import sys

from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import make_engine
from app.models import Observation, Photo, Trip

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "seed_demo.py"


def test_demo_cli_is_repeatable_and_generates_valid_media(tmp_path):
    database = tmp_path / "demo.db"
    uploads = tmp_path / "uploads"
    command = [sys.executable, str(SCRIPT), "--database", str(database), "--uploads", str(uploads)]
    subprocess.run(command, check=True)
    engine = make_engine(f"sqlite:///{database}")
    try:
        with Session(engine) as db:
            entries = db.scalars(select(Observation)).all()
            assert len(entries) == 9
            assert len({entry.observed_at.month for entry in entries}) == 3
            assert all(entry.trip_id and entry.latitude and entry.longitude for entry in entries)
            trip_ids = db.scalars(select(Trip.id).order_by(Trip.id)).all()
            assert len(trip_ids) == 3
            photos = db.scalars(select(Photo).order_by(Photo.id)).all()
            assert len(photos) == 3
            for photo in photos:
                with Image.open(uploads / photo.file_path) as original:
                    assert original.format == "JPEG"
                    original.load()
                with Image.open(uploads / photo.thumb_path) as thumbnail:
                    assert thumbnail.format == "WEBP"
                    assert max(thumbnail.size) == 400
                    thumbnail.load()
            photo_ids = [photo.id for photo in photos]
            observation_ids = [entry.id for entry in entries]
            missing = uploads / photos[0].thumb_path
            missing.unlink()
            db.add(Trip(title="个人记录", date=entries[0].observed_at.date(), location_name="我的地点"))
            db.commit()

        result = subprocess.run(command, check=True, capture_output=True, text=True)
        assert result.stdout.count("0 条") == 3
        assert missing.is_file()
        with Session(engine) as db:
            assert db.scalars(select(Trip.id).order_by(Trip.id)).all() == [*trip_ids, trip_ids[-1] + 1]
            assert db.scalars(select(Observation.id).order_by(Observation.id)).all() == sorted(observation_ids)
            assert db.scalars(select(Photo.id).order_by(Photo.id)).all() == photo_ids
            assert db.scalar(select(Trip.title).where(Trip.title == "个人记录")) == "个人记录"
    finally:
        engine.dispose()
