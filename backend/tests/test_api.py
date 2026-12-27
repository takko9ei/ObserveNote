import csv
import json
from datetime import datetime
from shutil import copytree
from collections import Counter
from io import BytesIO, StringIO
from pathlib import Path
from struct import unpack_from
from zipfile import ZIP_STORED, ZipFile

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pillow_heif import from_pillow
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.db import make_engine
from app.main import DIST_DIR, create_app
from app.models import Observation, Photo, Species
from app.routers import data_transfer
from app.routers.stats import tokyo_now
from app.seed import import_species


@pytest.fixture
def engine(tmp_path):
    database = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    yield database
    database.dispose()


@pytest.fixture
def client(engine, tmp_path):
    with TestClient(create_app(engine, tmp_path, tmp_path / "uploads")) as client:
        yield client


@pytest.fixture
def observation_data(client):
    species = client.get("/api/species", params={"q": "Passer montanus"}).json()[0]
    return {
        "species_id": species["id"],
        "observed_at": "2026-12-03T08:30:00+09:00",
        "location_name": "上野公园",
        "latitude": 35.715,
        "longitude": 139.774,
        "count": 3,
        "notes": "池边",
    }


def test_observation_crud(client, observation_data):
    response = client.post("/api/observations", json=observation_data)
    assert response.status_code == 201
    created = response.json()
    url = f"/api/observations/{created['id']}"
    assert created["observed_at"] == "2026-12-02T23:30:00Z"
    assert created["species"]["name_zh"] == "麻雀"
    assert created["species"]["group"] == "bird"
    assert created["species"]["scientific_name"] == "Passer montanus"
    assert client.get(url).json() == created
    assert client.get("/api/observations").json()["items"] == [created]

    other = client.get("/api/species", params={"q": "苍鹭"}).json()[0]
    response = client.put(
        url, json={**created, "species_id": other["id"], "count": 5, "latitude": None}
    )
    assert response.status_code == 200
    updated = response.json()
    assert updated["count"] == 5
    assert updated["latitude"] is None
    assert updated["species"]["name_zh"] == "苍鹭"
    assert client.get(url).json() == updated
    response = client.delete(url)
    assert response.status_code == 204
    assert response.content == b""
    assert client.get(url).status_code == 404
    assert client.get("/api/observations").json()["total"] == 0


def test_observation_rejects_stale_edits_until_second_client_rereads(client, observation_data):
    created = client.post("/api/observations", json=observation_data).json()
    url = f"/api/observations/{created['id']}"
    second_client = TestClient(client.app)
    first_view = client.get(url).json()
    second_view = second_client.get(url).json()
    assert first_view["version"] == second_view["version"]
    assert second_client.put(url, json=observation_data).status_code == 422

    response = client.put(url, json={**first_view, "notes": "A 的修改"})
    assert response.status_code == 200
    saved_by_first = response.json()
    assert saved_by_first["version"] != first_view["version"]

    response = second_client.put(url, json={**second_view, "count": 6})
    assert response.status_code == 409
    assert "刷新页面" in response.json()["detail"]
    latest = second_client.get(url).json()
    assert latest == saved_by_first

    response = second_client.put(url, json={**latest, "count": 6})
    assert response.status_code == 200
    assert response.json()["count"] == 6
    assert response.json()["notes"] == "A 的修改"


def test_existing_database_gets_stable_observation_versions(client, engine, tmp_path, observation_data):
    created = client.post("/api/observations", json=observation_data).json()
    url = f"/api/observations/{created['id']}"
    with engine.begin() as connection:
        connection.execute(text("ALTER TABLE observations DROP COLUMN version"))
    app = create_app(engine, tmp_path, tmp_path / "uploads")
    with TestClient(app) as restarted:
        migrated = restarted.get(url).json()
        assert migrated["version"]
        assert migrated == {**created, "version": migrated["version"]}
    with TestClient(app) as restarted:
        assert restarted.get(url).json() == migrated
        assert restarted.put(url, json={**migrated, "count": 7}).status_code == 200


def test_observation_filter_and_pagination(client, observation_data):
    older = client.post("/api/observations", json=observation_data).json()
    newer = client.post(
        "/api/observations",
        json={**observation_data, "observed_at": "2026-12-04T08:30:00+09:00", "location_name": "代代木公园"},
    ).json()
    first = client.get("/api/observations", params={"page_size": 1}).json()
    assert first == {"items": [newer], "total": 2, "page": 1, "page_size": 1}
    second = client.get("/api/observations", params={"page_size": 1, "page": 2}).json()
    assert second["items"] == [older]
    filtered = client.get("/api/observations", params={"q": "上野", "page_size": 1}).json()
    assert filtered["items"] == [older]
    assert filtered["total"] == 1
    assert client.get("/api/observations", params={"q": "MONTANUS"}).json()["total"] == 2
    assert client.get("/api/observations", params={"q": "%"}).json()["total"] == 0


def test_location_filter_only_matches_location_and_combines_before_pagination(client, observation_data):
    matching = client.post("/api/observations", json={
        **observation_data, "location_name": "Ueno Park",
    }).json()
    client.post("/api/observations", json={
        **observation_data, "location_name": "Another Park", "notes": "Ueno",
    })
    client.post("/api/observations", json={
        **observation_data, "location_name": "Ueno Station",
        "species_id": client.get("/api/species", params={"q": "苍鹭"}).json()[0]["id"],
    })

    url = "/api/observations"
    assert client.get(url, params={"location": " uen "}).json()["total"] == 2
    result = client.get(url, params={"location": "uen", "q": "Passer", "page_size": 1}).json()
    assert result == {"items": [matching], "total": 1, "page": 1, "page_size": 1}
    assert client.get(url, params={"location": "%"}).json()["total"] == 0


@pytest.mark.parametrize("invalid", [
    {"species_id": 999},
    {"trip_id": 999},
    {"count": 0},
    {"longitude": 181},
    {"location_name": " "},
])
def test_observation_validation(client, observation_data, invalid):
    assert client.post("/api/observations", json={**observation_data, **invalid}).status_code == 422


@pytest.mark.parametrize("query", ["麻雀", " TREE SPAR ", "passer mon", "スズメ"])
def test_species_search_and_detail(client, query):
    response = client.get("/api/species", params={"q": query})
    assert response.status_code == 200
    rows = response.json()
    assert [row["name_zh"] for row in rows] == sorted(row["name_zh"] for row in rows)
    species = next(row for row in rows if row["name_zh"] == "麻雀")
    assert species.pop("observation_count") == 0
    detail = client.get(f"/api/species/{species['id']}").json()
    assert detail == {
        **species, "observations": [], "first_observed_at": None, "last_observed_at": None
    }
    assert client.get("/api/species/999").status_code == 404


def test_seed_is_idempotent(client, engine):
    assert Counter(row["group"] for row in client.get("/api/species").json()) == {
        "bird": 200, "insect": 11, "mammal": 10, "herptile": 10, "plant": 10, "fungus": 10,
    }
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(Species)) == 251
        assert import_species(db) == 0
        assert db.scalar(select(func.count()).select_from(Species)) == 251


def test_serves_built_frontend_without_masking_api_errors(engine, tmp_path):
    (tmp_path / "index.html").write_text("<main>ObserveNote</main>", encoding="utf-8")
    with TestClient(create_app(engine, tmp_path, tmp_path / "uploads")) as client:
        for path in ("/", "/observations/1/edit", "/species/1", "/map"):
            response = client.get(path, headers={"Accept": "text/html"})
            assert response.status_code == 200
            assert "ObserveNote" in response.text
        for path in ("/api/missing", "/assets/missing.js"):
            assert client.get(path, headers={"Accept": "text/html"}).status_code == 404


def test_species_search_limit_and_group(client):
    rows = client.get("/api/species", params={"group": "plant", "limit": 2}).json()
    assert len(rows) == 2
    assert all(row["group"] == "plant" for row in rows)
    assert client.get("/api/species", params={"q": "スズメ", "group": "plant"}).json() == []
    assert client.get("/api/species", params={"limit": 0}).status_code == 422


def test_create_custom_species_and_reject_duplicate(client):
    data = {
        "group": "bird", "name_zh": "测试鸟", "name_en": "Test Bird",
        "scientific_name": "Avis exemplaris", "name_ja": "テストドリ", "notes": "测试备注",
    }
    response = client.post("/api/species", json=data)
    assert response.status_code == 201
    species = response.json()
    assert species == {**data, "id": species["id"], "is_custom": True}
    assert client.get("/api/species", params={"q": "ストド"}).json() == [
        {**species, "observation_count": 0}
    ]
    assert client.post("/api/species", json={**data, "name_zh": " 测试鸟 "}).status_code == 409
    assert client.post("/api/species", json={**data, "name_en": " "}).status_code == 422

    minimal = {key: value for key, value in data.items() if key not in {"name_ja", "notes"}}
    response = client.post("/api/species", json={**minimal, "name_zh": "另一个中文名"})
    assert response.status_code == 201
    assert response.json()["name_ja"] is None
    assert response.json()["notes"] is None


def test_species_detail_observations_and_date_range(client, observation_data):
    newer = client.post("/api/observations", json={
        **observation_data, "observed_at": "2026-12-04T09:00:00+09:00",
        "count": 9, "location_name": "代代木公园",
    }).json()
    older = client.post("/api/observations", json=observation_data).json()
    other = client.get("/api/species", params={"q": "苍鹭"}).json()[0]
    assert client.post("/api/observations", json={
        **observation_data, "species_id": other["id"], "observed_at": "2026-12-01T01:00:00Z",
    }).status_code == 201

    response = client.get(f"/api/species/{observation_data['species_id']}")
    assert response.status_code == 200
    detail = response.json()
    assert detail["observations"] == [
        {key: item[key] for key in ("id", "observed_at", "location_name", "count")}
        for item in (newer, older)
    ]
    assert detail["first_observed_at"] == "2026-12-02T23:30:00Z"
    assert detail["last_observed_at"] == "2026-12-04T00:00:00Z"
    assert client.get("/api/species", params={"q": "Passer montanus"}).json()[0]["observation_count"] == 2


def test_startup_preserves_populated_species_table(engine, tmp_path):
    Species.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(Species(group="bird", name_zh="已有记录", name_en="Existing Bird",
                       scientific_name="Avis existens", is_custom=True))
        db.commit()
    with TestClient(create_app(engine, tmp_path, tmp_path / "uploads")) as client:
        rows = client.get("/api/species").json()
        assert [row["name_zh"] for row in rows] == ["已有记录"]


def test_trip_crud_and_pagination(client):
    url = "/api/trips"
    trip = {"title": " 上野观鸟 ", "date": "2026-12-03", "location_name": "上野公园", "notes": "上午"}
    assert client.post(url, json={"date": trip["date"]}).status_code == 422
    assert client.post(url, json={**trip, "title": " "}).status_code == 422
    assert client.post(url, json={**trip, "date": "2026-02-30"}).status_code == 422
    response = client.post(url, json=trip)
    assert response.status_code == 201
    created = response.json()
    assert created == {**trip, "id": created["id"], "title": "上野观鸟"}
    detail = f"{url}/{created['id']}"
    assert client.get(detail).json() == {**created, "observations": []}

    older = client.post(url, json={"title": "河边", "date": "2026-12-01"}).json()
    page = client.get(url, params={"page_size": 1}).json()
    assert page == {"items": [{**created, "observation_count": 0}], "total": 2, "page": 1, "page_size": 1}
    assert client.get(url, params={"page": 2, "page_size": 1}).json()["items"] == [
        {**older, "observation_count": 0}
    ]
    assert client.get(url, params={"page_size": 101}).status_code == 422

    updated = {**created, "title": "晨间观鸟", "date": "2026-12-04", "location_name": "", "notes": None}
    response = client.put(detail, json=updated)
    assert response.status_code == 200
    assert response.json() == updated
    assert client.get(detail).json() == {**updated, "observations": []}
    response = client.delete(detail)
    assert response.status_code == 204
    assert response.content == b""
    assert client.get(detail).status_code == 404
    assert client.put(detail, json=trip).status_code == 404
    assert client.delete(detail).status_code == 404
    assert client.get(url).json()["total"] == 1


def test_trip_checklist_and_observation_unlink(client, observation_data):
    trip_id = client.post("/api/trips", json={"title": "观鸟", "date": "2026-12-03"}).json()["id"]
    trip_url = f"/api/trips/{trip_id}"
    url = "/api/observations"
    assert client.post(url, json={**observation_data, "trip_id": trip_id + 1}).status_code == 422
    later = client.post(url, json={**observation_data, "trip_id": trip_id}).json()
    earlier = client.post(url, json={
        **observation_data, "observed_at": "2026-12-03T07:00:00+09:00",
        "location_name": "池边", "count": 2,
    }).json()
    earlier_url = f"{url}/{earlier['id']}"
    assert later["trip_id"] == trip_id
    assert earlier["trip_id"] is None
    for new_trip_id in (trip_id, None, trip_id):
        response = client.put(earlier_url, json={**earlier, "trip_id": new_trip_id})
        assert response.status_code == 200
        earlier = response.json()
        assert earlier["trip_id"] == new_trip_id
    unrelated = client.post(url, json=observation_data).json()

    checklist = client.get(trip_url).json()["observations"]
    keys = ("id", "species", "observed_at", "location_name", "count")
    assert checklist == [{key: observation[key] for key in keys} for observation in (earlier, later)]
    assert client.get("/api/trips").json()["items"][0]["observation_count"] == 2
    assert client.delete(trip_url).status_code == 204
    for previous in (earlier, later):
        current = client.get(f"{url}/{previous['id']}").json()
        assert current["version"] != previous["version"]
        assert current == {**previous, "trip_id": None, "version": current["version"]}
    assert client.get(f"{url}/{unrelated['id']}").json() == unrelated


def test_lifelist_only_observed_species_counts_and_dates(client, observation_data):
    assert client.get("/api/lifelist").json() == []
    species_id = client.get("/api/species", params={"q": "苍鹭"}).json()[0]["id"]
    for data in (
        {**observation_data, "observed_at": "2026-12-05T08:00:00+09:00", "count": 50},
        {**observation_data, "observed_at": "2026-12-01T08:00:00+09:00"},
        {**observation_data, "species_id": species_id},
    ):
        assert client.post("/api/observations", json=data).status_code == 201

    rows = client.get("/api/lifelist").json()
    assert [row["name_zh"] for row in rows] == ["麻雀", "苍鹭"]
    assert [row["observation_count"] for row in rows] == [2, 1]
    assert rows[0]["first_observed_at"] == "2026-11-30T23:00:00Z"
    assert rows[0]["last_observed_at"] == "2026-12-04T23:00:00Z"
    assert rows[1]["first_observed_at"] == rows[1]["last_observed_at"] == "2026-12-02T23:30:00Z"


@pytest.fixture
def stats_clock(monkeypatch):
    from datetime import datetime

    from app.routers import stats

    monkeypatch.setattr(stats, "tokyo_now", lambda: datetime(2026, 1, 15, tzinfo=stats.TOKYO))


def test_stats_empty(client, stats_clock):
    response = client.get("/api/stats")
    assert response.status_code == 200
    expected_months = [f"2025-{month:02d}" for month in range(2, 13)] + ["2026-01"]
    assert response.json() == {
        "total_observations": 0,
        "year_observations": 0,
        "month_observations": 0,
        "species_count": 0,
        "location_count": 0,
        "monthly": [{"month": month, "observation_count": 0} for month in expected_months],
        "groups": [],
        "top_species": [],
        "top_locations": [],
        "recent": [],
    }


def test_stats_counts_and_rankings(client, observation_data, stats_clock):
    bird_id = observation_data["species_id"]
    insects = client.get("/api/species", params={"group": "insect"}).json()
    ids = [bird_id, *(insect["id"] for insect in insects)]
    records = []
    for index, species_id in enumerate([*ids, bird_id, bird_id]):
        response = client.post("/api/observations", json={
            **observation_data,
            "species_id": species_id,
            "observed_at": "2026-01-11T08:30:00+09:00",
            "location_name": "上野公园" if species_id == bird_id else f"地点 {index:02d}",
            "count": index + 10,
        })
        assert response.status_code == 201
        records.append(response.json())

    result = client.get("/api/stats").json()
    for field in ("total_observations", "year_observations", "month_observations"):
        assert result[field] == 14
    assert result["species_count"] == result["location_count"] == 12
    assert result["groups"] == [
        {"group": "insect", "observation_count": 11, "species_count": 11},
        {"group": "bird", "observation_count": 3, "species_count": 1},
    ]
    assert [(row["id"], row["observation_count"]) for row in result["top_species"]] == [
        (bird_id, 3), *((species_id, 1) for species_id in sorted(ids[1:])[:9]),
    ]
    assert result["top_locations"] == [
        {"location_name": "上野公园", "observation_count": 3},
        *({"location_name": f"地点 {index:02d}", "observation_count": 1} for index in range(1, 10)),
    ]
    keys = ("id", "species", "observed_at", "location_name", "count")
    assert result["recent"] == [{key: row[key] for key in keys} for row in records[-1:-11:-1]]


def test_stats_tokyo_calendar_boundaries(client, observation_data, stats_clock):
    for timestamp in [
        "2025-01-31T14:59:59.999999Z",  # Before the 12-month window
        "2025-01-31T15:00:00Z",       # February 1 in Tokyo
        "2025-02-28T14:59:59.999999Z",
        "2025-02-28T15:00:00Z",       # March 1 in Tokyo
        "2025-12-31T14:59:59.999999Z",
        "2025-12-31T15:00:00Z",       # January 1 in Tokyo
        "2026-01-31T14:59:59.999999Z",
        "2026-01-31T15:00:00Z",       # February 1 in Tokyo
        "2026-12-31T15:00:00Z",       # Next Tokyo calendar year
    ]:
        assert client.post("/api/observations", json={**observation_data, "observed_at": timestamp}).status_code == 201

    result = client.get("/api/stats").json()
    assert result["total_observations"] == 9
    assert result["year_observations"] == 3
    assert result["month_observations"] == 2
    assert [entry["observation_count"] for entry in result["monthly"]] == [2, 1, *([0] * 8), 1, 2]


def image_bytes(image_format="PNG", size=(800, 200)):
    with Image.new("RGB", size, "darkgreen") as image, BytesIO() as buffer:
        image.save(buffer, format=image_format)
        return buffer.getvalue()


@pytest.mark.parametrize("image_format,extension", [("JPEG", "jpg"), ("PNG", "png"), ("WEBP", "webp")])
def test_photo_upload_and_caption(client, observation_data, tmp_path, image_format, extension):
    observation = client.post("/api/observations", json=observation_data).json()
    url = f"/api/observations/{observation['id']}/photos"
    original = image_bytes(image_format)
    response = client.post(
        url,
        files=[("files", (f"bird.{extension}", original)), ("files", ("second.png", image_bytes(size=(80, 200))))],
        data={"caption": [" 雀群 ", ""]},
    )
    assert response.status_code == 201
    first, second = response.json()
    assert first["caption"] == "雀群"
    assert second["caption"] is None
    assert client.get(url).json() == [first, second]
    assert (tmp_path / first["file_url"].lstrip("/")).read_bytes() == original
    assert client.get(first["file_url"]).content == original
    thumbnail = client.get(first["thumb_url"])
    assert thumbnail.headers["content-type"] == "image/webp"
    with Image.open(BytesIO(thumbnail.content)) as image:
        assert image.size == (400, 100)
    with Image.open(tmp_path / second["thumb_url"].lstrip("/")) as image:
        assert image.size == (80, 200)
    photo_url = f"/api/photos/{first['id']}"
    assert client.patch(photo_url, json={"caption": "林间"}).json()["caption"] == "林间"
    assert client.patch(photo_url, json={"caption": None}).json()["caption"] is None


@pytest.mark.parametrize("invalid,reason", [
    (b"invalid", "格式"),
    (b"0" * (10 * 1024 * 1024 + 1), "10 MB"),
])
def test_photo_upload_rejects_invalid_batch(client, observation_data, tmp_path, invalid, reason):
    observation = client.post("/api/observations", json=observation_data).json()
    url = f"/api/observations/{observation['id']}/photos"
    response = client.post(url, files=[
        ("files", ("valid.png", image_bytes())),
        ("files", ("invalid.png", invalid, "image/png")),
    ])
    assert response.status_code == 400
    assert reason in response.json()["detail"]
    assert client.get(url).json() == []
    assert not any(path.is_file() for path in (tmp_path / "uploads").rglob("*"))


def test_photo_deletion_removes_files(client, observation_data, tmp_path):
    observation = client.post("/api/observations", json=observation_data).json()
    observation_url = f"/api/observations/{observation['id']}"
    photos_url = f"{observation_url}/photos"
    photo, other = client.post(photos_url, files=[
        ("files", ("one.png", image_bytes())),
        ("files", ("two.png", image_bytes())),
    ]).json()
    url = f"/api/photos/{photo['id']}"
    assert client.delete(url).status_code == 204
    assert client.delete(url).status_code == 404
    assert client.get(photos_url).json() == [other]
    assert client.delete(observation_url).status_code == 204
    assert client.get(photos_url).status_code == 404
    assert client.get("/api/photos").json()["total"] == 0
    for deleted in (photo, other):
        for field in ("file_url", "thumb_url"):
            assert not (tmp_path / deleted[field].lstrip("/")).exists()
            assert client.get(deleted[field], headers={"Accept": "text/html"}).status_code == 404


def test_photo_wall_paginates_by_observation_time(client, observation_data):
    newer = client.post("/api/observations", json=observation_data).json()
    older = client.post("/api/observations", json={
        **observation_data, "observed_at": "2026-11-01T10:00:00Z", "location_name": "代代木公园",
    }).json()
    photos = []
    for observation in (newer, older):
        response = client.post(f"/api/observations/{observation['id']}/photos", files={"files": ("bird.png", image_bytes())})
        photos.append(response.json()[0])
    for page, observation, photo in zip((1, 2), (newer, older), photos):
        result = client.get("/api/photos", params={"page": page, "page_size": 1}).json()
        assert {key: result[key] for key in ("total", "page", "page_size")} == {
            "total": 2, "page": page, "page_size": 1,
        }
        assert result["items"] == [{
            **photo, "observation": {key: observation[key] for key in ("id", "observed_at", "location_name", "count", "species")},
        }]
    assert client.get("/api/photos?page=3&page_size=1").json()["items"] == []


CSV_HEADER = [
    "name_zh", "name_en", "scientific_name", "observed_at", "location_name",
    "latitude", "longitude", "count", "notes", "trip_title", "photo_count",
]


def csv_upload(*rows):
    content = StringIO(newline="")
    csv.writer(content).writerows([CSV_HEADER, *rows])
    return {"file": ("observations.csv", content.getvalue().encode("utf-8-sig"), "text/csv")}


def test_csv_export(client, observation_data):
    trip = client.post("/api/trips", json={"title": "清晨", "date": "2026-12-03"}).json()
    observation = client.post("/api/observations", json={
        **observation_data, "notes": '池边, "树下"\n第二行', "trip_id": trip["id"],
    }).json()
    uploaded = client.post(f"/api/observations/{observation['id']}/photos", files={
        "files": ("bird.png", image_bytes(), "image/png"),
    })
    assert uploaded.status_code == 201
    response = client.get("/api/export/observations.csv")
    assert response.headers["content-disposition"] == 'attachment; filename="observations.csv"'
    assert response.content.startswith(b"\xef\xbb\xbf")
    assert list(csv.reader(StringIO(response.content.decode("utf-8-sig"), newline=""))) == [
        CSV_HEADER,
        [
            "麻雀", observation["species"]["name_en"], "Passer montanus",
            "2026-12-02T23:30:00+00:00", "上野公园", "35.715", "139.774",
            "3", '池边, "树下"\n第二行', "清晨", "1",
        ],
    ]


def test_csv_import_reports_row_failures_and_creates_trip(client):
    row = ["", "", "Passer montanus", "2026-12-03T03:00:00Z", "公园", "", "139", "2", "两行\n备注", "晨游", "3"]
    bad_date = [*row[:3], "not a date", *row[4:]]
    bad_count = [*row[:7], "2.5", *row[8:]]
    bad_latitude = [*row[:5], "95", *row[6:]]
    bad_longitude = [*row[:6], "NaN", *row[7:]]
    chinese_match = ["麻雀", "", "", *row[3:]]
    response = client.post(
        "/api/import/observations.csv",
        files=csv_upload(row, bad_date, bad_count, bad_latitude, bad_longitude, chinese_match),
    )
    assert response.status_code == 200
    report = response.json()
    assert (report["imported"], report["created_species"], report["created_trips"]) == (2, 0, 1)
    assert [error["row"] for error in report["failures"]] == [4, 6, 8, 10]
    for error, field in zip(report["failures"], ["observed_at", "count", "latitude", "longitude"]):
        assert field in error["reason"]
    trip = client.get("/api/trips").json()["items"][0]
    assert (trip["title"], trip["date"], trip["location_name"], trip["observation_count"]) == (
        "晨游", "2026-12-03", "公园", 2,
    )
    assert client.get("/api/photos").json()["total"] == 0


def test_csv_import_rejects_oversized_file(client, monkeypatch):
    monkeypatch.setattr(data_transfer, "MAX_CSV_BYTES", 64)
    row = ["新鸟", "New bird", "Avis nova", "2026-12-03", "公园", "", "", "1", "", "", ""]
    response = client.post("/api/import/observations.csv", files=csv_upload(row))
    assert response.status_code == 413
    assert "10 MB" in response.json()["detail"]
    assert client.get("/api/observations").json()["items"] == []


def test_csv_import_creates_unknown_species_once(client):
    row = ["新鸟", "New bird", "Avis nova", "2026-12-03", "公园", "", "", "1", "", "", ""]
    response = client.post("/api/import/observations.csv", files=csv_upload(row, row))
    assert response.json() == {
        "imported": 2, "failures": [], "created_species": 1, "created_trips": 0,
        "default_species_group": "bird", "skipped_duplicates": 0,
    }
    species = client.get("/api/species", params={"q": "Avis nova"}).json()[0]
    assert (species["name_zh"], species["name_en"], species["group"], species["is_custom"]) == (
        "新鸟", "New bird", "bird", True,
    )


@pytest.mark.parametrize("format", ["json", "zip"])
def test_backup_round_trip_remaps_ids_and_recovers_photos(client, observation_data, tmp_path, format):
    custom = client.post("/api/species", json={
        "name_zh": "测试蝶", "name_en": "Test butterfly", "scientific_name": "Testus alba",
        "group": "insect", "name_ja": "テスト", "notes": "自定义备注",
    }).json()
    trip = client.post("/api/trips", json={
        "title": "巡访", "date": "2026-12-03", "location_name": "公园", "notes": "出行备注",
    }).json()
    original = client.post("/api/observations", json={
        **observation_data, "species_id": custom["id"], "trip_id": trip["id"],
    }).json()
    assert client.post(
        f"/api/observations/{original['id']}/photos",
        files={"files": ("bird.png", image_bytes(), "image/png")},
        data={"caption": "翅膀"},
    ).status_code == 201
    response = client.get("/api/export/backup.json")
    assert response.headers["content-disposition"] == 'attachment; filename="backup.json"'
    backup = response.json()
    assert backup["observations"][0]["observed_at"] == original["observed_at"]
    photo = backup["photos"][0]
    assert set(photo) == {"id", "observation_id", "file_path", "thumb_path", "caption"}
    assert photo["caption"] == "翅膀"

    if format == "zip":
        response = client.get("/api/export/backup.zip")
        assert response.status_code == 200
        assert response.headers["content-disposition"] == 'attachment; filename="backup.zip"'
        assert response.headers["content-type"] == "application/zip"
        with ZipFile(BytesIO(response.content)) as archive:
            assert set(archive.namelist()) == {
                "backup.json", f"uploads/{photo['file_path']}", f"uploads/{photo['thumb_path']}",
            }
            assert json.loads(archive.read("backup.json")) == backup
            for path in (photo["file_path"], photo["thumb_path"]):
                assert archive.read(f"uploads/{path}") == (tmp_path / "uploads" / path).read_bytes()

    target_engine = make_engine(f"sqlite:///{tmp_path / 'target.db'}")
    upload_dir = tmp_path / "restored"
    try:
        with TestClient(create_app(target_engine, tmp_path, upload_dir)) as target:
            target.post("/api/species", json={
                "name_zh": "另一种", "name_en": "Other", "scientific_name": "Testus altera", "group": "bird",
            })
            target.post("/api/trips", json={"title": "另一出行", "date": "2026-12-03"})
            target.post("/api/observations", json=observation_data)

            def restore():
                result = target.post(f"/api/import/backup.{format}", files={"file": (f"backup.{format}", response.content)})
                assert result.status_code == 200, result.text
                return result.json()

            report = restore()
            assert report["species"] == {"restored": 1, "duplicates": len(backup["species"]) - 1}
            assert report["observations"] == report["trips"] == {"restored": 1, "duplicates": 0}
            if format == "json":
                assert report["photos"] == {"restored": 0, "duplicates": 0}
                assert report["skipped_photos"] == [{
                    "id": photo["id"], "reason": "原图或缩略图缺失，或路径无效",
                }]
                copytree(tmp_path / "uploads", upload_dir, dirs_exist_ok=True)
                report = restore()
                assert report["observations"] == report["trips"] == {"restored": 0, "duplicates": 1}

            assert report["photos"] == {"restored": 1, "duplicates": 0}
            assert report["skipped_photos"] == []
            assert restore()["photos"] == {"restored": 0, "duplicates": 1}

            restored = target.get("/api/export/backup.json").json()
            new_species = next(item for item in restored["species"] if item["name_zh"] == custom["name_zh"])
            new_trip = next(item for item in restored["trips"] if item["title"] == trip["title"])
            new_observation = next(item for item in restored["observations"] if item["species_id"] == new_species["id"])
            assert new_observation["id"] != original["id"]
            assert new_species == {**backup["species"][-1], "id": new_species["id"]}
            assert new_trip == {**trip, "id": new_trip["id"]}
            assert new_observation == {
                **backup["observations"][0], "id": new_observation["id"],
                "species_id": new_species["id"], "trip_id": new_trip["id"],
            }
            assert restored["photos"] == [{**photo, "observation_id": new_observation["id"]}]
            photos = target.get(f"/api/observations/{new_observation['id']}/photos").json()
            assert len(photos) == 1
            for key, url_key in (("file_path", "file_url"), ("thumb_path", "thumb_url")):
                path = photo[key]
                downloaded = target.get(photos[0][url_key])
                assert downloaded.status_code == 200
                assert downloaded.content == (upload_dir / path).read_bytes() == (tmp_path / "uploads" / path).read_bytes()
    finally:
        target_engine.dispose()


def test_heic_upload_stores_jpeg_and_webp(client, observation_data):
    sample = BytesIO()
    from_pillow(Image.new("RGB", (640, 320), "#2f5d3a")).save(sample)
    observation = client.post("/api/observations", json=observation_data).json()
    response = client.post(
        f"/api/observations/{observation['id']}/photos",
        files={"files": ("iphone.heic", sample.getvalue(), "image/heic")},
    )
    assert response.status_code == 201, response.text
    photo = response.json()[0]
    for field, extension, format, size in (
        ("file_url", ".jpg", "JPEG", (640, 320)),
        ("thumb_url", ".webp", "WEBP", (400, 200)),
    ):
        assert photo[field].endswith(extension)
        download = client.get(photo[field])
        assert download.status_code == 200
        with Image.open(BytesIO(download.content)) as image:
            image.load()
            assert (image.format, image.size) == (format, size)


def test_observation_group_and_inclusive_tokyo_dates(client, observation_data):
    insect = client.get("/api/species", params={"group": "insect", "limit": 1}).json()[0]
    ids = []
    for changes in [
        {"observed_at": "2026-12-02T14:59:59.999999Z"},
        {"observed_at": "2026-12-02T15:00:00Z"},
        {"observed_at": "2026-12-03T14:59:59.999999Z"},
        {"observed_at": "2026-12-03T15:00:00Z"},
        {"species_id": insect["id"]},
        {"location_name": "代代木公园"},
        {"notes": None},
    ]:
        result = client.post("/api/observations", json={**observation_data, **changes})
        assert result.status_code == 201
        ids.append(result.json()["id"])

    url = "/api/observations"
    filters = {"q": "池边", "location": "上野", "group": "bird",
               "date_from": "2026-12-03", "date_to": "2026-12-03", "page_size": 1}
    for page, expected in [(1, ids[2]), (2, ids[1])]:
        result = client.get(url, params={**filters, "page": page}).json()
        assert result["total"] == 2
        assert [item["id"] for item in result["items"]] == [expected]
    for bound in ("date_from", "date_to"):
        one_sided = {key: value for key, value in filters.items() if key != bound}
        assert client.get(url, params=one_sided).json()["total"] == 3
    assert client.get(url, params={"group": "insect"}).json()["total"] == 1
    assert client.get(url, params={"date_from": "2026-02-30"}).status_code == 422
    invalid = client.get(url, params={**filters, "date_to": "2026-12-02"})
    assert invalid.status_code == 422
    assert invalid.json()["detail"] == "结束日期不能早于开始日期"


def test_observation_duplicates_use_tokyo_day_species_and_trimmed_location(client, observation_data):
    species_id = client.get("/api/species", params={"q": "苍鹭"}).json()[0]["id"]

    def create(**overrides):
        response = client.post("/api/observations", json={
            **observation_data, "location_name": "Ueno 公园", **overrides,
        })
        assert response.status_code == 201
        return response.json()

    first = create(observed_at="2026-12-02T15:00:00Z")
    last = create(observed_at="2026-12-03T14:59:59.999999Z", count=5)
    create(observed_at="2026-12-02T14:59:59.999999Z")
    create(observed_at="2026-12-03T15:00:00Z")
    create(location_name="Ueno 公园北门")
    create(species_id=species_id)

    response = client.get("/api/observations/duplicates", params={
        "species_id": observation_data["species_id"],
        "observed_at": "2026-12-03T12:00:00Z",
        "location_name": "\t UENO 公园　",
    })
    assert response.status_code == 200
    fields = ("id", "observed_at", "location_name", "count")
    assert response.json() == [{key: item[key] for key in fields} for item in (last, first)]


def test_observation_duplicate_check_excludes_edited_record(client, observation_data):
    record = client.post("/api/observations", json=observation_data).json()
    params = {key: record[key] for key in ("species_id", "observed_at", "location_name")}
    params["observation_id"] = record["id"]
    url = "/api/observations/duplicates"
    response = client.get(url, params=params)
    assert response.status_code == 200
    assert response.json() == []

    other = client.post("/api/observations", json=observation_data).json()
    assert [item["id"] for item in client.get(url, params=params).json()] == [other["id"]]


def test_locations_empty(client):
    response = client.get("/api/locations")
    assert response.status_code == 200
    assert response.json() == []


def test_locations_group_trimmed_names_and_rank_by_count_then_recency(client, engine, observation_data):
    with Session(engine) as db:
        db.add_all([
            Observation(
                species_id=observation_data["species_id"],
                observed_at=datetime(2026, 12, day),
                location_name=name,
                count=15,
            )
            for name, day in [
                ("上野公园", 1), (" \t上野公园\u3000", 2), ("代代木公园", 3), ("庭院", 4),
                ("\t ", 5),
            ]
        ])
        db.commit()
    expected = [
        {"location_name": "上野公园", "observation_count": 2},
        {"location_name": "庭院", "observation_count": 1},
        {"location_name": "代代木公园", "observation_count": 1},
    ]
    assert client.get("/api/locations").json() == expected
    assert client.get("/api/locations", params={"limit": 1}).json() == expected[:1]


def test_locations_matches_literal_substrings(client, observation_data):
    for name in ["Ueno Park", "上野公园", "观景台 100%"]:
        assert client.post("/api/observations", json={**observation_data, "location_name": name}).status_code == 201

    for keyword, name in [(" eno ", "Ueno Park"), ("野公", "上野公园"), ("%", "观景台 100%")]:
        response = client.get("/api/locations", params={"q": keyword})
        assert response.status_code == 200
        assert response.json() == [{"location_name": name, "observation_count": 1}]


def test_year_report_counts_and_rankings(client, observation_data, stats_clock):
    bird = observation_data["species_id"]
    insects = [row["id"] for row in client.get("/api/species", params={"group": "insect"}).json()]
    rows = [
        (bird, "2024-12-10", "往年地点"),
        (bird, "2026-02-01", "公园"),
        (bird, "2026-05-20", "公园"),
        *((species_id, "2026-02-10", f"地点 {index:02d}") for index, species_id in enumerate(insects)),
        (insects[0], "2027-01-01", "来年地点"),
    ]
    for species_id, date, location in rows:
        assert client.post("/api/observations", json={
            **observation_data, "species_id": species_id, "location_name": location,
            "observed_at": f"{date}T08:00:00+09:00",
        }).status_code == 201

    response = client.get("/api/reports/year")
    assert response.status_code == 200
    report = response.json()
    assert report["year"] == 2026
    assert report["total_observations"] == 13
    assert report["species_count"] == 11
    assert report["location_count"] == 12
    assert [row["observation_count"] for row in report["monthly"]] == [0, 12, 0, 0, 1, *([0] * 7)]
    assert report["groups"] == [
        {"group": "insect", "observation_count": 11, "species_count": 11},
        {"group": "bird", "observation_count": 2, "species_count": 1},
    ]
    assert [(row["id"], row["observation_count"]) for row in report["top_species"]] == [
        (bird, 2), *((species_id, 1) for species_id in sorted(insects)[:9]),
    ]
    assert report["top_locations"] == [
        {"location_name": "公园", "observation_count": 2},
        *({"location_name": f"地点 {index:02d}", "observation_count": 1} for index in range(9)),
    ]
    assert [(row["id"], row["first_observed_date"]) for row in report["new_species"]] == [
        (species_id, "2026-02-10") for species_id in sorted(insects)
    ]
    assert report["first_observation_date"] == "2026-02-01"
    assert report["last_observation_date"] == "2026-05-20"
    assert client.get("/api/reports/years").json() == [2027, 2026, 2024]


def test_year_report_empty(client, stats_clock):
    response = client.get("/api/reports/year", params={"year": 2024})
    assert response.status_code == 200
    assert response.json() == {
        "year": 2024,
        "total_observations": 0,
        "species_count": 0,
        "location_count": 0,
        "monthly": [{"month": f"2024-{month:02d}", "observation_count": 0} for month in range(1, 13)],
        "groups": [],
        "top_species": [],
        "top_locations": [],
        "new_species": [],
        "first_observation_date": None,
        "last_observation_date": None,
    }
    assert client.get("/api/reports/years").json() == [2026]


@pytest.mark.parametrize("year", ["1999", "2101", "abc", "2026.5", ""])
def test_year_report_invalid_year(client, year):
    assert client.get("/api/reports/year", params={"year": year}).status_code == 422


def test_year_report_tokyo_boundary(client, observation_data, stats_clock):
    insect = client.get("/api/species", params={"group": "insect"}).json()[0]["id"]
    for species_id, timestamp in [
        (observation_data["species_id"], "2024-12-31T14:59:59.999999Z"),
        (insect, "2024-12-31T15:00:00Z"),
        (insect, "2024-12-31T23:00:00Z"),
        (insect, "2025-01-01T08:00:00+09:00"),
    ]:
        assert client.post("/api/observations", json={
            **observation_data, "species_id": species_id, "observed_at": timestamp,
        }).status_code == 201

    previous = client.get("/api/reports/year?year=2024").json()
    current = client.get("/api/reports/year?year=2025").json()
    assert previous["total_observations"] == previous["monthly"][-1]["observation_count"] == 1
    assert previous["last_observation_date"] == "2024-12-31"
    assert current["total_observations"] == current["monthly"][0]["observation_count"] == 3
    assert current["first_observation_date"] == current["last_observation_date"] == "2025-01-01"
    assert current["species_count"] == 1
    assert current["new_species"][0]["first_observed_date"] == "2025-01-01"
    assert client.get("/api/reports/years").json() == [2026, 2025, 2024]


@pytest.fixture
def restore_target(tmp_path):
    upload_dir = tmp_path / "restored"
    database = make_engine(f"sqlite:///{tmp_path / 'target.db'}")
    try:
        with TestClient(create_app(database, tmp_path, upload_dir)) as target:
            yield target, upload_dir
    finally:
        database.dispose()


def import_backup(client, payload, format="json"):
    name = f"backup.{format}"
    return client.post(f"/api/import/{name}", files={"file": (name, payload)})


@pytest.fixture
def backup_with_observation(client, observation_data):
    response = client.post("/api/observations", json=observation_data)
    assert response.status_code == 201, response.text
    return client.get("/api/export/backup.json").json()


@pytest.fixture
def photo_backup_zip(client, backup_with_observation):
    observation_id = backup_with_observation["observations"][0]["id"]
    response = client.post(
        f"/api/observations/{observation_id}/photos",
        files={"files": ("bird.png", image_bytes(), "image/png")},
    )
    assert response.status_code == 201, response.text
    response = client.get("/api/export/backup.zip")
    assert response.status_code == 200, response.text
    return response.content


@pytest.fixture
def photo_backup(photo_backup_zip):
    with ZipFile(BytesIO(photo_backup_zip)) as archive:
        return json.loads(archive.read("backup.json"))


def rewrite_photo_zip(content, backup, *, omit=(), renamed=None):
    output = BytesIO()
    renamed = renamed or {}
    with ZipFile(BytesIO(content)) as source, ZipFile(output, "w") as archive:
        archive.writestr("backup.json", json.dumps(backup))
        for name in source.namelist():
            if name != "backup.json" and name not in omit:
                archive.writestr(renamed.get(name, name), source.read(name))
    return output.getvalue()


@pytest.mark.parametrize("different_notes", [True, False], ids=["different-notes", "exact-duplicates"])
def test_zip_restore_only_deduplicates_identical_observations(
    backup_with_observation, restore_target, different_notes,
):
    target, _ = restore_target
    original, = backup_with_observation["observations"]
    second = {**original, "id": original["id"] + 1}
    if different_notes:
        second["notes"] = "另一条备注"
    backup_with_observation["observations"].append(second)
    payload = BytesIO()
    with ZipFile(payload, "w") as archive:
        archive.writestr("backup.json", json.dumps(backup_with_observation))

    expected_notes = [original["notes"], second["notes"]] if different_notes else [original["notes"]]
    response = import_backup(target, payload.getvalue(), "zip")
    assert response.status_code == 200, response.text
    assert response.json()["observations"] == {
        "restored": len(expected_notes), "duplicates": 2 - len(expected_notes),
    }
    observations = target.get("/api/export/backup.json").json()["observations"]
    assert [item["notes"] for item in observations] == expected_notes


def test_zip_restore_preserves_observations_that_only_differ_in_photos(
    client, observation_data, photo_backup_zip, restore_target,
):
    target, _ = restore_target
    second = client.post("/api/observations", json=observation_data).json()
    response = client.post(
        f"/api/observations/{second['id']}/photos",
        files={"files": ("other.png", image_bytes(size=(300, 300)), "image/png")},
    )
    assert response.status_code == 201
    payload = client.get("/api/export/backup.zip").content

    response = import_backup(target, payload, "zip")
    assert response.status_code == 200, response.text
    report = response.json()
    assert report["observations"] == report["photos"] == {"restored": 2, "duplicates": 0}
    restored = target.get("/api/export/backup.json").json()
    assert Counter(photo["observation_id"] for photo in restored["photos"]) == {
        item["id"]: 1 for item in restored["observations"]
    }
    response = import_backup(target, payload, "zip")
    assert response.status_code == 200, response.text
    report = response.json()
    assert report["observations"] == report["photos"] == {"restored": 0, "duplicates": 2}


def test_backup_rejects_invalid_json(client):
    response = import_backup(client, b"not json at all")
    assert response.status_code == 400, response.text
    assert "备份格式无效" in response.json()["detail"]


def test_backup_ignores_unknown_version_field(backup_with_observation, restore_target):
    target, _ = restore_target
    backup = backup_with_observation
    assert "version" not in backup
    backup["version"] = 999
    response = import_backup(target, json.dumps(backup))
    assert response.status_code == 200, response.text
    assert response.json()["species"] == {"restored": 0, "duplicates": len(backup["species"])}
    assert response.json()["observations"] == {"restored": 1, "duplicates": 0}


def test_backup_rejects_duplicate_record_ids(client, backup_with_observation):
    backup = backup_with_observation
    backup["species"].append(backup["species"][0].copy())
    response = import_backup(client, json.dumps(backup))
    assert response.status_code == 400, response.text
    assert "重复的记录编号" in response.json()["detail"]


def test_backup_rejects_observation_referencing_missing_species(client, backup_with_observation):
    backup = backup_with_observation
    backup["observations"][0]["species_id"] = max(item["id"] for item in backup["species"]) + 1
    response = import_backup(client, json.dumps(backup))
    assert response.status_code == 400, response.text
    assert "不存在的物种或出行" in response.json()["detail"]


def test_backup_rejects_photo_referencing_missing_observation(client, photo_backup):
    photo_backup["observations"].clear()
    response = import_backup(client, json.dumps(photo_backup))
    assert response.status_code == 400, response.text
    assert "不存在的观察" in response.json()["detail"]


def test_backup_rejects_observation_count_overflow(client, backup_with_observation):
    backup = backup_with_observation
    backup["observations"][0]["count"] = 2**63
    response = import_backup(client, json.dumps(backup))
    assert response.status_code == 400, response.text
    assert "超出整数范围" in response.json()["detail"]


def test_zip_backup_rejects_missing_backup_json(client):
    output = BytesIO()
    with ZipFile(output, "w") as archive:
        archive.writestr("other.txt", "hello")
    response = import_backup(client, output.getvalue(), "zip")
    assert response.status_code == 400, response.text
    assert response.json()["detail"] == "ZIP 备份损坏或缺少 backup.json"


def test_zip_backup_rejects_corrupt_bytes(client):
    response = import_backup(client, b"PK\x03\x04 truncated garbage", "zip")
    assert response.status_code == 400, response.text


def test_zip_backup_rejects_truncated_archive(client, photo_backup_zip):
    response = import_backup(client, photo_backup_zip[:40], "zip")
    assert response.status_code == 400, response.text


def test_zip_backup_skips_missing_thumbnail_and_removes_partial_file(
    photo_backup_zip, photo_backup, restore_target,
):
    target, upload_dir = restore_target
    photo = photo_backup["photos"][0]
    payload = rewrite_photo_zip(photo_backup_zip, photo_backup, omit={f"uploads/{photo['thumb_path']}"})
    response = import_backup(target, payload, "zip")
    assert response.status_code == 200, response.text
    assert response.json()["photos"] == {"restored": 0, "duplicates": 0}
    assert response.json()["skipped_photos"] == [
        {"id": photo["id"], "reason": "ZIP 中缺少原图或缩略图"},
    ]
    assert not any(path.is_file() for path in upload_dir.rglob("*"))


@pytest.mark.parametrize(("format", "reason"), [
    ("zip", "照片路径无效"),
    ("json", "原图或缩略图缺失，或路径无效"),
])
def test_backup_skips_photo_path_traversal(photo_backup_zip, photo_backup, restore_target, format, reason):
    target, upload_dir = restore_target
    photo = photo_backup["photos"][0]
    renamed = {
        f"uploads/{photo['file_path']}": "uploads/../evil.jpg",
        f"uploads/{photo['thumb_path']}": "uploads/../evil.webp",
    }
    photo.update(file_path="../evil.jpg", thumb_path="../evil.webp")
    payload = (
        rewrite_photo_zip(photo_backup_zip, photo_backup, renamed=renamed)
        if format == "zip" else json.dumps(photo_backup)
    )
    response = import_backup(target, payload, format)
    assert response.status_code == 200, response.text
    assert response.json()["skipped_photos"] == [{"id": photo["id"], "reason": reason}]
    assert not list(upload_dir.parent.rglob("evil.*"))


def test_zip_backup_skips_invalid_photo_extension(photo_backup_zip, photo_backup, restore_target):
    target, _ = restore_target
    photo = photo_backup["photos"][0]
    photo["file_path"] = "bird.gif"
    payload = rewrite_photo_zip(photo_backup_zip, photo_backup)
    response = import_backup(target, payload, "zip")
    assert response.status_code == 200, response.text
    assert response.json()["skipped_photos"] == [
        {"id": photo["id"], "reason": "照片文件扩展名无效"},
    ]


def test_zip_backup_skips_photo_path_shared_by_different_observations(
    photo_backup_zip, photo_backup, restore_target,
):
    target, _ = restore_target
    observation = photo_backup["observations"][0]
    second_observation_id = observation["id"] + 1
    photo_backup["observations"].append({
        **observation, "id": second_observation_id, "location_name": "另一处公园",
    })
    photo = photo_backup["photos"][0]
    second_photo_id = photo["id"] + 1
    photo_backup["photos"].append({
        **photo, "id": second_photo_id, "observation_id": second_observation_id,
    })
    payload = rewrite_photo_zip(photo_backup_zip, photo_backup)
    response = import_backup(target, payload, "zip")
    assert response.status_code == 200, response.text
    assert response.json()["observations"] == {"restored": 2, "duplicates": 0}
    assert response.json()["photos"] == {"restored": 1, "duplicates": 0}
    assert response.json()["skipped_photos"] == [
        {"id": second_photo_id, "reason": "照片文件已关联其他观察"},
    ]


def test_zip_backup_skips_photo_with_identical_original_and_thumbnail_paths(
    photo_backup_zip, photo_backup, restore_target,
):
    target, _ = restore_target
    photo = photo_backup["photos"][0]
    photo["thumb_path"] = photo["file_path"]
    payload = rewrite_photo_zip(photo_backup_zip, photo_backup)
    response = import_backup(target, payload, "zip")
    assert response.status_code == 200, response.text
    assert response.json()["skipped_photos"] == [
        {"id": photo["id"], "reason": "原图或缩略图路径冲突"},
    ]


@pytest.fixture
def valid_csv_row():
    return ["麻雀", "", "Passer montanus", "2026-12-03T03:00:00Z", "公园", "", "", "1", "", "", ""]


@pytest.mark.parametrize(("form", "imported", "skipped"), [
    ({}, 2, 0),
    ({"skip_duplicates": "false"}, 2, 0),
    ({"skip_duplicates": "true"}, 0, 2),
])
def test_csv_reimport_dedupe_is_optional(client, valid_csv_row, form, imported, skipped):
    other_row = valid_csv_row.copy()
    other_row[CSV_HEADER.index("trip_title")] = "晨间巡访"
    invalid_row = valid_csv_row.copy()
    invalid_row[CSV_HEADER.index("count")] = "0"
    upload = csv_upload(valid_csv_row, other_row, invalid_row)
    url = "/api/import/observations.csv"

    first = client.post(url, files=upload)
    assert first.status_code == 200, first.text
    assert first.json()["imported"] == 2
    response = client.post(url, files=upload, data=form)
    assert response.status_code == 200, response.text
    report = response.json()
    assert (report["imported"], report["skipped_duplicates"]) == (imported, skipped)
    assert [failure["row"] for failure in report["failures"]] == [4]
    assert len(client.get("/api/observations").json()["items"]) == 2 + imported


def test_csv_dedupe_keeps_different_notes_and_counts(client, valid_csv_row):
    equivalent = valid_csv_row.copy()
    equivalent[CSV_HEADER.index("observed_at")] = "2026-12-03T12:00:00+09:00"
    different_notes = valid_csv_row.copy()
    different_notes[CSV_HEADER.index("notes")] = "池边"
    different_count = valid_csv_row.copy()
    different_count[CSV_HEADER.index("count")] = "2"

    response = client.post(
        "/api/import/observations.csv", data={"skip_duplicates": "true"},
        files=csv_upload(valid_csv_row, equivalent, different_notes, different_count),
    )
    assert response.status_code == 200, response.text
    report = response.json()
    assert (report["imported"], report["skipped_duplicates"], report["failures"]) == (3, 1, [])
    items = client.get("/api/observations").json()["items"]
    assert {(item["count"], item["notes"]) for item in items} == {(1, None), (1, "池边"), (2, None)}


def test_csv_dedupe_distinguishes_observations_with_photos(client, valid_csv_row):
    url = "/api/import/observations.csv"
    upload = csv_upload(valid_csv_row)
    first = client.post(url, files=upload)
    assert first.status_code == 200, first.text
    observation, = client.get("/api/observations").json()["items"]
    photo = client.post(f"/api/observations/{observation['id']}/photos", files={
        "files": ("bird.png", image_bytes(), "image/png"),
    })
    assert photo.status_code == 201, photo.text

    valid_csv_row[CSV_HEADER.index("photo_count")] = "1"
    upload = csv_upload(valid_csv_row)
    for imported, skipped in [(1, 0), (0, 1)]:
        response = client.post(url, files=upload, data={"skip_duplicates": "true"})
        assert response.status_code == 200, response.text
        report = response.json()
        assert (report["imported"], report["skipped_duplicates"]) == (imported, skipped)


def test_csv_import_rejects_non_utf8(client):
    response = client.post("/api/import/observations.csv", files={
        "file": ("observations.csv", b"\xff\xfe\x00bad", "text/csv"),
    })
    assert response.status_code == 400, response.text
    assert response.json()["detail"] == "CSV 文件必须使用 UTF-8 编码"


def test_csv_import_rejects_incorrect_header(client):
    content = "name_zh,observed_at\n麻雀,2026-12-03\n"
    response = client.post("/api/import/observations.csv", files={
        "file": ("observations.csv", content.encode(), "text/csv"),
    })
    assert response.status_code == 400, response.text
    assert "表头" in response.json()["detail"]


def test_csv_import_continues_after_malformed_quoted_field(client, valid_csv_row):
    good = ",".join(valid_csv_row)
    bad = ",".join(['"麻雀"x', *valid_csv_row[1:]])
    content = "\n".join([",".join(CSV_HEADER), bad, good]) + "\n"
    response = client.post("/api/import/observations.csv", files={
        "file": ("observations.csv", content.encode(), "text/csv"),
    })
    assert response.status_code == 200, response.text
    report = response.json()
    assert report["imported"] == 1
    failure, = report["failures"]
    assert failure["row"] == 2
    assert "CSV 格式错误" in failure["reason"]
    assert "',' expected after '\"'" in failure["reason"]
    assert client.get("/api/observations").json()["total"] == 1


def test_csv_import_reports_wrong_column_count(client, valid_csv_row):
    response = client.post("/api/import/observations.csv", files=csv_upload(valid_csv_row[:-1]))
    assert response.status_code == 200, response.text
    assert response.json()["imported"] == 0
    assert response.json()["failures"] == [{"row": 2, "reason": "列数与表头不一致"}]


def test_csv_import_reports_missing_species_names(client, valid_csv_row):
    row = ["", "", "", *valid_csv_row[3:]]
    response = client.post("/api/import/observations.csv", files=csv_upload(row))
    assert response.status_code == 200, response.text
    assert response.json()["imported"] == 0
    assert response.json()["failures"] == [
        {"row": 2, "reason": "name_zh 和 scientific_name 至少填写一项"},
    ]


def test_csv_import_reports_counts_outside_positive_int64_range(client, valid_csv_row):
    rows = [[*valid_csv_row[:7], count, *valid_csv_row[8:]] for count in ("0", "-1", str(2**63))]
    response = client.post("/api/import/observations.csv", files=csv_upload(*rows))
    assert response.status_code == 200, response.text
    report = response.json()
    assert report["imported"] == 0
    assert [failure["row"] for failure in report["failures"]] == [2, 3, 4]
    assert all("count 必须是" in failure["reason"] for failure in report["failures"])


@pytest.mark.parametrize("mode,color", [("P", 1), ("LA", (30, 128))], ids=["P1", "P2"])
def test_transparent_png_upload_creates_webp_thumbnail(client, observation_data, mode, color):
    observation = client.post("/api/observations", json=observation_data)
    assert observation.status_code == 201, observation.text
    with Image.new(mode, (800, 200), color) as image, BytesIO() as buffer:
        if mode == "P":
            image.putpalette([0, 0, 0, 0, 128, 0])
            image.paste(0, (0, 0, 400, 200))
            image.info["transparency"] = 0
        image.save(buffer, format="PNG")
        original = buffer.getvalue()

    response = client.post(
        f"/api/observations/{observation.json()['id']}/photos",
        files={"files": (f"{mode}.png", original, "image/png")},
    )
    assert response.status_code == 201, response.text
    photo, = response.json()
    thumbnail = client.get(photo["thumb_url"])
    assert thumbnail.status_code == 200
    assert thumbnail.content[:4] == b"RIFF"
    assert thumbnail.content[8:12] == b"WEBP"
    with Image.open(BytesIO(thumbnail.content)) as image:
        image.load()
        assert image.format == "WEBP"
        assert max(image.size) <= 400
        assert image.mode == "RGBA"


@pytest.mark.parametrize(("prefix", "suffix"), [
    pytest.param(b"DIFFERENT-", b"", id="P3-different-content"),
    pytest.param(b"", b"-EXTRA", id="P3-trailing-bytes"),
    pytest.param(b"", b"", id="P4-identical-content"),
])
def test_zip_backup_handles_orphan_photo_files(photo_backup_zip, photo_backup, restore_target, prefix, suffix):
    target, upload_dir = restore_target
    photo, = photo_backup["photos"]
    matching = not (prefix or suffix)
    before = {}
    with ZipFile(BytesIO(photo_backup_zip)) as archive:
        for path in (photo["file_path"], photo["thumb_path"]):
            content = archive.read(f"uploads/{path}")
            destination = upload_dir / path
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(prefix + content + suffix)
            before[destination] = destination.read_bytes(), destination.stat()

    response = import_backup(target, photo_backup_zip, "zip")
    assert response.status_code == 200, response.text
    report = response.json()
    assert report["photos"] == {"restored": int(matching), "duplicates": 0}
    assert report["skipped_photos"] == ([] if matching else [
        {"id": photo["id"], "reason": "照片文件与现有文件冲突"},
    ])
    for path, (content, previous_stat) in before.items():
        assert path.read_bytes() == content
        current_stat = path.stat()
        assert current_stat.st_ino == previous_stat.st_ino
        assert current_stat.st_mtime_ns == previous_stat.st_mtime_ns


def test_csv_import_rejects_unclosed_quote_in_header(client, valid_csv_row):
    content = '"' + ",".join(CSV_HEADER) + "\n" + ",".join(valid_csv_row) + "\n"
    response = client.post("/api/import/observations.csv", files={
        "file": ("observations.csv", content.encode("utf-8"), "text/csv"),
    })
    assert response.status_code == 400, response.text
    assert "CSV 表头格式错误" in response.json()["detail"]


def test_csv_import_skips_blank_line(client, valid_csv_row):
    other_row = valid_csv_row.copy()
    other_row[CSV_HEADER.index("location_name")] = "另一公园"
    response = client.post("/api/import/observations.csv", files=csv_upload(valid_csv_row, [], other_row))
    assert response.status_code == 200, response.text
    assert response.json()["imported"] == 2
    assert response.json()["failures"] == []


def test_csv_import_reuses_existing_trip(client, valid_csv_row):
    trip = client.post("/api/trips", json={
        "title": "晨间巡访", "date": "2026-12-03", "location_name": "公园",
    })
    assert trip.status_code == 201, trip.text
    valid_csv_row[CSV_HEADER.index("trip_title")] = trip.json()["title"]
    response = client.post("/api/import/observations.csv", files=csv_upload(valid_csv_row))
    assert response.status_code == 200, response.text
    assert response.json()["created_trips"] == 0
    observation, = client.get("/api/observations").json()["items"]
    assert observation["trip_id"] == trip.json()["id"]


def test_photo_upload_rejects_more_captions_than_files(client, observation_data):
    observation = client.post("/api/observations", json=observation_data)
    assert observation.status_code == 201, observation.text
    url = f"/api/observations/{observation.json()['id']}/photos"
    response = client.post(
        url, files={"files": ("a.png", image_bytes(), "image/png")}, data={"caption": ["一", "二"]},
    )
    assert response.status_code == 400, response.text
    assert response.json()["detail"] == "照片说明数量不能超过照片数量"
    assert client.get(url).json() == []


def test_observation_duplicate_check_with_blank_location(client, observation_data):
    observation = client.post("/api/observations", json=observation_data)
    assert observation.status_code == 201, observation.text
    response = client.get("/api/observations/duplicates", params={
        "species_id": observation_data["species_id"],
        "observed_at": observation_data["observed_at"],
        "location_name": "   ",
    })
    assert response.status_code == 200, response.text
    assert response.json() == []


def test_observation_duplicate_check_rejects_date_overflow(client, observation_data):
    response = client.get("/api/observations/duplicates", params={
        "species_id": observation_data["species_id"],
        "observed_at": "9999-12-31T23:59:59.999999Z",
        "location_name": observation_data["location_name"],
    })
    assert response.status_code == 422, response.text
    assert response.json()["detail"] == "日期超出支持范围"


@pytest.fixture
def built_frontend_client(engine, tmp_path):
    if not (DIST_DIR / "index.html").is_file():
        pytest.skip("Build frontend/dist with npm run build to run these integration tests")
    with TestClient(create_app(engine, DIST_DIR, tmp_path / "uploads")) as client:
        yield client


def test_built_frontend_redirects_legacy_favicon(built_frontend_client):
    response = built_frontend_client.get("/favicon.ico", follow_redirects=False)
    assert response.status_code == 307
    assert response.headers["location"] == "/favicon.svg"
    assert built_frontend_client.get("/favicon.svg").status_code == 200


def test_built_frontend_only_falls_back_for_html_navigation(built_frontend_client):
    for path in ("/api/does-not-exist", "/observations"):
        response = built_frontend_client.get(path, headers={"Accept": "application/json"})
        assert response.status_code == 404
        assert response.headers["content-type"].split(";")[0] == "application/json"

    response = built_frontend_client.get("/observations", headers={"Accept": "text/html"})
    assert response.status_code == 200
    assert "<!doctype html>" in response.text.lower()


def test_zip_backup_rolls_back_when_second_photo_fails_crc(
    client, observation_data, restore_target,
):
    species = client.post("/api/species", json={
        "name_zh": "备份测试物种", "name_en": "Backup Test Bird",
        "scientific_name": "Avis exemplaris", "group": "bird",
    })
    assert species.status_code == 201, species.text
    observation = client.post("/api/observations", json={
        **observation_data, "species_id": species.json()["id"],
    })
    assert observation.status_code == 201, observation.text
    response = client.post(
        f"/api/observations/{observation.json()['id']}/photos",
        files=[
            ("files", ("first.png", image_bytes(), "image/png")),
            ("files", ("second.png", image_bytes(), "image/png")),
        ],
    )
    assert response.status_code == 201, response.text
    exported = client.get("/api/export/backup.zip")
    assert exported.status_code == 200, exported.text
    with ZipFile(BytesIO(exported.content)) as archive:
        backup = json.loads(archive.read("backup.json"))
    _, second = backup["photos"]

    # The rewrite uses ZIP_STORED. Locate the second original by its local header
    # since its image bytes are identical to the first original.
    payload = bytearray(rewrite_photo_zip(exported.content, backup))
    with ZipFile(BytesIO(payload)) as archive:
        entry = archive.getinfo(f"uploads/{second['file_path']}")
        assert entry.compress_type == ZIP_STORED
    name_length, extra_length = unpack_from("<HH", payload, entry.header_offset + 26)
    payload[entry.header_offset + 30 + name_length + extra_length + 10] ^= 0xFF

    target, upload_dir = restore_target
    response = import_backup(target, bytes(payload), "zip")
    assert response.status_code == 400, response.text
    assert response.json()["detail"] == "ZIP 备份损坏或缺少 backup.json"
    with Session(target.app.state.database_engine) as db:
        assert db.scalar(select(func.count()).select_from(Species)) == 251
        assert db.scalar(select(func.count()).select_from(Observation)) == 0
        assert db.scalar(select(func.count()).select_from(Photo)) == 0
    assert not any(path.is_file() for path in upload_dir.rglob("*"))


def test_zip_backup_skips_photo_path_with_null_byte(photo_backup_zip, photo_backup, restore_target):
    target, upload_dir = restore_target
    photo, = photo_backup["photos"]
    photo["file_path"] = "a\x00b.jpg"
    payload = rewrite_photo_zip(photo_backup_zip, photo_backup)
    response = import_backup(target, payload, "zip")
    assert response.status_code == 200, response.text
    assert response.json()["skipped_photos"] == [{"id": photo["id"], "reason": "照片路径无效"}]
    assert not any(path.is_file() for path in upload_dir.rglob("*"))


def test_zip_backup_skips_photo_when_original_path_is_directory(
    photo_backup_zip, photo_backup, restore_target,
):
    target, upload_dir = restore_target
    photo, = photo_backup["photos"]
    destination = upload_dir / photo["file_path"]
    destination.mkdir(parents=True)

    response = import_backup(target, photo_backup_zip, "zip")
    assert response.status_code == 200, response.text
    assert response.json()["skipped_photos"] == [
        {"id": photo["id"], "reason": "原图或缩略图路径冲突"},
    ]
    assert destination.is_dir()


def test_zip_export_continues_when_photo_disappears_before_open(client, photo_backup, monkeypatch):
    photo, = photo_backup["photos"]
    path = client.app.state.upload_dir.resolve() / photo["file_path"]
    assert path.is_file()
    original_open = Path.open

    def open_with_missing_photo(self, *args, **kwargs):
        if self == path:
            raise FileNotFoundError(self)
        return original_open(self, *args, **kwargs)

    monkeypatch.setattr(Path, "open", open_with_missing_photo)
    response = client.get("/api/export/backup.zip")
    assert response.status_code == 200, response.text
    with ZipFile(BytesIO(response.content)) as archive:
        assert set(archive.namelist()) == {"backup.json", f"uploads/{photo['thumb_path']}"}
        assert archive.testzip() is None


def test_tokyo_now_returns_aware_datetime():
    now = tokyo_now()
    assert isinstance(now, datetime)
    assert now.utcoffset() is not None
    assert now.tzinfo.key == "Asia/Tokyo"


def test_backup_import_rejects_oversized_json(client, monkeypatch):
    monkeypatch.setattr(data_transfer, "MAX_BACKUP_JSON_BYTES", 64)
    response = import_backup(client, b"{" + b" " * 100 + b"}")
    assert response.status_code == 413
    assert "50 MB" in response.json()["detail"]


def test_backup_import_rejects_oversized_zip_json(client, monkeypatch):
    monkeypatch.setattr(data_transfer, "MAX_BACKUP_JSON_BYTES", 64)
    payload = BytesIO()
    with ZipFile(payload, "w") as archive:
        archive.writestr("backup.json", b"{" + b" " * 100 + b"}")
    response = import_backup(client, payload.getvalue(), "zip")
    assert response.status_code == 413
    assert "50 MB" in response.json()["detail"]


def test_backup_import_skips_oversized_photo(photo_backup_zip, restore_target, monkeypatch):
    monkeypatch.setattr(data_transfer, "MAX_BACKUP_PHOTO_BYTES", 64)
    target, upload_dir = restore_target
    response = import_backup(target, photo_backup_zip, "zip")
    assert response.status_code == 200, response.text
    report = response.json()
    assert report["photos"] == {"restored": 0, "duplicates": 0}
    assert len(report["skipped_photos"]) == 1
    assert "10 MB" in report["skipped_photos"][0]["reason"]
    assert not list(upload_dir.rglob("*.png"))
