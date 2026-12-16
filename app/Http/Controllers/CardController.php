<?php

namespace App\Http\Controllers;

use App\Models\Card;
use App\Models\CardAnchorChange;
use Illuminate\Http\Request;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class CardController extends Controller
{
    /**
     * 获取卡片列表（按角色过滤）
     */
    public function index(Request $request): JsonResponse
    {
        $toRole = $request->query('to_role');
        $status = $request->query('status');
        $type = $request->query('type');
        
        $query = Card::with(['anchorChanges', 'node']);
        
        if ($toRole) {
            $query->where('to_role', $toRole);
        }
        
        if ($status) {
            $query->where('status', $status);
        }
        
        if ($type) {
            $query->where('card_type', $type);
        }
        
        $cards = $query->orderBy('created_at', 'desc')->paginate(20);
        
        return response()->json([
            'success' => true,
            'data' => $cards->items(),
            'meta' => [
                'current_page' => $cards->currentPage(),
                'per_page' => $cards->perPage(),
                'total' => $cards->total(),
            ]
        ]);
    }
    
    /**
     * 获取单个卡片
     */
    public function show(string $id): JsonResponse
    {
        $card = Card::with(['anchorChanges', 'node'])->findOrFail($id);
        
        return response()->json([
            'success' => true,
            'data' => $card
        ]);
    }
    
    /**
     * 创建卡片
     */
    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'card_type' => ['required', Rule::in(['review', 'signoff', 'conflict', 'handoff', 'stale'])],
            'card_kind' => ['required', Rule::in(['relay', 'override', 'abReview', 'applyNote', 'signoff', 'anchor', 'abConflict', 'handoff', 'handoffReturn', 'stale'])],
            'from_role' => ['required', Rule::in(['pi', 'jia', 'yi'])],
            'to_role' => ['required', Rule::in(['pi', 'jia', 'yi'])],
            'title' => 'required|string|max:200',
            'body' => 'required|string',
            'note' => 'nullable|string',
            'node_id' => 'nullable|string|exists:nodes,id',
        ]);
        
        $card = Card::create([
            'id' => Str::uuid()->toString(),
            'card_type' => $validated['card_type'],
            'card_kind' => $validated['card_kind'],
            'from_role' => $validated['from_role'],
            'to_role' => $validated['to_role'],
            'title' => $validated['title'],
            'body' => $validated['body'],
            'note' => $validated['note'] ?? null,
            'status' => 'open',
            'node_id' => $validated['node_id'] ?? null,
        ]);
        
        return response()->json([
            'success' => true,
            'data' => $card,
            'message' => '卡片创建成功'
        ], 201);
    }
    
    /**
     * 处理卡片（更新状态）
     */
    public function update(Request $request, string $id): JsonResponse
    {
        $card = Card::findOrFail($id);
        
        $validated = $request->validate([
            'status' => ['sometimes', Rule::in(['draft', 'open', 'done'])],
            'result' => 'nullable|string',
        ]);
        
        $updateData = $validated;
        
        if (isset($validated['status']) && $validated['status'] === 'done') {
            $updateData['done_at'] = now();
        }
        
        $card->update($updateData);
        
        return response()->json([
            'success' => true,
            'data' => $card->fresh(),
            'message' => '卡片处理成功'
        ]);
    }
    
    /**
     * 添加锚点变更记录
     */
    public function addAnchorChange(Request $request, string $cardId): JsonResponse
    {
        $card = Card::findOrFail($cardId);
        
        $validated = $request->validate([
            'anchor_type' => ['required', Rule::in(['question', 'hypothesis', 'measure', 'sample'])],
            'before_value' => 'required|string',
            'after_value' => 'required|string',
            'reason' => 'required|string',
        ]);
        
        $change = CardAnchorChange::create([
            'id' => Str::uuid()->toString(),
            'card_id' => $cardId,
            'anchor_type' => $validated['anchor_type'],
            'before_value' => $validated['before_value'],
            'after_value' => $validated['after_value'],
            'reason' => $validated['reason'],
        ]);
        
        return response()->json([
            'success' => true,
            'data' => $change,
            'message' => '锚点变更记录成功'
        ], 201);
    }
}
