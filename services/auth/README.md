# 登录服务 · 给队员的要求

你只写这一个服务。别的服务、页面、每个人电脑上的程序都已经写好，按下面的接口来连。现在顶着的是 `services/auth_fake/`；你写好以后，`python3 server.py --auth real` 就换成你的，**别的地方一行都不用改**。

## 交什么

- `services/auth/main.py`，里面有一个 `app`（Starlette），用 Python。
- `python3 -m services.auth.contract http://127.0.0.1:8801` 全部通过。这是验收，已经写好了。
- 走 PR。只改 `services/auth/` 和 `services/requirements.txt`。

## 用户怎么存

数据放在 `common.config.data("auth")` 给的目录里，库叫 `auth.db`：

```sql
CREATE TABLE people (
  id            TEXT PRIMARY KEY,              -- 固定三个：pi、jia、yi。别的服务、页面都认这三个，不能改
  name          TEXT NOT NULL,                 -- 张老师、甲、乙
  role          TEXT NOT NULL CHECK (role IN ('mentor', 'member')),
  password_hash TEXT,                          -- 空的：还没设过密码，登不了
  must_change   INTEGER NOT NULL DEFAULT 1,    -- 1：用的是临时密码
  disabled      INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL
);
CREATE TABLE sessions (
  refresh_hash  TEXT PRIMARY KEY,              -- 续期口令的 SHA-256，不存原文
  family        TEXT NOT NULL,                 -- 一次登录一个，续期后不变
  person        TEXT NOT NULL REFERENCES people(id),
  expires_at    TEXT NOT NULL,
  used_at       TEXT,                          -- 用过了
  revoked_at    TEXT
);
CREATE TABLE tries (person TEXT NOT NULL, ip TEXT NOT NULL, at TEXT NOT NULL);
```

- 第一次启动建好三个人：`pi` 是 `mentor`，`jia`、`yi` 是 `member`。每人一个随机临时密码，只在屏幕上打印这一次。
- 密码用 `argon2-cffi` 存，不许存原文，也不许只用 SHA。至少 8 位。

## 谁能做什么

角色换成权限，写进凭证的 `can`。**别的服务只看 `can`，不看角色**，所以权限只在这里定一次，用 `common.identity.CAN`，不要另抄一份。

| 权限 | 意思 | mentor | member |
| --- | --- | --- | --- |
| `anchor.change` | 改锚点：直接改、批准、改回来 | 能 | 不能 |
| `final.sign` | 定稿 | 能 | 不能 |
| `keys.manage` | 给每个人发、换、收 API key | 能 | 不能 |
| `people.manage` | 重设别人的密码、停用账户 | 能 | 不能 |

## 登录后发什么

两样东西：

**1. 凭证 `token`**：JWT，`EdDSA`（Ed25519）签名，60 分钟过期。头里有 `kid`。内容：

```json
{"iss": "scienceflow-auth", "aud": "scienceflow", "sub": "pi", "name": "张老师", "role": "mentor",
 "can": ["anchor.change", "final.sign", "keys.manage", "people.manage"], "iat": 0, "exp": 0, "jti": "随机"}
```

用 `common.identity.sign(...)` 就能得到，不用自己拼。签名的私钥只在这个服务里，用 `common.identity.load_key(目录)`，第一次会生成。

**2. 续期口令 `refresh`**：32 字节随机数，30 天过期。用一次就换新的。旧的又被拿来用，说明可能被偷了，把同一个 `family` 的全部作废。

## 接口

报错都是 `{"error": "中文"}`。

| 接口 | 给什么 → 还什么 |
| --- | --- |
| `POST /auth/login` | `{"person", "password"}` → `{"token", "refresh", "expires_in": 3600, "person": {"id", "name", "role", "can"}, "must_change": false}`。错了 401 `账号或密码不对`，不说是哪个错。同一个人或同一个地址 10 分钟错 5 次，429 |
| `POST /auth/refresh` | `{"refresh"}` → 同上。过期、用过、停用的，401 |
| `POST /auth/logout` | `{"refresh"}` → 204。口令不认识也是 204 |
| `GET /auth/me` | 带凭证 → `{"id", "name", "role", "can"}` |
| `GET /auth/jwks` | 不用登录 → `{"keys": [公钥]}`，用 `common.identity.jwks(...)` |
| `POST /auth/password` | 带凭证，`{"old", "new"}` → 204。改完，别的地方的登录都作废 |
| `POST /auth/people/{id}/reset` | 要 `people.manage` → `{"password": 新的临时密码}`，只返回这一次 |
| `POST /auth/people/{id}/disabled` | 要 `people.manage`，`{"disabled": true}` → 204。不能停用自己 |
| `GET /health` | 不用登录 → `{"ok": true, "service": "auth", "fake": false}` |

## 别的服务怎么验

不来问你，自己验：从 `/auth/jwks` 拿公钥，验签名、`iss`、`aud`、`exp`，再看 `can`。代码是 `common/identity.py` 的 `Identity`，已经写好，各服务都在用。所以：

- 停用一个人，最多 60 分钟后才完全失效。演示够用。
- 换签名的钥匙，先把新公钥加进 `jwks`，等一会儿再用它签。

## 不要做

注册、找回密码、短信、第三方登录、网页登录页。登录框在每个人电脑上的页面里，已经写好。

密码、凭证、续期口令不进日志、不进报错、不进仓库。
