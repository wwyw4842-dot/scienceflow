<?php

use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| Web Routes
|--------------------------------------------------------------------------
|
| ScienceFlow 前端为独立的 Vite 应用（frontend/ 目录），后端只提供 API。
| 这里仅保留根路径的服务状态说明。
|
*/

Route::get('/', function () {
    return response()->json([
        'name' => 'ScienceFlow API',
        'docs' => '/api/v1/health',
    ]);
});
