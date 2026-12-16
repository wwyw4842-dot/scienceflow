<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\StreamedResponse;

class SSEController extends Controller
{
    /**
     * SSE 实时推送流
     * 
     * 注意：此端点不使用 JSON 响应，而是返回 text/event-stream
     */
    public function stream(Request $request): StreamedResponse
    {
        $role = $request->query('as');
        
        // 验证角色（虽然中间件已验证，但这里再次确认）
        if (!in_array($role, ['pi', 'jia', 'yi'])) {
            abort(403, 'Invalid role');
        }
        
        $response = new StreamedResponse(function () use ($role) {
            while (true) {
                // 检查连接是否仍然有效
                if (connection_aborted()) {
                    break;
                }
                
                // TODO: 从数据库或缓存中获取该角色的新事件
                // 这里只是示例，实际实现需要查询 cards、trace_events 等表
                
                $events = $this->getNewEventsForRole($role);
                
                foreach ($events as $event) {
                    echo "data: " . json_encode($event) . "\n\n";
                }
                
                // 发送心跳保持连接
                echo ": heartbeat\n\n";
                
                // 刷新输出缓冲
                if (function_exists('flush')) {
                    flush();
                }
                
                // 等待一段时间再检查新事件
                sleep(2);
            }
        });
        
        $response->headers->set('Content-Type', 'text/event-stream');
        $response->headers->set('Cache-Control', 'no-cache');
        $response->headers->set('Connection', 'keep-alive');
        $response->headers->set('X-Accel-Buffering', 'no'); // Nginx 禁用缓冲
        
        return $response;
    }
    
    /**
     * 获取指定角色的新事件
     * 
     * @param string $role 角色标识
     * @return array 事件数组
     */
    private function getNewEventsForRole(string $role): array
    {
        // TODO: 实现实际的事件查询逻辑
        // 示例：查询该角色待处理的卡片、新的追溯事件等
        
        return [];
    }
}
