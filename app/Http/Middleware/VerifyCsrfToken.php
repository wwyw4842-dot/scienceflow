<?php

namespace App\Http\Middleware;

use Illuminate\Foundation\Http\Middleware\VerifyCsrfToken as Middleware;

/**
 * CSRF 校验。
 *
 * Bot 的公开问答端点走 Bearer/角色查询参数认证、由 validate.role + throttle 保护，
 * 且需要被 Vite 开发前端的跨源 fetch 直接调用（无 CSRF cookie），故在此排除。
 */
class VerifyCsrfToken extends Middleware
{
    protected $except = [
        'api/v1/bots/ask',
        'api/v1/bots/agent',
    ];
}
