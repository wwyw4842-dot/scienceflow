<?php

namespace App\Http\Controllers;

use App\Models\Node;
use App\Models\Edge;
use Illuminate\Http\Request;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class NodeController extends Controller
{
    /**
     * 获取所有节点
     */
    public function index(Request $request): JsonResponse
    {
        $zone = $request->query('zone');
        $owner = $request->query('owner');
        $page = $request->query('page', 1);
        $perPage = $request->query('per_page', 20);
        
        $query = Node::query();
        
        if ($zone) {
            $query->where('zone', $zone);
        }
        
        if ($owner) {
            $query->where('owner', $owner);
        }
        
        $nodes = $query->orderBy('created_at', 'desc')
            ->paginate($perPage, ['*'], 'page', $page);
        
        return response()->json([
            'success' => true,
            'data' => $nodes->items(),
            'meta' => [
                'current_page' => $nodes->currentPage(),
                'per_page' => $nodes->perPage(),
                'total' => $nodes->total(),
                'last_page' => $nodes->lastPage(),
            ]
        ]);
    }
    
    /**
     * 获取单个节点
     */
    public function show(string $id): JsonResponse
    {
        $node = Node::with(['outgoingEdges', 'incomingEdges'])->findOrFail($id);
        
        return response()->json([
            'success' => true,
            'data' => $node
        ]);
    }
    
    /**
     * 创建新节点
     */
    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'title' => 'required|string|max:200',
            'zone' => ['required', Rule::in(['explore', 'verify'])],
            'owner' => ['required', Rule::in(['pi', 'jia', 'yi'])],
            'reviewer' => ['nullable', Rule::in(['pi', 'jia', 'yi'])],
            'x' => 'integer|min:0',
            'y' => 'integer|min:0',
            'is_custom' => 'boolean',
        ]);
        
        $node = Node::create([
            'id' => Str::uuid()->toString(),
            'title' => $validated['title'],
            'zone' => $validated['zone'],
            'owner' => $validated['owner'],
            'reviewer' => $validated['reviewer'] ?? null,
            'x' => $validated['x'] ?? 0,
            'y' => $validated['y'] ?? 0,
            'is_custom' => $validated['is_custom'] ?? false,
            'phase' => 'empty',
        ]);
        
        return response()->json([
            'success' => true,
            'data' => $node,
            'message' => '节点创建成功'
        ], 201);
    }
    
    /**
     * 更新节点
     */
    public function update(Request $request, string $id): JsonResponse
    {
        $node = Node::findOrFail($id);
        
        $validated = $request->validate([
            'title' => 'sometimes|string|max:200',
            'zone' => ['sometimes', Rule::in(['explore', 'verify'])],
            'owner' => ['sometimes', Rule::in(['pi', 'jia', 'yi'])],
            'reviewer' => ['nullable', Rule::in(['pi', 'jia', 'yi'])],
            'x' => 'integer|min:0',
            'y' => 'integer|min:0',
            'phase' => ['sometimes', Rule::in(['empty', 'unrecorded', 'blocked', 'passed', 'forked', 'decided', 'signoff', 'final'])],
        ]);
        
        $node->update($validated);
        
        return response()->json([
            'success' => true,
            'data' => $node->fresh(),
            'message' => '节点更新成功'
        ]);
    }
    
    /**
     * 删除节点
     */
    public function destroy(string $id): JsonResponse
    {
        $node = Node::findOrFail($id);
        $node->delete();
        
        return response()->json([
            'success' => true,
            'message' => '节点已删除'
        ]);
    }
    
    /**
     * 添加节点关系
     */
    public function addEdge(Request $request, string $nodeId): JsonResponse
    {
        $node = Node::findOrFail($nodeId);
        
        $validated = $request->validate([
            'target_id' => 'required|string|exists:nodes,id',
        ]);
        
        // 防止自环
        if ($validated['target_id'] === $nodeId) {
            return response()->json([
                'success' => false,
                'message' => '不能创建指向自身的边'
            ], 422);
        }
        
        // 检查是否已存在相同的边
        $existingEdge = Edge::where('source_id', $nodeId)
            ->where('target_id', $validated['target_id'])
            ->first();
        
        if ($existingEdge) {
            return response()->json([
                'success' => false,
                'message' => '该节点关系已存在'
            ], 409);
        }
        
        $edge = Edge::create([
            'id' => Str::uuid()->toString(),
            'source_id' => $nodeId,
            'target_id' => $validated['target_id'],
        ]);
        
        return response()->json([
            'success' => true,
            'data' => $edge,
            'message' => '节点关系创建成功'
        ], 201);
    }
    
    /**
     * 删除节点关系
     */
    public function removeEdge(string $nodeId, string $edgeId): JsonResponse
    {
        $edge = Edge::where('id', $edgeId)
            ->where('source_id', $nodeId)
            ->firstOrFail();
        
        $edge->delete();
        
        return response()->json([
            'success' => true,
            'message' => '节点关系已删除'
        ]);
    }
}
