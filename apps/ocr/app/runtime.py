import asyncio
from collections.abc import Callable
from typing import TypeVar

T = TypeVar("T")


class OcrExecutionCoordinator:
    """Runs one CPU-heavy inference at a time and joins duplicate requests."""

    def __init__(self) -> None:
        self._gate = asyncio.Semaphore(1)
        self._inflight: dict[str, asyncio.Task[object]] = {}
        self.active = 0
        self.queued = 0

    async def execute(self, key: str, operation: Callable[[], T]) -> tuple[T, bool]:
        existing = self._inflight.get(key)
        if existing is not None:
            return await asyncio.shield(existing), True  # type: ignore[return-value]

        task = asyncio.create_task(self._run(operation))
        self._inflight[key] = task
        task.add_done_callback(lambda completed: self._remove(key, completed))
        return await asyncio.shield(task), False

    async def _run(self, operation: Callable[[], T]) -> T:
        self.queued += 1
        acquired = False
        try:
            await self._gate.acquire()
            acquired = True
            self.queued -= 1
            self.active += 1
            return await asyncio.to_thread(operation)
        finally:
            if acquired:
                self.active -= 1
                self._gate.release()
            else:
                self.queued -= 1

    def _remove(self, key: str, completed: asyncio.Task[object]) -> None:
        if not completed.cancelled():
            completed.exception()
        if self._inflight.get(key) is completed:
            self._inflight.pop(key, None)
