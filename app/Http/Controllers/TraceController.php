<?php

namespace App\Http\Controllers;

use App\Models\TraceEvent;
use Illuminate\Http\Request;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class TraceController extends Controller
{
    /**
     * 获取追溯事件列表
     */
    public function index(Request $request): JsonResponse
    {
        $nodeId = $request->query('node_id');
        $kind = $request->query('kind');
        $branch = $request->query('branch');
        
        $query = TraceEvent::with(['node', 'draft']);
        
        if ($nodeId) {
            $query->where('node_id', $nodeId);
        }
        
        if ($kind) {
            $query->where('event_kind', $kind);
        }
        
        if ($branch) {
            $query->where('branch', $branch);
        }
        
        $events = $query->orderBy('occurred_at', 'desc')->paginate(50);
        
        return response()->json([
            'success' => true,
            'data' => $events->items(),
            'meta' => [
                'current_page' => $events->currentPage(),
                'per_page' => $events->perPage(),
                'total' => $events->total(),
            ]
        ]);
    }
    
    /**
     * 记录追溯事件
     */
    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'node_id' => 'required|string|exists:nodes,id',
            'event_kind' => ['required', Rule::in(['say', 'gate', 'write', 'check', 'code', 'recheck', 'rejudge', 'wait', 'decide', 'final'])],
            'branch' => ['required', Rule::in(['A', 'B'])],
            'by_role' => ['nullable', Rule::in(['pi', 'jia', 'yi'])],
            'title' => 'required|string|max:200',
            'detail' => 'required|string',
            'quote' => 'nullable|string',
            'draft_id' => 'nullable|string|exists:drafts,id',
            'occurred_at' => 'required|date',
        ]);
        
        $event = TraceEvent::create([
            'id' => Str::uuid()->toString(),
            'node_id' => $validated['node_id'],
            'event_kind' => $validated['event_kind'],
            'branch' => $validated['branch'],
            'by_role' => $validated['by_role'] ?? null,
            'title' => $validated['title'],
            'detail' => $validated['detail'],
            'quote' => $validated['quote'] ?? null,
            'draft_id' => $validated['draft_id'] ?? null,
            'occurred_at' => $validated['occurred_at'],
        ]);
        
        return response()->json([
            'success' => true,
            'data' => $event,
            'message' => '追溯事件记录成功'
        ], 201);
    }
    
    /**
     * 获取节点的追溯历史
     */
    public function getNodeTraces(string $nodeId): JsonResponse
    {
        $branch = request()->query('branch');
        
        $query = TraceEvent::where('node_id', $nodeId)
            ->with(['draft']);
        
        if ($branch) {
            $query->where('branch', $branch);
        }
        
        $events = $query->orderBy('occurred_at', 'asc')->get();
        
        return response()->json([
            'success' => true,
            'data' => $events
        ]);
    }
}
