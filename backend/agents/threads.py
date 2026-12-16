"""给多线程的后端用，比如 PR #11 的 server.py。

Desk 要待在一个一直开着的事件循环里。每个请求各开一个循环去调，会时好时坏：
收不到事件，会话隔一次断一次。这里开一个专门的线程，别的线程通过它来调。
"""
import asyncio
import queue
import threading
from collections.abc import Callable, Iterator
from concurrent.futures import Future

from .crew import Order
from .desk import Desk
from .events import Event


class Threaded:
    """整个后端只开一个：bridge = Threaded(lambda: Desk(tools, log, "backend/recordings"))"""

    def __init__(self, make: Callable[[], Desk]):
        self._loop = asyncio.new_event_loop()
        self._thread = threading.Thread(target=self._loop.run_forever, name="agent-bridge", daemon=True)
        self._thread.start()

        async def open_() -> Desk:
            return await make().__aenter__()
        self.desk = self._do(open_()).result()

    def _do(self, coming) -> Future:
        return asyncio.run_coroutine_threadsafe(coming, self._loop)

    def start(self, order: Order) -> Future:
        """派一趟活，不等它做完。要等结果就 .result()"""
        return self._do(self.desk.run(order))

    def call(self, name: str, *args):
        """别的动作，等它回来：bridge.call("stop", run, 2, "yi")、bridge.call("chat", "write", "jia", "在吗")"""
        if name not in ("stop", "go", "say", "chat", "forget_chat"):
            raise ValueError(f"没有这个动作：{name}")
        return self._do(getattr(self.desk, name)(*args)).result()

    def events(self, after: int = 0, quiet: float = 15) -> Iterator[Event | None]:
        """先补齐 after 后面的，再一条一条等新的。安静太久给一个 None，用来发心跳，顺便发现对方断了没有"""
        box: queue.Queue = queue.Queue()

        async def pour() -> None:
            async for e in self.desk.log.follow(after):
                box.put(e)
        pouring = self._do(pour())
        try:
            while True:
                try:
                    yield box.get(timeout=quiet)
                except queue.Empty:
                    yield None
        finally:
            pouring.cancel()

    def close(self) -> None:
        self._do(self.desk.__aexit__(None, None, None)).result()
        self._loop.call_soon_threadsafe(self._loop.stop)
        self._thread.join(5)
        self._loop.close()
