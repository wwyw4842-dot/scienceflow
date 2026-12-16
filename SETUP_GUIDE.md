# ScienceFlow Backend 环境搭建指南

## ✅ 已完成的工作

### 1. PHP 8.3.37 安装完成
- **安装位置**：`C:\Users\HUAWEI\AppData\Local\Microsoft\WinGet\Packages\PHP.PHP.8.3_Microsoft.Winget.Source_8wekyb3d8bbwe`
- **版本**：PHP 8.3.37 (ZTS Visual C++ 2019 x64)
- **配置**：
  - ✅ OpenSSL 扩展已启用
  - ✅ extension_dir 已正确配置
  - ✅ php.ini 已从 development 模板复制

### 2. Composer 2.11.4 安装完成
- **安装位置**：`D:\AIBS\scienceflow-main\backend\composer`
- **版本**：Composer 2.11.4
- **状态**：✅ 正常工作

### 3. 环境配置脚本
- **文件**：`setup-env.bat`
- **用途**：快速配置 PHP 环境变量
- **使用**：双击运行即可

### 4. Laravel 初始化脚本
- **文件**：`init-laravel.ps1`
- **用途**：自动创建 Laravel 核心文件结构
- **使用**：在 PowerShell 中运行 `.\init-laravel.ps1`

---

## ⏳ 正在进行的工作

### Composer 依赖安装
- **命令**：`composer install --no-dev`
- **状态**：后台运行中
- **预计时间**：5-15 分钟（取决于网络速度）
- **将安装的包**：
  - Laravel Framework 10.x
  - Laravel Sanctum 3.x
  - OpenAI PHP Client 0.8.x
  - Symfony Process 6.x
  - 以及其他依赖包

---

## 📋 后续步骤（依赖安装完成后）

### 步骤 1：运行初始化脚本

在 PowerShell 中执行：

```powershell
cd D:\AIBS\scienceflow-main\backend
.\init-laravel.ps1
```

这将自动创建：
- `artisan` 启动文件
- `bootstrap/app.php` 配置文件
- `.env` 环境变量文件
- 必要的目录结构（storage, bootstrap 等）

### 步骤 2：生成应用密钥

```bash
php artisan key:generate
```

这会在 `.env` 文件中生成 `APP_KEY`。

### 步骤 3：确认后端骨架（已内置）

本仓库已包含完整的 Laravel 10 骨架，克隆后无需再手工创建：
- `bootstrap/app.php`：已绑定 HTTP/Console 内核与异常处理器
- `app/Http/Kernel.php`：已注册 `validate.role`、`role`、强制 JSON 等中间件
- `app/Providers/RouteServiceProvider.php`：已加载 `routes/api.php`（`/api/v1` 前缀）
- `config/`：已包含 auth、sanctum、cors、database、logging 等配置

### 步骤 4：建立数据库

确认 `.env` 中的 `DB_*` 指向一个可连接的 MySQL 后，运行迁移建表：

```bash
php artisan migrate
```

这会按 `database/migrations/` 创建全部业务表（用户与令牌、节点与关系、锚点、原话与槽位、运行与步骤、草稿、卡片、追溯与过期记录）。

可选：写入演示数据（三位固定成员 + 一条最小研究链路，仅用于本地联调）：

```bash
php artisan db:seed
```

验证连接（不依赖额外包）：

```bash
php artisan migrate:status
```

应列出上面各迁移且状态为 Ran，即表示连接与建表成功。

### 步骤 5：启动开发服务器

```bash
php artisan serve --host=127.0.0.1 --port=8000
```

访问 http://127.0.0.1:8000/api/v1/health 应该返回 JSON 响应。

---

## 🔧 常见问题排查

### 问题 1：PHP 命令找不到

**解决方案**：
```bash
# 方法1：使用 setup-env.bat
双击 backend/setup-env.bat

# 方法2：手动设置环境变量
set PATH=C:\Users\HUAWEI\AppData\Local\Microsoft\WinGet\Packages\PHP.PHP.8.3_Microsoft.Winget.Source_8wekyb3d8bbwe;%PATH%
```

### 问题 2：Composer 安装失败

**可能原因**：
- 网络连接问题
- OpenSSL 未启用
- PHP 版本不兼容

**解决方案**：
```bash
# 检查 OpenSSL
php -m | findstr openssl

# 清除缓存重试
php composer clear-cache
php composer install
```

### 问题 3：Laravel 核心文件缺失

**解决方案**：
运行初始化脚本：
```powershell
.\init-laravel.ps1
```

或从 Laravel 官方 GitHub 仓库复制核心文件。

### 问题 4：数据库连接失败

**检查清单**：
1. MySQL 服务是否运行
2. 数据库 `scienceflow` 是否存在
3. `.env` 中的数据库配置是否正确
4. 用户名密码是否正确

---

## 📁 项目结构（完成后）

```
backend/
├── app/
│   ├── Http/
│   │   ├── Controllers/     # ✅ 已完成（10个控制器）
│   │   └── Middleware/      # ✅ 已完成（ValidateRole / CheckRole / ForceJsonResponse）
│   ├── Models/              # ✅ 已完成（17个模型，User 支持 Sanctum 令牌）
│   ├── Services/            # ✅ 已完成（4个服务）
│   ├── Console/             # ✅ 已完成（Kernel）
│   ├── Exceptions/          # ✅ 已完成（Handler）
│   └── Providers/           # ✅ 已完成（App / RouteServiceProvider）
├── bootstrap/               # ✅ 已完成（app.php 内核绑定）
│   └── app.php
├── config/                  # ✅ 已完成
│   ├── auth.php / sanctum.php / cors.php
│   ├── database.php / logging.php / cache.php / queue.php / filesystems.php
├── database/
│   ├── migrations/          # ✅ 已完成（17张业务表 + 令牌表，共7个迁移）
│   └── seeders/             # ✅ 已完成（DatabaseSeeder 演示数据）
├── routes/
│   └── api.php              # ✅ 已完成（42个端点 + 登录发令牌）
├── storage/                 # ✅ 已完成（含各运行目录 .gitkeep 占位）
├── tests/                   # ✅ 部分完成
├── vendor/                  # ✅ 由 composer install 生成（不入库）
├── artisan                  # ✅ 已完成
├── composer.json            # ✅ 已完成
├── composer.lock            # ✅ 已完成
├── .env.example             # ✅ 已完成（真实 .env 不入库）
├── setup-env.bat            # ✅ 已完成
└── init-laravel.ps1         # ✅ 已完成
```

---

## 🎯 最终目标

完成所有步骤后，你将拥有：

1. ✅ 可运行的 Laravel 后端服务
2. ✅ 42 个 RESTful API 端点
3. ✅ 完整的数据库连接（MySQL scienceflow）
4. ✅ 角色权限验证系统
5. ✅ Skill 选择服务（含 LLM 集成）
6. ✅ SSE 实时推送功能
7. ✅ 协同卡片系统
8. ✅ 追溯事件记录

---

## 📞 技术支持

如果遇到问题，请检查：
1. PHP 版本是否为 8.3+
2. Composer 是否正常安装
3. MySQL 服务是否运行
4. 数据库 `scienceflow` 是否存在
5. `.env` 配置是否正确

**当前进度**：
- PHP + Composer：✅ 100%
- 依赖安装：✅ 已完成（`composer install`）
- Laravel 核心骨架：✅ 100%（内核 / Provider / config 齐备）
- 数据库迁移：✅ 100%（17 张业务表 + 令牌表，`php artisan migrate` 一键建库）
- 业务代码：✅ 100%
- 版本库清理：✅ vendor / 密钥 / 运行时缓存不再入库
