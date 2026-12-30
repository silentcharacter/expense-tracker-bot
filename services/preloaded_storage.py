"""Storage wrapper that serves one API request from a single transactions read."""

from datetime import date
from typing import Any, Optional

from models.expense import ExpenseRecord
from utils import timeutil


class PreloadedStorage:
    """Reads ``since..until`` once and answers narrower date ranges from memory.

    Meant to live for one request: writes are not reflected. Anything it does not
    override is delegated to the wrapped storage.
    """

    def __init__(
        self, storage: Any, user_id: str, since: date, until: date, tz: "timeutil.TzLike"
    ) -> None:
        self._storage = storage
        self._user_id = user_id
        self._since = since
        self._until = until
        self._records: list[ExpenseRecord] = storage.get_transactions(
            user_id, since=since, until=until, tz=tz
        )
        self._recurring: Optional[list[dict]] = None

    def __getattr__(self, name: str) -> Any:
        return getattr(self._storage, name)

    def get_transactions(
        self,
        user_id: str,
        since: Optional[date] = None,
        until: Optional[date] = None,
        limit: Optional[int] = None,
        trip_id: Optional[str] = None,
        tz: "timeutil.TzLike" = None,
    ) -> list[ExpenseRecord]:
        """Same contract as the storage backends' ``get_transactions``."""
        covered = (
            user_id == self._user_id
            and since is not None
            and until is not None
            and self._since <= since
            and until <= self._until
        )
        if not covered:
            return self._storage.get_transactions(
                user_id, since=since, until=until, limit=limit, trip_id=trip_id, tz=tz
            )
        records = [
            r
            for r in self._records
            if since <= r.local_date(tz) <= until
            and (trip_id is None or r.trip_id == trip_id)
        ]
        return records[:limit] if limit else records

    def get_recurring(self, user_id: str) -> list[dict]:
        """Recurring templates, read once."""
        if self._recurring is None:
            self._recurring = self._storage.get_recurring(user_id)
        return self._recurring
