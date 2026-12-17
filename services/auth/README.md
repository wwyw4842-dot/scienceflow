# 课题组登录与邀请注册

每套服务器只服务一个课题组。初次运行真实认证会把组 ID 绑定到当前数据目录，保留原有三人、密码和会话。已绑定的目录不能改成别的组。新组请使用独立的数据目录和网关。组 ID 区分大小写，允许 1–40 个英文字母、数字、下划线或短横线。

## 在本机试用

在仓库根目录执行，使用同一 Python 环境。首次启动屏幕会显示预置账号的临时密码，请妥善保管，不要重定向到日志。

```powershell
python -m pip install -r services/requirements.txt
python server.py --auth real
```

保持服务运行，在同一服务器另开终端执行以下命令。每执行一次签发一个邀请码，24 小时内可用一次。只有有权限访问服务器认证数据库的管理员才能发码。请单独交给受邀成员，避免截图、保存或转发到群聊。

```powershell
python -m services.auth.invite
```

在客户端运行 `python start.py`。默认组 ID 为 `local`，安装包会使用随包的 `server.txt`，源码版未指定地址时连接本机网关 `http://127.0.0.1:8800`。假登录只供开发演示，不支持注册。

1. 输入课题组 ID，点「下一步」。本机只查可信列表，核对服务器的组 ID 后才发送凭据。
2. 点「有邀请码？注册新账号」，输入邀请码、1–32 位数字学号和至少 8 位密码。保留前导零。点「注册并登录」。学号即用户 ID 和显示名，固定为普通成员。邀请码授权持有人自报学号，不校验学校学籍。
3. 从账号菜单退出后，客户端保留组 ID。下次直接输入学号和密码。旧账号仍可输入 pi、jia 或 yi。要换组请退出后点「切换课题组」。切组前请让同步完成，其他组使用独立本机目录，可能需要重新设置个人工具。

## 跨机器配置

服务管理员在首次启动前设置 `SF_GROUP_ID` 和 `SF_SERVER_DATA`，启动和发码终端使用相同值。例如在 PowerShell 中执行以下两行，再分别运行上面的启动和发码命令。使用管理员已配置的 HTTPS 网关，不要把内部认证端口直接暴露给客户端。

```powershell
$env:SF_GROUP_ID = 'lab-a'
$env:SF_SERVER_DATA = "$HOME/.scienceflow-lab-a"
```

在各客户端启动前配置 `SF_GROUPS`，值为组 ID 到可信网关的 JSON 对象，配置后完整替代默认映射。以下域名是示例，请替换为实际网关。多个组应各自有唯一且稳定的 ID，不要复用 ID 指向其他课题组。修改配置后退出原组并重启客户端。

```powershell
$env:SF_GROUPS = '{"local":"http://127.0.0.1:8800","lab-a":"https://lab-a.example.org"}'
python start.py
```

## 验收

仅对隔离测试数据执行，契约会重设乙的密码并触发限流。先在测试进程中提供初次生成的 `SF_TEST_PI` 和 `SF_TEST_JIA`，不要把值写在命令或仓库中。契约直接访问认证端口。

```sh
python3 -m services.auth.contract http://127.0.0.1:8801
python3 -m unittest discover -s services/auth/tests -v
```

## 用户怎么存

数据放在 `common.config.data("auth")` 给的目录里，库叫 `auth.db`：

```sql
CREATE TABLE people (
  id            TEXT PRIMARY KEY,              -- 预置 pi、jia、yi，注册账号使用数字学号
  name          TEXT NOT NULL,                 -- 张老师、甲、乙或学号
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
CREATE TABLE team (id TEXT PRIMARY KEY);
CREATE TABLE invites (digest TEXT PRIMARY KEY, team TEXT NOT NULL, expires_at TEXT NOT NULL, used_by TEXT);
CREATE TABLE access (digest TEXT PRIMARY KEY, family TEXT NOT NULL, expires_at TEXT NOT NULL);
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
| `GET /auth/group` | 返回 `{"group": "local"}`，实际值由服务配置决定 |
| `POST /auth/register` | `{"group", "invite", "person", "password"}` → 同登录。组不符 403，邀请码无效、过期、已用或输入错误 422，学号重复 409。注册失败不消耗邀请码 |
| `POST /auth/login` | `{"person", "password", "group"（兼容旧客户端可省略）}` → `{"token", "refresh", "expires_in": 3600, "person": {"id", "name", "role", "can"}, "must_change": false}`。错了 401 `账号或密码不对`，不说是哪个错。同一个人或同一个地址 10 分钟错 5 次，429 |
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

找回密码、短信、第三方登录、网页登录页。登录框在每个人电脑上的页面里，已经写好。

密码、凭证、续期口令不进日志、不进报错、不进仓库。
