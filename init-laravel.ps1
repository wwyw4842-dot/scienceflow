# ScienceFlow Backend - Laravel 项目初始化脚本
# 使用方法：在 PowerShell 中运行 .\init-laravel.ps1

$PHP_PATH = "C:\Users\HUAWEI\AppData\Local\Microsoft\WinGet\Packages\PHP.PHP.8.3_Microsoft.Winget.Source_8wekyb3d8bbwe"
$env:PATH = "$PHP_PATH;$env:PATH"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "ScienceFlow Backend 初始化" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""

# 检查 PHP
Write-Host "[1/6] 检查 PHP..." -ForegroundColor Yellow
php -v | Select-String "PHP"
if ($LASTEXITCODE -ne 0) {
    Write-Host "错误：PHP 未找到" -ForegroundColor Red
    exit 1
}

# 检查 Composer
Write-Host "[2/6] 检查 Composer..." -ForegroundColor Yellow
php composer --version | Select-String "Composer"
if ($LASTEXITCODE -ne 0) {
    Write-Host "错误：Composer 未找到" -ForegroundColor Red
    exit 1
}

# 创建必要的目录结构
Write-Host "[3/6] 创建 Laravel 目录结构..." -ForegroundColor Yellow
$dirs = @(
    "bootstrap",
    "storage/app",
    "storage/framework/cache",
    "storage/framework/sessions",
    "storage/framework/views",
    "storage/logs",
    "database/migrations",
    "database/seeders",
    "app/Console",
    "app/Exceptions",
    "app/Providers"
)

foreach ($dir in $dirs) {
    if (!(Test-Path $dir)) {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
    }
}

# 创建 artisan 文件
Write-Host "[4/6] 创建 artisan 启动文件..." -ForegroundColor Yellow
$artisanContent = @'
#!/usr/bin/env php
<?php

define('LARAVEL_START', microtime(true));

require __DIR__.'/vendor/autoload.php';

$app = require_once __DIR__.'/bootstrap/app.php';

$kernel = $app->make(Illuminate\Contracts\Console\Kernel::class);

$status = $kernel->handle(
    $input = new Symfony\Component\Console\Input\ArgvInput,
    new Symfony\Component\Console\Output\ConsoleOutput
);

$kernel->terminate($input, $status);

exit($status);
'@

Set-Content -Path "artisan" -Value $artisanContent -Encoding UTF8

# 创建 bootstrap/app.php
Write-Host "[5/6] 创建 bootstrap/app.php..." -ForegroundColor Yellow
$bootstrapContent = @'
<?php

use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(function ($routes) {
        $routes->middleware('api')
            ->prefix('api')
            ->group(base_path('routes/api.php'));
    })
    ->withMiddleware(function (Middleware $middleware) {
        //
    })
    ->withExceptions(function (Exceptions $exceptions) {
        //
    })->create();
'@

New-Item -ItemType Directory -Force -Path "bootstrap" | Out-Null
Set-Content -Path "bootstrap/app.php" -Value $bootstrapContent -Encoding UTF8

# 创建 .env 文件
Write-Host "[6/6] 创建 .env 配置文件..." -ForegroundColor Yellow
$envContent = @"
APP_NAME=ScienceFlow
APP_ENV=local
APP_KEY=
APP_DEBUG=true
APP_URL=http://localhost:8000

LOG_CHANNEL=stack
LOG_DEPRECATIONS_CHANNEL=null
LOG_LEVEL=debug

DB_CONNECTION=mysql
DB_HOST=127.0.0.1
DB_PORT=3306
DB_DATABASE=scienceflow
DB_USERNAME=root
DB_PASSWORD=sql2008

BROADCAST_DRIVER=log
CACHE_DRIVER=file
FILESYSTEM_DISK=local
QUEUE_CONNECTION=sync
SESSION_DRIVER=file
SESSION_LIFETIME=120

OPENAI_API_KEY=
"@

Set-Content -Path ".env" -Value $envContent -Encoding UTF8

Write-Host ""
Write-Host "========================================" -ForegroundColor Green
Write-Host "初始化完成！" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green
Write-Host ""
Write-Host "下一步：" -ForegroundColor Cyan
Write-Host "1. 运行: php composer install" -ForegroundColor White
Write-Host "2. 运行: php artisan key:generate" -ForegroundColor White
Write-Host "3. 运行: php artisan serve" -ForegroundColor White
Write-Host ""
