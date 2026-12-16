@echo off
REM ScienceFlow Backend - Environment Setup Script
REM 将此文件放在 backend 目录，双击运行即可配置环境

setlocal

REM PHP 安装路径
set PHP_PATH=C:\Users\HUAWEI\AppData\Local\Microsoft\WinGet\Packages\PHP.PHP.8.3_Microsoft.Winget.Source_8wekyb3d8bbwe

REM 将 PHP 添加到 PATH
set PATH=%PHP_PATH%;%PATH%

echo ========================================
echo ScienceFlow Backend 环境已配置
echo ========================================
echo PHP 版本:
php -v | findstr "PHP"
echo.
echo Composer 版本:
php composer --version | findstr "Composer"
echo.
echo 现在可以运行以下命令：
echo   php composer install    - 安装 Laravel 依赖
echo   php artisan serve       - 启动开发服务器
echo.
pause
