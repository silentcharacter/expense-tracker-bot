"""GET /api/bootstrap: same payloads as the separate endpoints, one transactions read."""

import gzip
import json
from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

import flask
import pytest

import main
from models.category import UserCategory, UserSubcategory
from tests.test_api import _call
from tests.test_trips import FakeStorage, _record, _trip, _user


class CountingStorage(FakeStorage):
    """FakeStorage that records which reads reach the backend."""

    def __init__(self, *args, **kwargs) -> None:
        super().__init__(*args, **kwargs)
        self.reads: list[str] = []

    def get_transactions(self, *args, **kwargs):
        self.reads.append("transactions")
        return super().get_transactions(*args, **kwargs)

    def get_recurring(self, user_id):
        self.reads.append("recurring")
        return super().get_recurring(user_id)


@pytest.fixture
def storage() -> CountingStorage:
    food = UserCategory(
        slug="food", label="Food", budget=300.0,
        subcategories=[UserSubcategory(slug="restaurant", label="Restaurant", budget=300.0)],
    )
    s = CountingStorage(
        records=[
            _record(3, 10.0, id="home"),
            _record(12, 20.0, id="trip", trip_id="tripabcd"),
            _record(28, 5.0, id="future"),
            # 00:30 on Sep 1 in Bangkok, still Aug 31 in UTC.
            _record(1, 7.0, id="edge", timestamp=datetime(2026, 8, 31, 17, 30)),
            _record(1, 40.0, id="aug", timestamp=datetime(2026, 8, 5, 12)),
            _record(1, 90.0, id="aug-late", timestamp=datetime(2026, 8, 30, 12)),
            _record(1, 1.0, id="old-trip", timestamp=datetime(2026, 1, 5), trip_id="tripabcd"),
        ],
        trips=[_trip()],
        categories=[food],
    )
    s.recurring = [{
        "id": "rent", "category": "home", "description": "Rent", "amount_local": 100.0,
        "local_currency": "USD", "day_of_month": 25,
    }]
    return s


@pytest.fixture(autouse=True)
def frozen_clock():
    with patch("utils.timeutil._utc_now", return_value=datetime(2026, 9, 14, 5, tzinfo=timezone.utc)):
        yield


def _registry() -> AsyncMock:
    registry = AsyncMock()
    registry.get_user.return_value = _user(active_trip_id="tripabcd")
    return registry


@pytest.mark.parametrize(
    "offset,since,until", [(0, "2026-09-01", "2026-09-30"), (-1, "2026-08-01", "2026-08-31")]
)
async def test_bootstrap_matches_separate_endpoints(storage, offset, since, until) -> None:
    async def get(path: str, **args):
        body, status = await _call("GET", path, storage, _registry(), args=args)
        assert status == 200
        return body

    body = await get("/api/bootstrap", offset=offset)

    assert body["settings"] == await get("/api/settings")
    assert body["summary"] == await get("/api/summary", period="month", compare="true", offset=offset)
    assert body["budgets"] == await get("/api/budgets", offset=offset)
    assert body["recurring"] == await get("/api/recurring")
    assert body["trips"] == await get("/api/trips")
    expenses = await get("/api/expenses", since=since, until=until)
    assert body["expenses"]["expenses"] == expenses["expenses"]
    assert body["expenses"]["total"] == expenses["total"]


async def test_bootstrap_reads_month_data_once(storage) -> None:
    body, _ = await _call("GET", "/api/bootstrap", storage, _registry())
    assert storage.reads == ["transactions", "recurring"]
    assert {e["id"] for e in body["expenses"]["expenses"]} == {"home", "trip", "future", "edge"}
    # Trip totals still cover expenses outside the loaded months.
    assert body["trips"]["trips"][0]["transaction_count"] == 2


async def test_bootstrap_returns_every_expense_of_the_month(storage) -> None:
    storage.records = {f"r{i}": _record(5, 1.0, id=f"r{i}") for i in range(250)}
    body, _ = await _call("GET", "/api/bootstrap", storage, _registry())
    assert len(body["expenses"]["expenses"]) == 250


@pytest.mark.parametrize("error", [NotImplementedError, RuntimeError])
async def test_bootstrap_survives_trips_failure(storage, error) -> None:
    def fail(user_id):
        raise error("no trips")

    storage.get_trips = fail
    body, status = await _call("GET", "/api/bootstrap", storage, _registry())
    assert status == 200
    assert body["trips"] is None
    assert body["summary"]["transaction_count"] == 3


async def test_bootstrap_requires_auth(storage) -> None:
    _, status = await _call("GET", "/api/bootstrap", storage, _registry(), valid_auth=False)
    assert status == 401


@pytest.mark.parametrize("accept,compressed", [("gzip, br", True), ("identity", False)])
def test_api_response_gzip(accept: str, compressed: bool) -> None:
    app = flask.Flask(__name__)
    payload = {"items": ["кофе"] * 500}
    with app.test_request_context("/api/bootstrap", headers={"Accept-Encoding": accept}):
        with patch("api.routes.handle_api_request", AsyncMock(return_value=(flask.jsonify(payload), 200))):
            response, status = main._handle_api_route(flask.request)
    assert status == 200
    assert response.headers["Access-Control-Allow-Origin"] == "*"
    raw = response.get_data()
    assert (response.headers.get("Content-Encoding") == "gzip") is compressed
    assert int(response.headers["Content-Length"]) == len(raw)
    assert json.loads(gzip.decompress(raw) if compressed else raw) == payload
