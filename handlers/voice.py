"""Voice message handler: OGG → Gemini → Expense confirmation."""

import asyncio
import logging

from telegram import Update
from telegram.ext import ContextTypes

from models.expense import ExpenseSource
from handlers.expense_saving import finish_budget_alerts, save_expense, show_placeholder_status
from handlers.quick import quick_placeholder_kwargs
from services.tracing import RequestTracer

logger = logging.getLogger(__name__)


async def handle_voice(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    """Process an incoming voice message.

    Flow:
      1. Retrieve the registered user; prompt /start if absent.
      2. Download the OGG audio from Telegram.
      3. Send bytes to Gemini for transcription and expense parsing.
      4. Fetch the FX rate and compute amount_base.
      5. Build a pending ExpenseRecord and store it in user_data.
      6. Show a confirmation message with inline Save / Edit / Cancel buttons.

    Args:
        update:  Telegram Update object.
        context: PTB context carrying bot_data services and user_data state.
    """
    from services.user_registry import UserRegistry
    from services.gemini import GeminiService

    registry: UserRegistry = context.bot_data["registry"]
    gemini: GeminiService = context.bot_data["gemini"]
    sheets = context.bot_data["sheets"]

    tg_user = update.effective_user

    async with RequestTracer("voice_expense", user_id=tg_user.id) as tracer:
        with tracer.step("user_lookup"):
            user = await registry.get_user(tg_user.id)
        if user is None:
            await update.message.reply_text(
                "You are not registered yet. Send /start to sign up."
            )
            return

        with tracer.step("categories_fetch"):
            categories = sheets.get_categories(user.spreadsheet_id)

        # The "Processing…" placeholder is sent concurrently with the download
        # and the Gemini parse instead of blocking them (~0.3s saved).
        status_task = asyncio.create_task(
            update.message.reply_text(
                "Processing your voice message…", **quick_placeholder_kwargs(user)
            )
        )

        has_keyboard = "reply_markup" in quick_placeholder_kwargs(user)

        async def show_status(text: str, **kwargs) -> None:
            """Show text in the placeholder (new message if it carries a reply keyboard)."""
            await show_placeholder_status(
                update.message,
                status_task,
                text,
                placeholder_has_keyboard=has_keyboard,
                user_id=tg_user.id,
                **kwargs,
            )

        # ── 1. Download audio ───────────────────────────────────────────────
        try:
            with tracer.step("audio_download"):
                voice = update.message.voice
                tg_file = await voice.get_file()
                audio_bytes: bytes = await tg_file.download_as_bytearray()
        except Exception as exc:
            logger.exception("Failed to download voice file for user %s: %s", tg_user.id, exc)
            await show_status("Could not download your voice message. Please try again.")
            return

        # ── 2. Parse with Gemini ────────────────────────────────────────────
        try:
            with tracer.step("gemini_parse"):
                expense = await gemini.parse_audio(audio_bytes, user.default_currency, categories)
        except Exception as exc:
            logger.exception("Gemini parsing failed for user %s: %s", tg_user.id, exc)
            await show_status(
                "Sorry, I couldn't understand the expense. "
                "Please try again or type it manually."
            )
            return

        # ── 3. Convert, save (budget alert runs in the background) ──────────
        raw_transcript = getattr(expense, "_raw_transcript", "")
        alert_tasks: list[asyncio.Task] = []
        try:
            record, text, keyboard = await save_expense(
                context,
                user,
                amount=expense.amount,
                currency=expense.currency,
                category=expense.category,
                subcategory=expense.subcategory,
                description=expense.description,
                source=ExpenseSource.voice,
                raw_input=raw_transcript,
                tracer=tracer,
                budget_alert_tasks=alert_tasks,
            )

            # ── 4. Show saved card while the budget alert check finishes ────
            with tracer.step("send_confirmation"):
                await show_status(
                    text,
                    reply_markup=keyboard,
                    parse_mode="Markdown",
                )
        finally:
            await finish_budget_alerts(alert_tasks)
            if not status_task.done():
                # save_expense failed before the placeholder was awaited.
                await asyncio.gather(status_task, return_exceptions=True)
            elif not status_task.cancelled():
                status_task.exception()  # mark a placeholder failure as retrieved
