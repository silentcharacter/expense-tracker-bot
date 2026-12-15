"""Quick keyboard restore: the status placeholder carries the reply keyboard."""

from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from telegram import ReplyKeyboardMarkup, ReplyKeyboardRemove

from handlers import quick
from models.expense import User
from tests.test_quick_expenses import (
    FakeStorage,
    _cafe,
    _context,
    _firestore_backend,  # noqa: F401  (autouse fixture)
    _message_update,
    _user,
)


def test_placeholder_markup_carries_keyboard_when_presets_exist() -> None:
    user = _user(quick_expenses=[_cafe()])
    markup = quick.quick_placeholder_markup(user)
    assert isinstance(markup, ReplyKeyboardMarkup)
    assert quick.quick_placeholder_kwargs(user) == dict(reply_markup=markup)


def test_placeholder_markup_is_none_when_hidden_or_empty_never_a_removal() -> None:
    for user in (_user(), _user(quick_expenses=[_cafe()], quick_keyboard_hidden=True)):
        assert quick.quick_placeholder_markup(user) is None
        assert quick.quick_placeholder_kwargs(user) == {}


def test_placeholder_markup_is_none_on_sheets_backend(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("STORAGE_BACKEND", "sheets")
    user = _user(quick_expenses=[_cafe()])
    assert quick.quick_placeholder_markup(user) is None
    assert quick.quick_placeholder_kwargs(user) == {}


def _placeholder_ctx(user: User) -> tuple[MagicMock, MagicMock, MagicMock]:
    """Context + update whose reply_text returns an editable status message."""
    ctx = _context(FakeStorage(user))
    ctx.bot_data["sheets"] = MagicMock()
    ctx.bot_data["sheets"].get_categories = MagicMock(return_value=[])
    expense = MagicMock(amount=5, currency="THB", category="food", subcategory="cafe", description="x")
    gemini = MagicMock()
    gemini.parse_text = AsyncMock(return_value=expense)
    gemini.parse_audio = AsyncMock(return_value=expense)
    ctx.bot_data["gemini"] = gemini
    update = _message_update("coffee 5")
    status = MagicMock()
    status.edit_text = AsyncMock()
    update.message.reply_text = AsyncMock(return_value=status)
    voice_file = MagicMock()
    voice_file.download_as_bytearray = AsyncMock(return_value=bytearray(b"x"))
    update.message.voice.get_file = AsyncMock(return_value=voice_file)
    return ctx, update, status


@pytest.mark.parametrize("kind", ["text", "voice"])
@pytest.mark.parametrize("with_presets", [True, False])
async def test_handler_placeholder_keyboard(kind: str, with_presets: bool) -> None:
    import handlers.text as text_mod
    import handlers.voice as voice_mod

    user = _user(quick_expenses=[_cafe()] if with_presets else [])
    ctx, update, status = _placeholder_ctx(user)
    mod = text_mod if kind == "text" else voice_mod
    save = AsyncMock(return_value=(MagicMock(), "card", "inline-kb"))
    with patch.object(mod, "save_expense", save):
        await (text_mod.handle_text if kind == "text" else voice_mod.handle_voice)(update, ctx)

    calls = update.message.reply_text.await_args_list
    assert len(calls) == 1  # no extra message
    if with_presets:
        assert isinstance(calls[0].kwargs["reply_markup"], ReplyKeyboardMarkup)
    else:
        assert "reply_markup" not in calls[0].kwargs
    status.edit_text.assert_awaited_once()
    assert status.edit_text.await_args.kwargs["reply_markup"] == "inline-kb"


async def test_handler_fallback_reply_keeps_inline_markup_only() -> None:
    import handlers.text as text_mod

    ctx, update, _ = _placeholder_ctx(_user(quick_expenses=[_cafe()]))
    update.message.reply_text = AsyncMock(side_effect=[RuntimeError("boom"), MagicMock()])
    save = AsyncMock(return_value=(MagicMock(), "card", "inline-kb"))
    with patch.object(text_mod, "save_expense", save):
        await text_mod.handle_text(update, ctx)

    fallback = update.message.reply_text.await_args_list[1]
    assert fallback.kwargs["reply_markup"] == "inline-kb"
    assert not isinstance(fallback.kwargs["reply_markup"], ReplyKeyboardRemove)


async def test_handler_error_path_edits_placeholder_without_markup() -> None:
    import handlers.voice as voice_mod

    ctx, update, status = _placeholder_ctx(_user(quick_expenses=[_cafe()]))
    update.message.voice.get_file = AsyncMock(side_effect=RuntimeError("down"))
    await voice_mod.handle_voice(update, ctx)

    status.edit_text.assert_awaited_once()
    assert "reply_markup" not in status.edit_text.await_args.kwargs
