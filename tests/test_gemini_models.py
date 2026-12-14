"""Unit tests for Gemini model selection (env override) and fallback model."""

from types import SimpleNamespace
from typing import Any

import pytest
from google.genai import errors

from services import gemini as gemini_module
from services.gemini import GeminiService

_OK = '{"amount": 350, "currency": "THB", "category": "transport", "subcategory": "", "description": "такси"}'


def _overloaded() -> errors.ServerError:
    return errors.ServerError(
        503,
        {"error": {"message": "This model is currently experiencing high demand."}},
        None,
    )


class _FakeModels:
    """Fails with the given error for models in `fail_models`, succeeds otherwise."""

    def __init__(self, fail_models: dict[str, Exception] | None = None) -> None:
        self.fail_models = fail_models or {}
        self.models_called: list[str] = []

    def generate_content(self, **kwargs: Any) -> SimpleNamespace:
        model = kwargs["model"]
        self.models_called.append(model)
        if model in self.fail_models:
            raise self.fail_models[model]
        return SimpleNamespace(text=_OK)


def _service(fake: _FakeModels) -> GeminiService:
    service = GeminiService.__new__(GeminiService)
    service._client = SimpleNamespace(models=fake)
    return service


@pytest.fixture(autouse=True)
def _no_sleep(monkeypatch):
    async def fake_sleep(delay: float) -> None:
        return None

    monkeypatch.setattr(gemini_module.asyncio, "sleep", fake_sleep)
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    monkeypatch.delenv("GEMINI_FALLBACK_MODEL", raising=False)


def test_default_models() -> None:
    service = GeminiService.__new__(GeminiService)
    assert service.MODEL == "gemini-3.5-flash-lite"
    assert service.FALLBACK_MODEL == "gemini-3.1-flash-lite"


def test_models_overridable_via_env(monkeypatch) -> None:
    monkeypatch.setenv("GEMINI_MODEL", "gemini-2.5-flash-lite")
    monkeypatch.setenv("GEMINI_FALLBACK_MODEL", "gemini-3.6-flash")
    service = GeminiService.__new__(GeminiService)
    assert service.MODEL == "gemini-2.5-flash-lite"
    assert service.FALLBACK_MODEL == "gemini-3.6-flash"


def test_blank_env_uses_defaults(monkeypatch) -> None:
    monkeypatch.setenv("GEMINI_MODEL", "  ")
    monkeypatch.setenv("GEMINI_FALLBACK_MODEL", "")
    service = GeminiService.__new__(GeminiService)
    assert service.MODEL == "gemini-3.5-flash-lite"
    assert service.FALLBACK_MODEL == "gemini-3.1-flash-lite"


@pytest.mark.asyncio
async def test_env_override_is_used_for_calls(monkeypatch) -> None:
    monkeypatch.setenv("GEMINI_MODEL", "custom-model")
    fake = _FakeModels()
    await _service(fake)._generate("system", [])
    assert fake.models_called == ["custom-model"]


@pytest.mark.asyncio
async def test_fallback_after_primary_overloaded_retries_exhausted() -> None:
    fake = _FakeModels({"gemini-3.5-flash-lite": _overloaded()})
    expense = await _service(fake)._generate("system", [])
    assert fake.models_called == ["gemini-3.5-flash-lite"] * 3 + ["gemini-3.1-flash-lite"]
    assert expense.amount == 350


@pytest.mark.asyncio
async def test_no_fallback_on_client_error() -> None:
    err = errors.ClientError(400, {"error": {"message": "bad request"}}, None)
    fake = _FakeModels({"gemini-3.5-flash-lite": err})
    with pytest.raises(gemini_module.GeminiServiceError):
        await _service(fake)._generate("system", [])
    assert fake.models_called == ["gemini-3.5-flash-lite"]


@pytest.mark.asyncio
async def test_no_fallback_when_primary_500_exhausted() -> None:
    err = errors.ServerError(500, {"error": {"message": "internal"}}, None)
    fake = _FakeModels({"gemini-3.5-flash-lite": err})
    with pytest.raises(gemini_module.GeminiServiceError):
        await _service(fake)._generate("system", [])
    assert fake.models_called == ["gemini-3.5-flash-lite"] * 3


@pytest.mark.asyncio
async def test_fallback_failure_raises() -> None:
    fake = _FakeModels(
        {"gemini-3.5-flash-lite": _overloaded(), "gemini-3.1-flash-lite": _overloaded()}
    )
    with pytest.raises(gemini_module.GeminiServiceError):
        await _service(fake)._generate("system", [])
    assert fake.models_called == ["gemini-3.5-flash-lite"] * 3 + ["gemini-3.1-flash-lite"]


@pytest.mark.asyncio
async def test_fallback_disabled(monkeypatch) -> None:
    monkeypatch.setenv("GEMINI_FALLBACK_MODEL", "none")
    fake = _FakeModels({"gemini-3.5-flash-lite": _overloaded()})
    with pytest.raises(gemini_module.GeminiServiceError):
        await _service(fake)._generate("system", [])
    assert fake.models_called == ["gemini-3.5-flash-lite"] * 3


@pytest.mark.asyncio
async def test_no_fallback_when_same_as_primary(monkeypatch) -> None:
    monkeypatch.setenv("GEMINI_FALLBACK_MODEL", "gemini-3.5-flash-lite")
    fake = _FakeModels({"gemini-3.5-flash-lite": _overloaded()})
    with pytest.raises(gemini_module.GeminiServiceError):
        await _service(fake)._generate("system", [])
    assert fake.models_called == ["gemini-3.5-flash-lite"] * 3
