"""Status placeholders carry no reply keyboard and are edited in place."""

from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from models.expense import User
from tests.test_quick_expenses import (
    FakeStorage,
    _cafe,
    _context,
    _firestore_backend,  # noqa: F401  (autouse fixture)
    _message_update,
    _user,
)

PLACEHOLDERS = {"text": "Parsing…", "voice": "Processing your voice message…"}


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
    status.delete = AsyncMock()
    update.message.reply_text = AsyncMock(return_value=status)
    voice_file = MagicMock()
    voice_file.download_as_bytearray = AsyncMock(return_value=bytearray(b"x"))
    update.message.voice.get_file = AsyncMock(return_value=voice_file)
    return ctx, update, status


async def _run(kind: str, update: MagicMock, ctx: MagicMock) -> None:
    import handlers.text as text_mod
    import handlers.voice as voice_mod

    mod = text_mod if kind == "text" else voice_mod
    save = AsyncMock(return_value=(MagicMock(), "card", "inline-kb"))
    with patch.object(mod, "save_expense", save):
        await (text_mod.handle_text if kind == "text" else voice_mod.handle_voice)(update, ctx)


@pytest.mark.parametrize("kind", ["text", "voice"])
@pytest.mark.parametrize("with_presets", [True, False])
async def test_placeholder_has_no_reply_markup_and_is_edited_in_place(
    kind: str, with_presets: bool
) -> None:
    user = _user(quick_expenses=[_cafe()] if with_presets else [])
    ctx, update, status = _placeholder_ctx(user)
    await _run(kind, update, ctx)

    calls = update.message.reply_text.await_args_list
    assert len(calls) == 1  # only the placeholder, no extra reply
    assert calls[0].args == (PLACEHOLDERS[kind],)
    assert "reply_markup" not in calls[0].kwargs
    status.edit_text.assert_awaited_once()
    assert status.edit_text.await_args.args == ("card",)
    assert status.edit_text.await_args.kwargs["reply_markup"] == "inline-kb"
    status.delete.assert_not_awaited()


@pytest.mark.parametrize("kind", ["text", "voice"])
async def test_confirmation_sent_via_reply_text_if_placeholder_fails(kind: str) -> None:
    ctx, update, status = _placeholder_ctx(_user(quick_expenses=[_cafe()]))
    update.message.reply_text = AsyncMock(side_effect=[RuntimeError("boom"), MagicMock()])
    await _run(kind, update, ctx)

    calls = update.message.reply_text.await_args_list
    assert len(calls) == 2
    assert calls[1].args == ("card",)
    assert calls[1].kwargs["reply_markup"] == "inline-kb"
    status.edit_text.assert_not_awaited()
    status.delete.assert_not_awaited()


async def test_voice_download_failure_edits_placeholder_with_presets() -> None:
    import handlers.voice as voice_mod

    ctx, update, status = _placeholder_ctx(_user(quick_expenses=[_cafe()]))
    update.message.voice.get_file = AsyncMock(side_effect=RuntimeError("down"))
    await voice_mod.handle_voice(update, ctx)

    status.edit_text.assert_awaited_once()
    assert "Could not download" in status.edit_text.await_args.args[0]
    status.delete.assert_not_awaited()
    assert len(update.message.reply_text.await_args_list) == 1


async def test_text_parse_failure_edits_placeholder_with_presets() -> None:
    import handlers.text as text_mod

    ctx, update, status = _placeholder_ctx(_user(quick_expenses=[_cafe()]))
    ctx.bot_data["gemini"].parse_text = AsyncMock(side_effect=RuntimeError("nope"))
    await text_mod.handle_text(update, ctx)

    status.edit_text.assert_awaited_once()
    assert "couldn't parse" in status.edit_text.await_args.args[0]
    status.delete.assert_not_awaited()
    assert len(update.message.reply_text.await_args_list) == 1
