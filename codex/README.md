# codex/ · Bot 背后的 Codex

这里是别人写的开源程序，原样放着，**不要改**，想弄清 Codex 怎么工作时可以直接读、直接搜。两份都是 Apache-2.0 许可，许可原文在各自目录的 `LICENSE`。

| 目录 | 是什么 | 从哪来 | 版本 |
| --- | --- | --- | --- |
| `source/` | Codex 的全部源码 | `github.com/openai/codex` | `rust-v0.178.0` |
| `acp/` | 让我们的后端用 ACP 跟 Codex 说话的桥 | `github.com/agentclientprotocol/codex-acp` | `v2.16.1` |

## 实际跑的是哪一份

`python3 start.py` 会用 `acp/` 的源码打包出桥，桥再去开 Codex。开的是官方编好的同一个版本（0.178.0），由 `acp/package-lock.json` 锁定，第一次启动时自动下载。

`source/` 是同版本的源码，**平时不参与运行**。想用源码编的那份：装好 Rust，运行 `python3 start.py --build-codex`（在 M 系列 Mac 上编成过，十几分钟，占 6 GB 多），编好以后每次启动都用它；删掉 `.venv/codex-own` 就换回官方的。它旁边的 `codex-code-mode-host` 仍是官方编好的：它要的一个零件官方没有公开，自己编不了。

## 少了三个文件

`source/codex-rs/http-client/tests/fixtures/` 里的三个 `.pem` 没有放进来。它们是 Codex 自己测试用的假证书，仓库规定不收 `.pem`，不影响运行。

## 换版本

1. 把两个目录整个换成新版本的源码，照样去掉 `.pem`。
2. 改这张表里的版本号，和 `backend/agents/codex.py` 里的版本号。
3. 跑 `python3 -m backend.agents.check`，真的跟 Codex 走一遍。
