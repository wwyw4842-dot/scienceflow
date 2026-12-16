<?php

namespace App\Http\Controllers;

use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class UserController extends Controller
{
    /**
     * 获取用户列表
     */
    public function index(): JsonResponse
    {
        $users = User::orderBy('created_at', 'desc')->get();
        
        return response()->json([
            'success' => true,
            'data' => $users
        ]);
    }
    
    /**
     * 创建用户
     */
    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'role' => ['required', Rule::in(['pi', 'jia', 'yi'])],
            'name' => 'required|string|max:50',
        ]);
        
        $user = User::create([
            'id' => Str::uuid()->toString(),
            'role' => $validated['role'],
            'name' => $validated['name'],
        ]);
        
        return response()->json([
            'success' => true,
            'data' => $user,
            'message' => '用户创建成功'
        ], 201);
    }

    /**
     * 登录：按角色换取 Sanctum 访问令牌。
     *
     * ScienceFlow 为三人固定协作工具，没有口令体系；
     * 这里以 role 定位（或首次自动创建）成员，返回后续请求需携带的 Bearer 令牌。
     */
    public function login(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'role' => ['required', Rule::in(['pi', 'jia', 'yi'])],
            'name' => 'nullable|string|max:50',
        ]);

        $user = User::where('role', $validated['role'])->first();

        if (!$user) {
            $user = User::create([
                'id' => Str::uuid()->toString(),
                'role' => $validated['role'],
                'name' => $validated['name'] ?? $validated['role'],
            ]);
        }

        $token = $user->createToken('scienceflow-client')->plainTextToken;

        return response()->json([
            'success' => true,
            'data' => [
                'token' => $token,
                'user' => $user,
            ],
            'message' => '登录成功'
        ]);
    }
}
