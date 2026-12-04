import logging
import sqlite3
from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from app.db import make_engine
from app.main import create_app
from app.snapshots import create_database_snapshot


@pytest.fixture
def database_path(tmp_path):
    path = tmp_path / "test.db"
    with closing(sqlite3.connect(path)) as database, database:
        database.execute("CREATE TABLE saved_data (value TEXT)")
        database.execute("INSERT INTO saved_data VALUES ('saved')")
    return path


@pytest.fixture
def app_factory(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    yield lambda: create_app(engine, tmp_path, tmp_path / "uploads")
    engine.dispose()


def test_startup_creates_readable_snapshot_once_per_day(database_path, app_factory):
    snapshot_dir = database_path.parent / "snapshots"
    with TestClient(app_factory()):
        [snapshot] = snapshot_dir.iterdir()
        with closing(sqlite3.connect(f"{snapshot.as_uri()}?mode=ro", uri=True)) as backup:
            assert backup.execute("SELECT value FROM saved_data").fetchall() == [("saved",)]

    with closing(sqlite3.connect(database_path)) as database, database:
        database.execute("DELETE FROM saved_data")
    with TestClient(app_factory()):
        assert list(snapshot_dir.iterdir()) == [snapshot]
        with closing(sqlite3.connect(f"{snapshot.as_uri()}?mode=ro", uri=True)) as backup:
            assert backup.execute("SELECT value FROM saved_data").fetchall() == [("saved",)]


def test_eighth_snapshot_prunes_only_oldest_matching_file(database_path, tmp_path):
    snapshot_dir = tmp_path / "archive"
    snapshot_dir.mkdir()
    older = [snapshot_dir / f"observenote-200001{day:02d}-000000.db" for day in range(1, 8)]
    for snapshot in older:
        snapshot.touch()
    unrelated = snapshot_dir / "other.db"
    unrelated.touch()
    outside = tmp_path / older[0].name
    outside.touch()
    symlink = snapshot_dir / "observenote-19990101-000000.db"
    symlink.symlink_to(outside)
    directory = snapshot_dir / "observenote-19990102-000000.db"
    directory.mkdir()

    create_database_snapshot(database_path, snapshot_dir)

    assert not older[0].exists()
    assert set(snapshot_dir.iterdir()).issuperset([*older[1:], unrelated, symlink, directory])
    assert len(list(snapshot_dir.iterdir())) == 10
    assert symlink.is_symlink()
    assert outside.is_file()


def test_startup_with_missing_database_creates_and_seeds_database(app_factory, tmp_path):
    with TestClient(app_factory()) as client:
        assert client.get("/api/species").json()
    assert (tmp_path / "test.db").is_file()
    assert not (tmp_path / "snapshots").exists()


def test_snapshot_failure_logs_warning_and_startup_continues(
    database_path, app_factory, monkeypatch, caplog
):
    connect = sqlite3.connect

    def fail_backup(path, *args, **kwargs):
        if kwargs.get("uri"):
            raise sqlite3.OperationalError("simulated snapshot I/O failure")
        return connect(path, *args, **kwargs)

    monkeypatch.setattr(sqlite3, "connect", fail_backup)
    with caplog.at_level(logging.WARNING), TestClient(app_factory()) as client:
        assert client.get("/api/species").json()

    assert "simulated snapshot I/O failure" in caplog.text
    assert list((database_path.parent / "snapshots").iterdir()) == []


def test_snapshot_skips_symlink_directory(database_path, tmp_path, caplog):
    destination = tmp_path / "destination"
    destination.mkdir()
    link = tmp_path / "snapshots"
    link.symlink_to(destination, target_is_directory=True)

    with caplog.at_level(logging.WARNING, logger="app.snapshots"):
        create_database_snapshot(database_path, link)

    warning, = [record for record in caplog.records if record.name == "app.snapshots"]
    assert warning.levelno == logging.WARNING
    assert "symlink" in warning.getMessage()
    assert list(destination.iterdir()) == []
