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
}
