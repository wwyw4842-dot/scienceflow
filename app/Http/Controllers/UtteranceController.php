<?php

namespace App\Http\Controllers;

use App\Models\Utterance;
use App\Models\Slot;
use Illuminate\Http\Request;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class UtteranceController extends Controller
{
    /**
     * 获取原话列表
     */
    public function index(Request $request): JsonResponse
    {
        $byRole = $request->query('by_role');
        $confirmed = $request->query('confirmed');
        
        $query = Utterance::with('slots');
        
        if ($byRole) {
            $query->where('by_role', $byRole);
        }
        
        if ($confirmed !== null) {
            $query->where('confirmed', $confirmed === 'true' || $confirmed === '1');
        }
        
        $utterances = $query->orderBy('created_at', 'desc')->paginate(20);
        
        return response()->json([
            'success' => true,
            'data' => $utterances->items(),
            'meta' => [
                'current_page' => $utterances->currentPage(),
                'per_page' => $utterances->perPage(),
                'total' => $utterances->total(),
            ]
        ]);
    }
    
    /**
     * 获取单个原话
     */
    public function show(string $id): JsonResponse
    {
        $utterance = Utterance::with('slots')->findOrFail($id);
        
        return response()->json([
            'success' => true,
            'data' => $utterance
        ]);
    }
    
    /**
     * 录入原话
     */
    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'by_role' => ['required', Rule::in(['pi', 'jia', 'yi'])],
            'relayed_by' => ['nullable', Rule::in(['pi', 'jia', 'yi'])],
            'text' => 'required|string',
            'spoken_at' => 'required|string|max:50',
            'where_said' => 'required|string|max:100',
            'slots' => 'array',
            'slots.*.id' => ['required_with:slots', Rule::in(['strength', 'object', 'model'])],
            'slots.*.label' => 'required_with:slots|string',
            'slots.*.value' => 'required_with:slots|string',
        ]);
        
        $utterance = Utterance::create([
            'id' => Str::uuid()->toString(),
            'by_role' => $validated['by_role'],
            'relayed_by' => $validated['relayed_by'] ?? null,
            'text' => $validated['text'],
            'spoken_at' => $validated['spoken_at'],
            'where_said' => $validated['where_said'],
            'confirmed' => false,
        ]);
        
        // 如果有槽位，一并创建
        if (!empty($validated['slots'])) {
            foreach ($validated['slots'] as $slotData) {
                Slot::create([
                    'id' => Str::uuid()->toString(),
                    'utterance_id' => $utterance->id,
                    'slot_type' => $slotData['id'],
                    'label' => $slotData['label'],
                    'value' => $slotData['value'],
                ]);
            }
        }
        
        return response()->json([
            'success' => true,
            'data' => $utterance->load('slots'),
            'message' => '原话录入成功'
        ], 201);
    }
    
    /**
     * 为原话添加槽位
     */
    public function addSlots(Request $request, string $utteranceId): JsonResponse
    {
        $utterance = Utterance::findOrFail($utteranceId);
        
        $validated = $request->validate([
            'slots' => 'required|array',
            'slots.*.id' => ['required', Rule::in(['strength', 'object', 'model'])],
            'slots.*.label' => 'required|string',
            'slots.*.value' => 'required|string',
        ]);
        
        $createdSlots = [];
        foreach ($validated['slots'] as $slotData) {
            $slot = Slot::create([
                'id' => Str::uuid()->toString(),
                'utterance_id' => $utteranceId,
                'slot_type' => $slotData['id'],
                'label' => $slotData['label'],
                'value' => $slotData['value'],
            ]);
            $createdSlots[] = $slot;
        }
        
        return response()->json([
            'success' => true,
            'data' => $createdSlots,
            'message' => '槽位添加成功'
        ], 201);
    }
    
    /**
     * 确认原话
     */
    public function confirm(string $utteranceId): JsonResponse
    {
        $utterance = Utterance::findOrFail($utteranceId);
        $utterance->update(['confirmed' => true]);
        
        return response()->json([
            'success' => true,
            'data' => $utterance,
            'message' => '原话已确认'
        ]);
    }
}
