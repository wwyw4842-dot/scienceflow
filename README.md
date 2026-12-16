# ScienceFlow Backend - PHP/Laravel

科研工作流平台后端服务

## 📋 环境要求

- PHP >= 8.2
- Composer >= 2.0
- MySQL >= 8.0
- PDO MySQL 扩展
- OpenSSL 扩展

## 🚀 快速开始

### 1. 安装依赖

```bash
cd backend
composer install
```

### 2. 配置环境变量

复制 `.env.example` 为 `.env`：

```bash
cp .env.example .env
```

编辑 `.env` 文件，配置数据库连接：

```env
DB_CONNECTION=mysql
DB_HOST=127.0.0.1
DB_PORT=3306
DB_DATABASE=scienceflow
DB_USERNAME=root
DB_PASSWORD=sql2008

# AI 模型配置（可选）
OPENAI_API_KEY=your_openai_key
OPENAI_MODEL=gpt-4
```

### 3. 生成应用密钥

```bash
php artisan key:generate
```

### 4. 数据库迁移

由于已手动创建表结构，跳过迁移步骤。如需重新创建：

```bash
php artisan migrate:fresh --seed
```

### 5. 启动开发服务器

```bash
php artisan serve --host=127.0.0.1 --port=8000
```

访问：http://127.0.0.1:8000

## 📁 项目结构

```
backend/
├── app/
│   ├── Http/
│   │   ├── Controllers/     # API 控制器
│   │   └── Middleware/      # 中间件
│   ├── Models/              # Eloquent 模型（17张表）
│   ├── Services/            # 业务逻辑服务
│   │   ├── SkillService.php       # Skill选择服务
│   │   ├── StatsService.php       # 统计引擎服务
│   │   ├── CardService.php        # 卡片服务
│   │   └── TraceService.php       # 追溯服务
│   └── Validators/          # 自定义验证器
├── config/                  # 配置文件
├── database/
│   ├── migrations/          # 数据库迁移
│   └── seeders/             # 数据填充
├── routes/
│   └── api.php              # API 路由定义
├── tests/                   # 测试文件
└── composer.json
```

## 🔌 API 接口清单

### 用户与锚点
- `GET /api/users` - 获取用户列表
- `POST /api/anchors` - 创建/更新锚点
- `GET /api/anchors` - 获取所有锚点

### 研究节点
- `GET /api/nodes` - 获取节点列表
- `POST /api/nodes` - 创建节点
- `PUT /api/nodes/{id}` - 更新节点
- `DELETE /api/nodes/{id}` - 删除节点
- `POST /api/nodes/{id}/edges` - 添加节点关系

### 原话系统
- `POST /api/utterances` - 录入原话
- `POST /api/utterances/{id}/slots` - 添加槽位
- `GET /api/utterances` - 获取原话列表

### 运行流程
- `POST /api/runs` - 启动运行
- `GET /api/runs/{id}` - 获取运行详情
- `POST /api/runs/{id}/steps` - 添加步骤
- `POST /api/steps/{id}/decisions` - 记录Skill决策

### 产物管理
- `POST /api/artifacts` - 保存产物
- `GET /api/artifacts/{id}` - 获取产物

### 草稿系统
- `POST /api/drafts` - 生成草稿
- `POST /api/drafts/{id}/segs` - 添加片段
- `POST /api/drafts/{id}/checks` - 添加校验

### 协同卡片
- `GET /api/cards?to_role={role}` - 获取待处理卡片
- `POST /api/cards` - 创建卡片
- `PUT /api/cards/{id}` - 处理卡片
- `POST /api/cards/{id}/anchor-changes` - 记录锚点变更

### 追溯事件
- `POST /api/trace-events` - 记录追溯事件
- `GET /api/nodes/{id}/traces` - 获取节点追溯历史

### SSE 实时推送
- `GET /api/events` - SSE 事件流（需角色参数）

## 🧪 运行测试

```bash
# 运行所有测试
php artisan test

# 运行特定测试套件
php artisan test --testsuite=Unit
php artisan test --testsuite=Feature
```

## 🤖 AI 集成

### Skill 选择服务

位置：`app/Services/SkillService.php`

功能：
1. 前置硬过滤（代码执行）
2. LLM 决策（调用 OpenAI/Claude）
3. 后置红线校验

配置示例：

```php
$skillService = new SkillService([
    'model' => 'gpt-4',
    'temperature' => 0,
    'snippets' => [
        'conservative' => '默认保守学术语气',
        'threeLine' => '三线表与星号规范',
        // ...
    ]
]);

$decisions = $skillService->selectSnippets([
    'node_type' => 'interpret',
    'zone' => 'verify',
    'utterance' => '结论要写得鲜明有力',
    'anchors' => [...],
    'candidates' => [...]
]);
```

### 统计引擎集成

位置：`app/Services/StatsService.php`

支持：
- OLS 回归（statsmodels）
- PanelOLS 交叉复算（linearmodels）
- Sasabuchi U型检验（手写Python脚本）

调用方式：

```php
$statsService = new StatsService();
$result = $statsService->runPanelRegression([
    'data_file' => '/path/to/panel.csv',
    'y_var' => 'green_innovation',
    'x_var' => 'digital_economy',
    'controls' => ['size', 'age', 'lev'],
    'cluster' => 'firm_id'
]);
```

## 📝 开发规范

### 代码风格
- 遵循 PSR-12 规范
- 使用类型声明（strict_types）
- 方法注释使用 PHPDoc

### 错误处理
- 使用 Laravel 异常处理
- API 返回统一错误格式
- 记录详细日志到 `storage/logs`

### 安全注意事项
- 所有用户输入必须验证
- SQL 查询使用 Eloquent ORM（防注入）
- 敏感信息不写入日志
- API 密钥存储在环境变量

## 🔧 常见问题

### Q: 如何查看数据库表结构？
```bash
mysql -u root -psql2008 scienceflow -e "DESCRIBE users;"
```

### Q: 如何重置数据库？
```bash
php artisan migrate:fresh --seed
```

### Q: SSE 推送不工作？
检查：
1. PHP 是否启用 `output_buffering=Off`
2. Nginx/Apache 是否禁用缓冲
3. 浏览器是否支持 EventSource

## 📞 技术支持

- 项目文档：`../docs/`
- ER 图：`../docs/database/ER_DIAGRAM.md`
- 工程规格：`../docs/ScienceFlow_V1工程规格与1226倒排计划_v3定稿.md`
