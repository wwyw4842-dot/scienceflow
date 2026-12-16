<?php

namespace App\Http\Controllers;

use App\Models\Anchor;
use Illuminate\Http\Request;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class AnchorController extends Controller
{
    /**
     * 获取所有锚点
     */
    public function index(): JsonResponse
    {
        $anchors = Anchor::orderBy('confirmed_at', 'desc')->get();
        
        return response()->json([
            'success' => true,
            'data' => $anchors
        ]);
    }
    
    /**
     * 获取单个锚点
     */
    public function show(string $id): JsonResponse
    {
        $anchor = Anchor::findOrFail($id);
        
        return response()->json([
            'success' => true,
            'data' => $anchor
        ]);
    }
    
    /**
     * 创建或更新锚点（upsert）
     */
    public function storeOrUpdate(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'anchor_type' => ['required', Rule::in(['question', 'hypothesis', 'measure', 'sample'])],
            'label' => 'required|string|max:100',
            'value' => 'required|string',
            'confirmed_at' => 'required|date',
        ]);
        
        // 检查是否已存在同类型的锚点
        $existing = Anchor::where('anchor_type', $validated['anchor_type'])->first();
        
        if ($existing) {
            // 更新现有锚点
            $existing->update([
                'value' => $validated['value'],
                'confirmed_at' => $validated['confirmed_at'],
            ]);
            
            $anchor = $existing->fresh();
            $message = '锚点更新成功';
        } else {
            // 创建新锚点
            $anchor = Anchor::create([
                'id' => Str::uuid()->toString(),
                'anchor_type' => $validated['anchor_type'],
                'label' => $validated['label'],
                'value' => $validated['value'],
                'confirmed_at' => $validated['confirmed_at'],
            ]);
            
            $message = '锚点创建成功';
        }
        
        return response()->json([
            'success' => true,
            'data' => $anchor,
            'message' => $message
        ], $existing ? 200 : 201);
    }
    
    /**
     * 更新锚点
     */
    public function update(Request $request, string $id): JsonResponse
    {
        $anchor = Anchor::findOrFail($id);
        
        $validated = $request->validate([
            'value' => 'sometimes|string',
            'confirmed_at' => 'sometimes|date',
        ]);
        
        $anchor->update($validated);
        
        return response()->json([
            'success' => true,
            'data' => $anchor->fresh(),
            'message' => '锚点更新成功'
        ]);
    }
}
