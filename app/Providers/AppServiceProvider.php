<?php

namespace App\Providers;

use Illuminate\Support\ServiceProvider;
use Laravel\Sanctum\Sanctum;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        // 本项目 users.id 为 UUID 字符串，Sanctum 默认迁移的
        // tokenable_id 是自增整型，无法存放 UUID。
        // 忽略包内迁移，改由 database/migrations 中的同名迁移建表。
        Sanctum::ignoreMigrations();
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        //
    }
}
