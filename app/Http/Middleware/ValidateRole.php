<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * 角色验证中间件
 * 
 * 验证请求中的角色参数（?as=pi|jia|yi）是否合法
 * 并将角色信息注入到请求中供后续控制器使用
 */
class ValidateRole
{
    /**
     * 允许的角色列表
     */
    private const ALLOWED_ROLES = ['pi', 'jia', 'yi'];
    
    /**
     * Handle an incoming request.
     *
     * @param  \Illuminate\Http\Request  $request
     * @param  \Closure  $next
     * @return mixed
     */
    public function handle(Request $request, Closure $next)
    {
        // 从查询参数或请求头中获取角色
        $role = $request->query('as') ?? $request->header('X-User-Role');
        
        // 验证角色是否存在
        if (!$role) {
            return response()->json([
                'success' => false,
                'message' => '缺少角色参数。请在 URL 中添加 ?as=pi|jia|yi 或在请求头中添加 X-User-Role',
                'code' => 'MISSING_ROLE'
            ], Response::HTTP_UNAUTHORIZED);
        }
        
        // 验证角色是否合法
        if (!in_array($role, self::ALLOWED_ROLES, true)) {
            return response()->json([
                'success' => false,
                'message' => "无效的角色 '{$role}'。允许的值: pi, jia, yi",
                'code' => 'INVALID_ROLE',
                'allowed_roles' => self::ALLOWED_ROLES
            ], Response::HTTP_FORBIDDEN);
        }
        
        // 将角色注入到请求中，供控制器使用
        $request->merge(['authenticated_role' => $role]);
        
        // 继续处理请求
        return $next($request);
    }
}
