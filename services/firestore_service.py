"""Firestore-backed storage — drop-in replacement for SheetsService."""

import logging
import os
import uuid as _uuid
from datetime import date, datetime, timedelta
from typing import Iterable, Optional

from google.cloud import firestore as _fs

from models.expense import ExpenseRecord, User
from models.category import UserCategory, UserSubcategory, default_user_categories
from models.quick_expense import QuickExpense
from models.trip import Trip
from utils import timeutil

logger = logging.getLogger(__name__)

# {user_id: list[UserCategory]} — invalidated on writes
_category_cache: dict[str, list] = {}


class FirestoreService:
    """CRUD operations backed by Cloud Firestore.

    The ``user_id`` parameter in all per-user methods is ``str(telegram_id)``,
    which callers pass as ``user.spreadsheet_id`` after migration.

    Authentication uses Application Default Credentials automatically.
    """

    def __init__(self, client: Optional[_fs.Client] = None) -> None:
        if client is None:
            db_name = os.environ.get("FIRESTORE_DATABASE", "(default)")
            client = _fs.Client(database=db_name)
        self._db = client

    # ── Path helpers ─────────────────────────────────────────────────────────

    def _user_ref(self, user_id: str) -> _fs.DocumentReference:
        return self._db.collection("users").document(user_id)

    def _tx_col(self, user_id: str) -> _fs.CollectionReference:
        return self._user_ref(user_id).collection("transactions")

    def _cat_col(self, user_id: str) -> _fs.CollectionReference:
        return self._user_ref(user_id).collection("categories")

    def _rec_col(self, user_id: str) -> _fs.CollectionReference:
        return self._user_ref(user_id).collection("recurring")

    def _trip_col(self, user_id: str) -> _fs.CollectionReference:
        return self._user_ref(user_id).collection("trips")

    # ── Transactions ─────────────────────────────────────────────────────────

    def append_transaction(self, user_id: str, record: ExpenseRecord) -> None:
        self._tx_col(user_id).document(record.id).set(record.to_firestore_dict())
        logger.info("Appended transaction %s for user %s", record.id, user_id)

    def get_transaction(self, user_id: str, expense_id: str) -> Optional[ExpenseRecord]:
        """Return one transaction by id, or None."""
        if not expense_id:
            return None
        doc = self._tx_col(user_id).document(expense_id).get()
        if not doc.exists:
            return None
        return ExpenseRecord.from_firestore_dict(doc.to_dict())

    def delete_last_transaction(self, user_id: str) -> Optional[ExpenseRecord]:
        docs = list(
            self._tx_col(user_id)
            .order_by("timestamp", direction=_fs.Query.DESCENDING)
            .limit(1)
            .stream()
        )
        if not docs:
            return None
        data = docs[0].to_dict()
        docs[0].reference.delete()
        try:
            return ExpenseRecord.from_firestore_dict(data)
        except Exception as exc:
            logger.warning("Could not parse deleted transaction: %s", exc)
            return None

    def update_transaction(self, user_id: str, expense_id: str, updates: dict) -> Optional[ExpenseRecord]:
        doc_ref = self._tx_col(user_id).document(expense_id)
        doc = doc_ref.get()
        if not doc.exists:
            return None
        doc_ref.update(updates)
        updated = doc_ref.get()
        logger.info("Updated transaction %s for user %s", expense_id, user_id)
        try:
            return ExpenseRecord.from_firestore_dict(updated.to_dict())
        except Exception as exc:
            logger.warning("Could not parse updated transaction: %s", exc)
            return None

    def delete_transaction_by_id(self, user_id: str, expense_id: str) -> Optional[ExpenseRecord]:
        doc = self._tx_col(user_id).document(expense_id).get()
        if not doc.exists:
            return None
        data = doc.to_dict()
        doc.reference.delete()
        logger.info("Deleted transaction %s for user %s", expense_id, user_id)
        try:
            return ExpenseRecord.from_firestore_dict(data)
        except Exception as exc:
            logger.warning("Could not parse deleted transaction: %s", exc)
            return None

    def _query_transactions(
        self,
        user_id: str,
        since: Optional[datetime] = None,
        before: Optional[datetime] = None,
        trip_id: Optional[str] = None,
    ) -> list[ExpenseRecord]:
        """Read transactions with ``since <= timestamp < before``, newest first.

        A non-empty ``trip_id`` reads that trip instead and ignores the bounds:
        combining both in one query would need a composite index.
        """
        query = self._tx_col(user_id)
        if trip_id:
            query = query.where(filter=_fs.FieldFilter("trip_id", "==", trip_id))
        else:
            if since is not None:
                query = query.where(filter=_fs.FieldFilter("timestamp", ">=", since))
            if before is not None:
                query = query.where(filter=_fs.FieldFilter("timestamp", "<", before))
            query = query.order_by("timestamp", direction=_fs.Query.DESCENDING)
        records = self._parse_records(query.stream())
        if trip_id:
            records.sort(key=lambda r: r.timestamp, reverse=True)
        return records

    @staticmethod
    def _parse_records(docs: Iterable) -> list[ExpenseRecord]:
        """Convert documents to records, skipping malformed ones."""
        records: list[ExpenseRecord] = []
        for doc in docs:
            try:
                records.append(ExpenseRecord.from_firestore_dict(doc.to_dict()))
            except Exception:
                continue
        return records

    def get_trip_transactions(self, user_id: str) -> list[ExpenseRecord]:
        """Every expense tagged with any trip, in no particular order."""
        query = self._tx_col(user_id).where(filter=_fs.FieldFilter("trip_id", ">", ""))
        return self._parse_records(query.stream())

    def get_transactions(
        self,
        user_id: str,
        since: Optional[date] = None,
        until: Optional[date] = None,
        limit: Optional[int] = None,
        trip_id: Optional[str] = None,
        tz: "timeutil.TzLike" = None,
    ) -> list[ExpenseRecord]:
        """Read transactions, optionally narrowed to a date range and/or a trip.

        ``trip_id=None`` applies no trip filter; ``trip_id=""`` keeps only
        regular (non-trip) expenses; any other value keeps that trip's expenses.
        ``since``/``until`` are calendar days in ``tz`` — pass the user (or their
        zone) so an expense at 00:30 local time lands on the local day, not the
        UTC one. Defaults to the TIMEZONE deployment zone.
        """
        day_tz = timeutil.resolve_timezone(None) if tz is None else tz
        all_records = self._query_transactions(
            user_id,
            since=timeutil.start_of_day(since, day_tz) if since else None,
            before=timeutil.start_of_day(until + timedelta(days=1), day_tz) if until else None,
            trip_id=trip_id,
        )

        # "" (home only) is filtered here: documents written before trips
        # existed have no trip_id field, so a Firestore query would miss them.
        if trip_id is not None:
            all_records = [r for r in all_records if r.trip_id == trip_id]

        if since or until:
            filtered = []
            for r in all_records:
                d = r.local_date(day_tz)
                if since and d < since:
                    continue
                if until and d > until:
                    continue
                filtered.append(r)
        else:
            filtered = list(all_records)

        if limit:
            filtered = filtered[:limit]
        return filtered

    def get_last_n_transactions(self, user_id: str, n: int = 10) -> list[ExpenseRecord]:
        return self.get_transactions(user_id, limit=n)

    def update_transaction_category(
        self, user_id: str, record_id: str, category: str, subcategory: str
    ) -> bool:
        doc = self._tx_col(user_id).document(record_id).get()
        if not doc.exists:
            return False
        doc.reference.update({"category": category, "subcategory": subcategory})

        logger.info("Updated category for transaction %s (user %s): %s/%s", record_id, user_id, category, subcategory)
        return True

    def update_transaction_description(
        self, user_id: str, record_id: str, description: str
    ) -> bool:
        doc = self._tx_col(user_id).document(record_id).get()
        if not doc.exists:
            return False
        doc.reference.update({"description": description})

        logger.info("Updated description for transaction %s (user %s)", record_id, user_id)
        return True

    def clear_all_transactions(self, user_id: str) -> int:
        docs = list(self._tx_col(user_id).stream())
        if not docs:
            return 0
        for i in range(0, len(docs), 500):
            batch = self._db.batch()
            for doc in docs[i : i + 500]:
                batch.delete(doc.reference)
            batch.commit()

        logger.info("Cleared %d transactions for user %s", len(docs), user_id)
        return len(docs)

    # ── Categories ────────────────────────────────────────────────────────────

    def get_categories(self, user_id: str) -> list[UserCategory]:
        if user_id in _category_cache:
            return _category_cache[user_id]

        categories: list[UserCategory] = []
        try:
            docs = list(self._cat_col(user_id).stream())
            for doc in docs:
                data = doc.to_dict()
                subs = [
                    UserSubcategory(
                        slug=s["slug"],
                        label=s.get("label", s["slug"]),
                        budget=s.get("budget"),
                    )
                    for s in data.get("subcategories", [])
                ]
                sub_total = sum(s.budget for s in subs if s.budget is not None)
                cat_budget = sub_total if sub_total > 0 else None
                categories.append(UserCategory(
                    slug=data["slug"],
                    label=data.get("label", data["slug"]),
                    budget=cat_budget,
                    subcategories=subs,
                ))
        except Exception as exc:
            logger.warning("Could not read categories for user %s: %s", user_id, exc)

        if not categories:
            categories = default_user_categories()
            try:
                self.ensure_categories_sheet(user_id)
            except Exception as exc:
                logger.warning("Could not seed categories for user %s: %s", user_id, exc)

        _category_cache[user_id] = categories
        return categories

    def ensure_categories_sheet(self, user_id: str) -> None:
        docs = list(self._cat_col(user_id).limit(1).stream())
        if docs:
            return
        batch = self._db.batch()
        for cat in default_user_categories():
            doc_ref = self._cat_col(user_id).document(cat.slug)
            batch.set(doc_ref, {
                "slug": cat.slug,
                "label": cat.label,
                "budget": None,
                "subcategories": [
                    {"slug": s.slug, "label": s.label, "budget": None}
                    for s in cat.subcategories
                ],
            })
        batch.commit()
        _category_cache.pop(user_id, None)
        logger.info("Seeded default categories for user %s", user_id)

    def get_budgets(self, user_id: str) -> dict[str, float]:
        result: dict[str, float] = {}
        for cat in self.get_categories(user_id):
            sub_total = sum(s.budget for s in cat.subcategories if s.budget is not None)
            if sub_total > 0:
                result[cat.slug] = sub_total
        return result

    def update_subcategory_budgets(self, user_id: str, budgets: dict[str, float]) -> None:
        """budgets keys are 'category/subcategory'."""
        cat_slugs = {k.split("/")[0] for k in budgets}
        for cat_slug in cat_slugs:
            cat_ref = self._cat_col(user_id).document(cat_slug)
            cat_doc = cat_ref.get()
            if not cat_doc.exists:
                continue
            data = cat_doc.to_dict()
            subs = data.get("subcategories", [])
            updated = False
            for s in subs:
                key = f"{cat_slug}/{s['slug']}"
                if key in budgets:
                    s["budget"] = budgets[key]
                    updated = True
            if updated:
                cat_ref.update({"subcategories": subs})

        _category_cache.pop(user_id, None)
        logger.info("Updated subcategory budgets for user %s", user_id)

    def update_category_budgets(self, user_id: str, budgets: dict[str, float]) -> None:
        for slug, amount in budgets.items():
            cat_ref = self._cat_col(user_id).document(slug)
            if cat_ref.get().exists:
                cat_ref.update({"budget": amount})

        _category_cache.pop(user_id, None)
        logger.info("Updated category budgets for user %s", user_id)

    def add_category(
        self, user_id: str, slug: str, label: str, budget: Optional[float] = None
    ) -> None:
        existing = self.get_categories(user_id)
        if any(c.slug == slug for c in existing):
            raise ValueError(f"Category '{slug}' already exists")
        self._cat_col(user_id).document(slug).set({
            "slug": slug, "label": label, "budget": budget, "subcategories": [],
        })

        _category_cache.pop(user_id, None)
        logger.info("Added category '%s' for user %s", slug, user_id)

    def add_subcategory(
        self, user_id: str, cat_slug: str, sub_slug: str, label: str
    ) -> None:
        cat_ref = self._cat_col(user_id).document(cat_slug)
        cat_doc = cat_ref.get()
        if not cat_doc.exists:
            raise ValueError(f"Category '{cat_slug}' not found")
        data = cat_doc.to_dict()
        subs = data.get("subcategories", [])
        if any(s["slug"] == sub_slug for s in subs):
            raise ValueError(f"Subcategory '{sub_slug}' already exists in '{cat_slug}'")
        subs.append({"slug": sub_slug, "label": label, "budget": None})
        cat_ref.update({"subcategories": subs})

        _category_cache.pop(user_id, None)
        logger.info("Added subcategory '%s/%s' for user %s", cat_slug, sub_slug, user_id)

    def delete_category(self, user_id: str, cat_slug: str) -> bool:
        doc = self._cat_col(user_id).document(cat_slug).get()
        if not doc.exists:
            return False
        doc.reference.delete()

        _category_cache.pop(user_id, None)
        logger.info("Deleted category '%s' for user %s", cat_slug, user_id)
        return True

    def delete_subcategory(self, user_id: str, cat_slug: str, sub_slug: str) -> bool:
        cat_ref = self._cat_col(user_id).document(cat_slug)
        cat_doc = cat_ref.get()
        if not cat_doc.exists:
            return False
        data = cat_doc.to_dict()
        subs = data.get("subcategories", [])
        new_subs = [s for s in subs if s["slug"] != sub_slug]
        if len(new_subs) == len(subs):
            return False
        cat_ref.update({"subcategories": new_subs})

        _category_cache.pop(user_id, None)
        logger.info("Deleted subcategory '%s/%s' for user %s", cat_slug, sub_slug, user_id)
        return True

    # ── Recurring expenses ────────────────────────────────────────────────────

    def get_recurring(self, user_id: str) -> list[dict]:
        docs = list(self._rec_col(user_id).stream())
        return [doc.to_dict() for doc in docs]

    def add_recurring(self, user_id: str, entry: dict) -> None:
        eid = entry.get("id") or str(_uuid.uuid4())
        data = {**entry, "id": eid}
        self._rec_col(user_id).document(eid).set(data)

    def update_recurring(self, user_id: str, entry_id: str, updates: dict) -> bool:
        doc_ref = self._rec_col(user_id).document(entry_id)
        if not doc_ref.get().exists:
            return False
        doc_ref.update(updates)
        return True

    def delete_recurring(self, user_id: str, entry_id: str) -> bool:
        doc = self._rec_col(user_id).document(entry_id).get()
        if not doc.exists:
            return False
        doc.reference.delete()
        return True

    # ── Trips ─────────────────────────────────────────────────────────────────

    def get_trips(self, user_id: str) -> list[Trip]:
        """Return every trip, newest start date first."""
        trips: list[Trip] = []
        for doc in self._trip_col(user_id).stream():
            try:
                trips.append(Trip.from_firestore_dict(doc.to_dict()))
            except Exception as exc:
                logger.warning("Malformed trip document for user %s: %s", user_id, exc)
        return sorted(trips, key=lambda t: t.start_date, reverse=True)

    def get_trip(self, user_id: str, trip_id: str) -> Optional[Trip]:
        if not trip_id:
            return None
        doc = self._trip_col(user_id).document(trip_id).get()
        if not doc.exists:
            return None
        try:
            return Trip.from_firestore_dict(doc.to_dict())
        except Exception as exc:
            logger.warning("Malformed trip %s for user %s: %s", trip_id, user_id, exc)
            return None

    def add_trip(self, user_id: str, trip: Trip) -> Trip:
        self._trip_col(user_id).document(trip.id).set(trip.to_firestore_dict())
        logger.info("Added trip %s (%s) for user %s", trip.id, trip.name, user_id)
        return trip

    def update_trip(self, user_id: str, trip_id: str, updates: dict) -> Optional[Trip]:
        """Patch a trip document; returns the updated trip or None if missing."""
        doc_ref = self._trip_col(user_id).document(trip_id)
        if not doc_ref.get().exists:
            return None
        doc_ref.update(updates)
        logger.info("Updated trip %s for user %s", trip_id, user_id)
        return self.get_trip(user_id, trip_id)

    def delete_trip(self, user_id: str, trip_id: str) -> bool:
        """Delete a trip and detach its expenses (the expenses themselves stay)."""
        doc = self._trip_col(user_id).document(trip_id).get()
        if not doc.exists:
            return False
        self.unassign_trip(user_id, trip_id)
        doc.reference.delete()
        logger.info("Deleted trip %s for user %s", trip_id, user_id)
        return True

    # ── Trip ↔ transaction assignment ─────────────────────────────────────────

    def set_transaction_trip(self, user_id: str, record_id: str, trip_id: str) -> bool:
        """Attach a single transaction to a trip (or detach it with an empty id)."""
        doc_ref = self._tx_col(user_id).document(record_id)
        if not doc_ref.get().exists:
            return False
        doc_ref.update({"trip_id": trip_id})
        logger.info("Set trip_id=%r on transaction %s (user %s)", trip_id, record_id, user_id)
        return True

    def assign_transactions_to_trip(
        self,
        user_id: str,
        trip_id: str,
        since: date,
        until: Optional[date] = None,
        overwrite: bool = False,
        tz: "timeutil.TzLike" = None,
    ) -> int:
        """Back-fill ``trip_id`` on every expense inside a date range.

        Recurring expenses are never assigned: rent and subscriptions at home are
        not trip spending, even when the cron fires mid-trip. Expenses already
        belonging to another trip are skipped unless ``overwrite`` is set.

        Returns:
            Number of transactions updated.
        """
        records = self.get_transactions(user_id, since=since, until=until, tz=tz)
        targets = [
            r for r in records
            if not r.recurring
            and r.trip_id != trip_id
            and (overwrite or not r.trip_id)
        ]
        for i in range(0, len(targets), 500):
            batch = self._db.batch()
            for r in targets[i : i + 500]:
                batch.update(self._tx_col(user_id).document(r.id), {"trip_id": trip_id})
            batch.commit()

        logger.info(
            "Assigned %d transactions to trip %s for user %s", len(targets), trip_id, user_id
        )
        return len(targets)

    def unassign_trip(self, user_id: str, trip_id: str) -> int:
        """Clear ``trip_id`` from every transaction of a trip. Returns the count."""
        records = self.get_transactions(user_id, trip_id=trip_id)
        for i in range(0, len(records), 500):
            batch = self._db.batch()
            for r in records[i : i + 500]:
                batch.update(self._tx_col(user_id).document(r.id), {"trip_id": ""})
            batch.commit()
        if records:
            logger.info(
                "Detached %d transactions from trip %s (user %s)", len(records), trip_id, user_id
            )
        return len(records)

    def set_active_trip(self, telegram_id: int, trip_id: str) -> bool:
        """Point the user's "expenses go here" marker at a trip (or clear it)."""
        ref = self._db.collection("users").document(str(telegram_id))
        if not ref.get().exists:
            return False
        ref.update({"active_trip_id": trip_id})
        logger.info("Active trip for user %s set to %r", telegram_id, trip_id)
        return True

    # ── Quick expenses ────────────────────────────────────────────────────────
    #
    # Stored as an array on the user document rather than a subcollection: the
    # bot reads the user document for every message anyway, so recognising a
    # button press costs no extra read, and the array order is the button order.

    def get_quick_expenses(self, telegram_id: int) -> list[QuickExpense]:
        """Return the user's quick-expense presets, read fresh (bypassing caches)."""
        user = self.find_user(telegram_id)
        return list(user.quick_expenses) if user else []

    def set_quick_expenses(self, telegram_id: int, items: list[QuickExpense]) -> bool:
        """Replace the whole preset list (order included). Returns False if no user."""
        ref = self._db.collection("users").document(str(telegram_id))
        if not ref.get().exists:
            return False
        ref.update({"quick_expenses": [q.to_dict() for q in items]})
        logger.info("Saved %d quick expenses for user %s", len(items), telegram_id)
        return True

    def set_quick_keyboard_hidden(self, telegram_id: int, hidden: bool) -> bool:
        """Remember whether the user hid the quick-expense keyboard."""
        ref = self._db.collection("users").document(str(telegram_id))
        if not ref.get().exists:
            return False
        ref.update({"quick_keyboard_hidden": hidden})
        return True

    # ── Master Registry ───────────────────────────────────────────────────────

    def find_user(self, telegram_id: int) -> Optional[User]:
        doc = self._db.collection("users").document(str(telegram_id)).get()
        if not doc.exists:
            return None
        try:
            return User.from_firestore_dict(doc.to_dict())
        except Exception as exc:
            logger.error("Malformed user document for %s: %s", telegram_id, exc)
            return None

    def get_all_active_users(self) -> list[User]:
        from models.expense import UserStatus
        docs = self._db.collection("users").where("status", "==", UserStatus.active.value).stream()
        users: list[User] = []
        for doc in docs:
            try:
                users.append(User.from_firestore_dict(doc.to_dict()))
            except Exception as exc:
                logger.error("Malformed user document: %s", exc)
        return users

    def register_user(self, user: User) -> None:
        self._db.collection("users").document(str(user.telegram_id)).set(user.to_firestore_dict())
        logger.info("Registered user %s (%s)", user.telegram_id, user.display_name)

    def append_feedback(
        self, telegram_id: int, username: str, display_name: str, feedback: str
    ) -> None:
        self._db.collection("feedback").add({
            "telegram_id": telegram_id,
            "username": username,
            "display_name": display_name,
            "feedback": feedback,
            "created_at": timeutil.utc_now(),
        })
        logger.info("Appended feedback from %s", telegram_id)

    def update_user_email(self, telegram_id: int, email: str) -> bool:
        ref = self._db.collection("users").document(str(telegram_id))
        if not ref.get().exists:
            return False
        ref.update({"email": email})
        return True

    def update_user_settings(
        self,
        telegram_id: int,
        base_currency: Optional[str] = None,
        default_currency: Optional[str] = None,
        budget_alerts: Optional[bool] = None,
        weekly_summary: Optional[bool] = None,
        insights: Optional[bool] = None,
        timezone: Optional[str] = None,
    ) -> bool:
        ref = self._db.collection("users").document(str(telegram_id))
        if not ref.get().exists:
            return False
        updates: dict = {}
        if base_currency is not None:
            updates["base_currency"] = base_currency.upper()
        if default_currency is not None:
            updates["default_currency"] = default_currency.upper()
        if budget_alerts is not None:
            updates["budget_alerts"] = budget_alerts
        if weekly_summary is not None:
            updates["weekly_summary"] = weekly_summary
        if insights is not None:
            updates["insights"] = insights
        if timezone is not None:
            # Bot setting stored on users/{telegram_id}.timezone ("" = use TIMEZONE default).
            updates["timezone"] = timezone
        if updates:
            ref.update(updates)
        return True

    # ── Initialisation (no-ops — Firestore is schemaless) ─────────────────────

    def ensure_transactions_header(self, user_id: str) -> None:
        pass

    def ensure_registry_header(self) -> None:
        pass
