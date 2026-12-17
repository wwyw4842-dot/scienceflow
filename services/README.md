# services/ · 课题组服务器

一台共用的服务器，只做四件小事：**认人、发 key、传文件、传消息**。不跑 Codex，不看原始数据，不算东西。Bot 在各人自己的电脑上干活，见 [分布式架构](../docs/ScienceFlow_分布式架构.md)。

| 服务 | 只管什么 | 端口 | 自己的数据 |
| --- | --- | --- | --- |
| `gateway` | 唯一对外的门。转发给下面几个；`/` 是下载页 | 8800 | 没有 |
| `auth` | 账户、登录、成员管理与凭证签发，见 [auth/README.md](auth/README.md) | 8801 | `auth.db` |
| `auth_fake` | 轻量试用登录，接口与 `auth` 兼容，供本机免配置快速试用 | 8801 | 一把签名用的钥匙 |
| `vault` | 每个人的 API key，加密存 | 8802 | `vault.db`、`vault.key` |
| `files` | 收文件、给文件，及科研项目协作数据（`research.py`） | 8803 | `files.db`、`blobs/` |
| `relay` | 消息队列：谁做了什么，按先后排好号 | 8804 | `relay.db` |

## 规矩

1. 每个服务一个进程、一个自己的 SQLite 文件。**不读别人的库，不 import 别的服务**，只能用 `common/`。要别人的东西就走 HTTP。
2. 认人只用 `common/identity.py`：用 `auth` 公开的公钥验凭证，不去问 `auth`，也不碰密码。
3. 除了 `gateway`，别的只听 127.0.0.1（或 Docker 内部网络）。
4. 报错都是 `{"error": "一句能直接给人看的中文"}`。401 没登录或过期，403 没有权限，404 没有，409 冲突，413 太大，422 内容不对。
5. 日志里不能有凭证、密码、key、文件内容。
6. 每个服务都有 `GET /health` → `{"ok": true, "service": "名字"}`，不用登录。
7. 数据放在 `SF_SERVER_DATA`（默认 `~/.scienceflow-server`）下各自的子目录，目录 0700、文件 0600。

## 接口

除了写明的，都要带 `Authorization: Bearer <凭证>`。经过 `gateway` 时路径不变。`时间` 都是 UTC 的 ISO 8601。

### auth（`/auth/…`）

见 [auth/README.md](auth/README.md)。

### vault（`/keys…`）

| 接口 | 谁能用 | 做什么 |
| --- | --- | --- |
| `GET /keys` | 有 `keys.manage` 的 | → `{"keys": [{person, set, tail, by, at}]}`，三个人都列出来 |
| `PUT /keys/{person}` | 有 `keys.manage` 的 | `{"key"}` → 那个人的一条。发 key、换 key |
| `DELETE /keys/{person}` | 有 `keys.manage` 的 | → `{person, set: false}` |
| `POST /keys/claim` | 每个人，只拿自己的 | → `{"key", "tail", "at"}`；没发过是 404。响应带 `Cache-Control: no-store` |

- `tail` 是最后四位。**除了 `claim`，任何接口都不返回整个 key**，张老师也看不到。
- 存的时候用 AES-256-GCM，`person` 当附加数据。主密钥从 `SF_VAULT_KEY`（base64，32 字节）来；没写就生成一份 `vault.key`。
- key 是 20–300 个可见 ASCII 字符，没有空格，不然 422。同一个 key 已经发给别人了，422：`每人要用自己的 key，这个已经发给别人了`。
- 发、换、删、取各记一笔：谁、对谁、什么时候，不记 key。

### files（`/files…`）

| 接口 | 做什么 |
| --- | --- |
| `PUT /files/{id}?name=&sha256=` | 内容直接放在 body 里，边收边写盘。→ `{id, name, who, size, sha256, at}` |
| `GET /files/{id}` | 取内容，支持 `Range`。带 `X-Content-Type-Options: nosniff`、`Content-Disposition: attachment`（文件名用 RFC 5987）、`X-Sha256` |
| `HEAD /files/{id}` | 有没有 |
| `DELETE /files/{id}` | 只能删自己传的，→ 204 |

- `id` 由电脑那边定，`f` 加 12 位十六进制。同一个人用同一个 `id` 再传一样的内容，算成功，不存第二份；内容不一样，或者是别人的 `id`，409。删过的 `id` 不能再用，409。
- `sha256` 必填，对不上 422，不留半个文件。最大 200 MB，`SF_MAX_FILE_MB` 可以改。
- 名单不在这里，在 `relay` 的记录里。

### relay（`/relay…`）

一条只增不减的队列。号码从 1 开始，连续。

| 接口 | 做什么 |
| --- | --- |
| `POST /relay` | `{"items": [{"id", "kind", "data", "to"?}]}` → `{"items": [{"id", "seq"}], "refused": [{"id", "error"}]}`。一次最多 200 条，一条最多 256 KB |
| `GET /relay?after=N&wait=25` | → `{"items": [{seq, id, who, kind, data, at, to?}], "last": 最大的号}`。一次最多 500 条。没有新的就等，最多 `wait` 秒（上限 30），来了马上返回。`last` 比 N 还小，就是服务器重装过，电脑那头从头取 |

- `id` 是电脑那边生成的 UUID。**同一个 `id` 再发，返回原来的号，不再排一次**，所以断网重发不怕重复。一条一条按顺序排，同一批的先后不变。
- `who` 由凭证决定，不认 body 里写的。
- `kind` 只有两种：
  - `act`：页面上的一个动作。`data.as` 必须等于 `who`，不然拒绝。`data.type` 是 `changeAnchor` `decideAnchor` `restoreAnchors` 的要有 `anchor.change`，是 `signoff` 的要有 `final.sign`，不然拒绝，理由 `只有张老师能做这件事`。私下的动作（跟 Bot 的对话、没公开的想法）根本不发到这里，留在本人电脑上。
  - `event`：Bot 干活的一步，原样转。
- `to`：只给某一个人的动作，比如发消息。第三个人拿到的是 `{"type": "hidden", "as": 谁}`，只知道占了一个号，这样三台电脑数出来的编号一样。
- 被拒绝的放进 `refused`，不影响同一批别的。

### gateway

- `/auth/*` `/keys*` `/files*` `/relay*` 原样转发，上传下载都边收边发，不整个读进内存，等待中的 `GET /relay` 不能断。对应的服务没开，502 `这个服务没开`。
- 去掉客户端自己写的 `X-Forwarded-*`，换成真实的。
- 不加 CORS：页面不直接连这里，是各人电脑上的程序来连。
- `GET /health` 汇总五个服务。
- `GET /` 下载页：认出是 Mac 还是 Windows，把对应的那个放在最前面，另一个也要看得到。`GET /download/mac`、`GET /download/windows` 给 `SF_PACKAGES`（默认仓库里的 `dist/`）里的 `ScienceFlow-mac.zip`、`ScienceFlow-windows.zip`；还没打包，404 `还没有这个安装包`。不用登录。

## 开起来

```bash
python3 server.py                    # 本机试用，用 auth_fake 轻量登录
python3 server.py --auth real        # 启用真实 services/auth 账户与成员管理
```

验证认证服务单元测试：

```bash
PYTHONPATH=. python3 -m unittest discover -s services/auth/tests -v
```

服务器上用 `services/compose.yaml`。放到公网前：登录换成真的，前面加 HTTPS，`SF_VAULT_KEY` 自己定一把并另外存好。
