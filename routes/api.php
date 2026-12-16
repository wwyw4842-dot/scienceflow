<?php

use Illuminate\Support\Facades\Route;
use App\Http\Controllers\UserController;
use App\Http\Controllers\AnchorController;
use App\Http\Controllers\NodeController;
use App\Http\Controllers\UtteranceController;
use App\Http\Controllers\RunController;
use App\Http\Controllers\DraftController;
use App\Http\Controllers\CardController;
use App\Http\Controllers\TraceController;
use App\Http\Controllers\SSEController;

/*
|--------------------------------------------------------------------------
| ScienceFlow API Routes v1
|--------------------------------------------------------------------------
| 
| 所有路由统一添加：
| - API 版本前缀：/api/v1
| - 认证中间件：auth:sanctum（Laravel Sanctum Token 认证）
| - 角色验证中间件：validate.role（验证 ?as=pi|jia|yi 参数）
|
| 权限说明：
| - pi（导师）：所有操作权限，包括锚点确认、卡片拍板
| - jia（成员甲）：理论写作相关操作，不能修改锚点
| - yi（成员乙）：数据实证相关操作，不能修改锚点
*/

Route::prefix('api/v1')->middleware(['auth:sanctum', 'validate.role'])->group(function () {

    // ========== 用户与锚点 ==========
    
    Route::prefix('users')->group(function () {
        Route::get('/', [UserController::class, 'index']);
        Route::post('/', [UserController::class, 'store']);
    });

    Route::prefix('anchors')->group(function () {
        Route::get('/', [AnchorController::class, 'index']);
        Route::get('/{id}', [AnchorController::class, 'show']);
        Route::post('/', [AnchorController::class, 'storeOrUpdate']);
        Route::put('/{id}', [AnchorController::class, 'update'])
            ->middleware('role:pi'); // 仅导师可修改锚点
    });

    // ========== 研究节点 ==========
    
    Route::prefix('nodes')->group(function () {
        Route::get('/', [NodeController::class, 'index']);
        Route::get('/{id}', [NodeController::class, 'show']);
        Route::post('/', [NodeController::class, 'store']);
        Route::put('/{id}', [NodeController::class, 'update']);
        Route::delete('/{id}', [NodeController::class, 'destroy']);
        
        // 节点关系（edges）作为 nodes 的嵌套子资源
        Route::prefix('{nodeId}')->group(function () {
            Route::post('/edges', [NodeController::class, 'addEdge']);
            Route::delete('/edges/{edgeId}', [NodeController::class, 'removeEdge']);
        });
    });

    // ========== 原话系统 ==========
    
    Route::prefix('utterances')->group(function () {
        Route::get('/', [UtteranceController::class, 'index']);
        Route::get('/{id}', [UtteranceController::class, 'show']);
        Route::post('/', [UtteranceController::class, 'store']);
        
        Route::prefix('{utteranceId}')->group(function () {
            Route::post('/slots', [UtteranceController::class, 'addSlots']);
            Route::post('/confirm', [UtteranceController::class, 'confirm']);
        });
    });

    // ========== 运行流程 ==========
    
    Route::prefix('runs')->group(function () {
        Route::get('/', [RunController::class, 'index']);
        Route::get('/{id}', [RunController::class, 'show']);
        Route::post('/', [RunController::class, 'store']); // 统一为 store
        
        // steps 作为 runs 的嵌套子资源
        Route::prefix('{runId}/steps')->group(function () {
            Route::post('/', [RunController::class, 'addStep']);
            
            // decisions 作为 steps 的嵌套子资源
            Route::prefix('{stepId}/decisions')->group(function () {
                Route::post('/', [RunController::class, 'addDecision']);
            });
        });
    });

    // ========== 产物管理 ==========
    
    Route::prefix('artifacts')->group(function () {
        Route::get('/', [\App\Http\Controllers\ArtifactController::class, 'index']);
        Route::get('/{id}', [\App\Http\Controllers\ArtifactController::class, 'show']);
        Route::post('/', [\App\Http\Controllers\ArtifactController::class, 'store']);
    });

    // ========== 草稿系统 ==========
    
    Route::prefix('drafts')->group(function () {
        Route::get('/', [DraftController::class, 'index']);
        Route::get('/{id}', [DraftController::class, 'show']);
        Route::post('/', [DraftController::class, 'store']); // 统一为 store
        
        Route::prefix('{draftId}')->group(function () {
            Route::post('/segs', [DraftController::class, 'addSegments']);
            Route::post('/checks', [DraftController::class, 'addChecks']);
            Route::post('/adopt', [DraftController::class, 'adopt']);
        });
    });

    // ========== 协同卡片 ==========
    
    Route::prefix('cards')->group(function () {
        Route::get('/', [CardController::class, 'index']);
        Route::get('/{id}', [CardController::class, 'show']);
        Route::post('/', [CardController::class, 'store']); // 统一为 store
        Route::put('/{id}', [CardController::class, 'update']); // 统一为 update
        
        // anchor-changes 作为 cards 的嵌套子资源
        Route::prefix('{cardId}/anchor-changes')->group(function () {
            Route::post('/', [CardController::class, 'addAnchorChange']);
        });
    });

    // ========== 追溯事件 ==========
    
    Route::prefix('trace-events')->group(function () {
        Route::get('/', [TraceController::class, 'index']);
        Route::post('/', [TraceController::class, 'store']); // 统一为 store
        Route::get('/nodes/{nodeId}', [TraceController::class, 'getNodeTraces']);
    });

    // ========== SSE 实时推送 ==========
    // 注意：SSE 端点需要特殊处理，不能使用常规 JSON 响应
    Route::get('/events', [SSEController::class, 'stream'])
        ->withoutMiddleware(['auth:sanctum']) // SSE 使用查询参数验证，不用 Token
        ->middleware('validate.role'); // 但仍需验证角色

});

// ========== 健康检查（公开端点，无需认证）==========
Route::get('/api/v1/health', function () {
    return response()->json([
        'status' => 'ok',
        'timestamp' => now()->toIso8601String(),
        'version' => 'v1',
    ])->header('Cache-Control', 'no-cache, no-store, must-revalidate');
})->middleware('throttle:10,1'); // 限流：每分钟最多10次请求

// ========== 登录发令牌（公开端点）==========
// 换取 Bearer 令牌后，再访问上方需要 auth:sanctum 的业务接口。
Route::post('/api/v1/auth/login', [UserController::class, 'login'])
    ->middleware('throttle:20,1');

// ========== Bot 聊天问答（DeepSeek，公开端点但限流）==========
// 前端脚本答不上的问题转给这里；未配置 DEEPSEEK_API_KEY 时返回 NO_KEY，前端自动退回演示脚本。
Route::post('/api/v1/bots/ask', [\App\Http\Controllers\BotAskController::class, 'ask'])
    ->middleware(['validate.role', 'throttle:10,1']);

// ========== Bot 真 Agent（带只读工具循环，可查真实数据库）==========
Route::post('/api/v1/bots/agent', [\App\Http\Controllers\BotAskController::class, 'agent'])
    ->middleware(['validate.role', 'throttle:8,1']);
