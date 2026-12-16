<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * 角色权限检查中间件
 * 
 * 用于限制特定路由只能被指定角色访问
 * 用法：->middleware('role:pi,jia') 或 ->middleware('role:pi')
 */
class CheckRole
{
    /**
     * Handle an incoming request.
     *
     * @param  \Illuminate\Http\Request  $request
     * @param  \Closure  $next
     * @param  string  ...$roles  允许的角色列表
     * @return mixed
     */
    public function handle(Request $request, Closure $next, ...$roles)
    {
        // 从请求中获取已验证的角色（由 ValidateRole 中间件注入）
        $userRole = $request->input('authenticated_role');
        
        if (!$userRole) {
            return response()->json([
                'success' => false,
                'message' => '未通过角色验证。请先通过 validate.role 中间件',
                'code' => 'ROLE_NOT_VALIDATED'
            ], Response::HTTP_UNAUTHORIZED);
        }
        
        // 检查用户角色是否在允许列表中
        if (!in_array($userRole, $roles, true)) {
            return response()->json([
                'success' => false,
                'message' => "角色 '{$userRole}' 无权访问此资源。需要的角色: " . implode(', ', $roles),
                'code' => 'INSUFFICIENT_PERMISSIONS',
                'required_roles' => $roles,
                'your_role' => $userRole
            ], Response::HTTP_FORBIDDEN);
        }
        
        // 角色权限验证通过，继续处理请求
        return $next($request);
    }
}
