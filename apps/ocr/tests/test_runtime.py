import asyncio
import threading
import time
import unittest

from app.runtime import OcrExecutionCoordinator


class OcrExecutionCoordinatorTest(unittest.IsolatedAsyncioTestCase):
    async def test_joins_duplicate_requests(self) -> None:
        coordinator = OcrExecutionCoordinator()
        calls = 0

        def inference() -> str:
            nonlocal calls
            calls += 1
            time.sleep(0.05)
            return "recognized"

        first, duplicate = await asyncio.gather(
            coordinator.execute("same-document", inference),
            coordinator.execute("same-document", inference),
        )

        self.assertEqual(first, ("recognized", False))
        self.assertEqual(duplicate, ("recognized", True))
        self.assertEqual(calls, 1)
        self.assertEqual(coordinator.active, 0)
        self.assertEqual(coordinator.queued, 0)

    async def test_serializes_different_documents_without_blocking_loop(self) -> None:
        coordinator = OcrExecutionCoordinator()
        active = 0
        maximum_active = 0
        lock = threading.Lock()

        def inference() -> str:
            nonlocal active, maximum_active
            with lock:
                active += 1
                maximum_active = max(maximum_active, active)
            time.sleep(0.05)
            with lock:
                active -= 1
            return "recognized"

        tasks = [
            asyncio.create_task(coordinator.execute(str(index), inference))
            for index in range(3)
        ]
        await asyncio.sleep(0.01)

        self.assertEqual(coordinator.active, 1)
        self.assertEqual(coordinator.queued, 2)
        self.assertFalse(all(task.done() for task in tasks))
        await asyncio.gather(*tasks)
        self.assertEqual(maximum_active, 1)


if __name__ == "__main__":
    unittest.main()
