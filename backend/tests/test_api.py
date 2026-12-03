import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import make_engine
from app.main import create_app
from app.models import Species
from app.seed import import_species


@pytest.fixture
def engine(tmp_path):
    database = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    yield database
    database.dispose()


@pytest.fixture
def client(engine, tmp_path):
    with TestClient(create_app(engine, tmp_path)) as client:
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
    assert created["species"]["scientific_name"] == "Passer montanus"
    assert client.get(url).json() == created
    assert client.get("/api/observations").json()["items"] == [created]

    other = client.get("/api/species", params={"q": "苍鹭"}).json()[0]
    response = client.put(
        url, json={**observation_data, "species_id": other["id"], "count": 5, "latitude": None}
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


@pytest.mark.parametrize("invalid", [
    {"species_id": 999},
    {"trip_id": 999},
    {"count": 0},
    {"longitude": 181},
    {"location_name": " "},
])
def test_observation_validation(client, observation_data, invalid):
    assert client.post("/api/observations", json={**observation_data, **invalid}).status_code == 422


@pytest.mark.parametrize("query", ["麻雀", " TREE SPAR ", "passer mon"])
def test_species_search_and_detail(client, query):
    response = client.get("/api/species", params={"q": query})
    assert response.status_code == 200
    species, = response.json()
    assert species["name_zh"] == "麻雀"
    assert client.get(f"/api/species/{species['id']}").json() == species
    assert client.get("/api/species/999").status_code == 404


def test_seed_is_idempotent(client, engine):
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(Species)) == 20
        assert import_species(db) == 0
        assert db.scalar(select(func.count()).select_from(Species)) == 20


def test_serves_built_frontend_without_masking_api_errors(engine, tmp_path):
    (tmp_path / "index.html").write_text("<main>ObserveNote</main>", encoding="utf-8")
    with TestClient(create_app(engine, tmp_path)) as client:
        for path in ("/", "/observations/1/edit"):
            response = client.get(path, headers={"Accept": "text/html"})
            assert response.status_code == 200
            assert "ObserveNote" in response.text
        for path in ("/api/missing", "/assets/missing.js"):
            assert client.get(path, headers={"Accept": "text/html"}).status_code == 404
