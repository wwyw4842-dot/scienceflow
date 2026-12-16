"""唯一对外的入口。请求和响应都边收边发。"""
import asyncio
import os
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from starlette.applications import Starlette
from starlette.requests import ClientDisconnect, Request
from starlette.responses import FileResponse, HTMLResponse, JSONResponse
from starlette.routing import Route

from ..common import config
from ..common.web import HANDLERS, No

TARGETS = {"auth": "auth", "keys": "vault", "files": "files", "relay": "relay"}
PACKAGES = Path(os.environ.get("SF_PACKAGES", Path(__file__).resolve().parents[2] / "dist")).expanduser()
PAGE = Path(__file__).with_name("page.html").read_text(encoding="utf-8")
HOP = {"connection", "keep-alive", "transfer-encoding", "te", "trailer", "upgrade",
       "proxy-authorization", "proxy-authenticate", "proxy-connection"}


@asynccontextmanager
async def lifespan(app):
    async with httpx.AsyncClient(timeout=httpx.Timeout(45, connect=3), trust_env=False,
                                 limits=httpx.Limits(max_connections=None)) as client:
        app.state.client = client
        yield


async def health(r):
    async def probe(name):
        try:
            response = await r.app.state.client.get(config.url(name) + "/health", timeout=2)
            response.raise_for_status()
            return response.json()
        except (httpx.HTTPError, ValueError):
            return {"ok": False, "service": name}

    services = {"gateway": {"ok": True, "service": "gateway"}}
    services.update(zip(TARGETS.values(), await asyncio.gather(*(probe(n) for n in TARGETS.values()))))
    ok = all(s["ok"] for s in services.values())
    return JSONResponse(dict(service="gateway", ok=ok, services=services), 200 if ok else 503)


async def page(r):
    systems = ["mac", "windows"]
    if "windows" in r.headers.get("user-agent", "").lower():
        systems.reverse()
    names = {"mac": "macOS", "windows": "Windows"}
    links = "".join(f'<a href="/download/{s}">下载 {names[s]} 版</a>' for s in systems)
    return HTMLResponse(PAGE.replace("<!--links-->", links))


async def download(r):
    system = r.path_params["system"]
    path = PACKAGES / f"ScienceFlow-{system}.zip"
    if system not in ("mac", "windows") or not await asyncio.to_thread(path.is_file):
        raise No(404, "还没有这个安装包")
    return FileResponse(path, filename=path.name)


class Proxy:
    async def __call__(self, scope, receive, send):
        r = Request(scope, receive)
        name = r.path_params["service"]
        if name not in TARGETS:
            raise No(404, "没有这个地址")
        service = TARGETS[name]
        target = httpx.URL(config.url(service)).copy_with(raw_path=scope["raw_path"])
        if scope["query_string"]:
            target = target.copy_with(query=scope["query_string"])
        headers = [(k, v) for k, v in r.headers.items()
                   if k not in HOP and k not in ("host", "forwarded") and not k.startswith("x-forwarded-")]
        headers.extend([("x-forwarded-for", r.client.host), ("x-forwarded-proto", r.url.scheme),
                        ("x-forwarded-host", r.headers["host"]), ("x-forwarded-port", str(scope["server"][1]))])
        sent = asyncio.Event()

        async def upload():
            async for chunk in r.stream():
                yield chunk
            sent.set()

        async def forward():
            request = httpx.Request(r.method, target, headers=headers, content=upload())
            client = r.app.state.client
            try:
                response = await client.send(request, stream=True)
            except ClientDisconnect:
                return
            except httpx.HTTPError:
                await JSONResponse({"error": "这个服务没开"}, 502)(scope, receive, send)
                return
            try:
                raw = [(k.lower(), v) for k, v in response.headers.raw if k.decode().lower() not in HOP]
                await send(dict(type="http.response.start", status=response.status_code, headers=raw))
                async for chunk in response.aiter_raw():
                    await send(dict(type="http.response.body", body=chunk, more_body=True))
                await send(dict(type="http.response.body", body=b""))
            finally:
                await response.aclose()

        async def disconnected():
            await sent.wait()
            while (await receive())["type"] != "http.disconnect":
                continue

        # 上传读完才监听断开，避免两个任务争着收同一段文件。
        work, gone = asyncio.create_task(forward()), asyncio.create_task(disconnected())
        try:
            done, _ = await asyncio.wait((work, gone), return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        finally:
            work.cancel()
            gone.cancel()
            await asyncio.gather(work, gone, return_exceptions=True)


proxy = Proxy()
app = Starlette(lifespan=lifespan, exception_handlers=HANDLERS, routes=[
    Route("/health", health), Route("/", page), Route("/download/{system}", download),
    Route("/{service}", proxy), Route("/{service}/{path:path}", proxy)])
