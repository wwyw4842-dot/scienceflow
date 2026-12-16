<?php

namespace App\Http\Controllers;

use App\Models\Draft;
use App\Models\DraftSeg;
use App\Models\DraftCheck;
use Illuminate\Http\Request;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class DraftController extends Controller
{
    /**
     * 获取草稿列表
     */
    public function index(Request $request): JsonResponse
    {
        $nodeId = $request->query('node_id');
        $branch = $request->query('branch');
        
        $query = Draft::with(['segments', 'checks']);
        
        if ($nodeId) {
            $query->where('node_id', $nodeId);
        }
        
        if ($branch) {
            $query->where('branch', $branch);
        }
        
        $drafts = $query->orderBy('generated_at', 'desc')->paginate(20);
        
        return response()->json([
            'success' => true,
            'data' => $drafts->items(),
            'meta' => [
                'current_page' => $drafts->currentPage(),
                'per_page' => $drafts->perPage(),
                'total' => $drafts->total(),
            ]
        ]);
    }
    
    /**
     * 获取单个草稿
     */
    public function show(string $id): JsonResponse
    {
        $draft = Draft::with(['segments', 'checks'])->findOrFail($id);
        
        return response()->json([
            'success' => true,
            'data' => $draft
        ]);
    }
    
    /**
     * 创建草稿
     */
    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'draft_version' => ['required', Rule::in(['v1', 'v2', 'B', 'v3'])],
            'branch' => ['required', Rule::in(['A', 'B'])],
            'node_id' => 'required|string|exists:nodes,id',
            'adherence' => ['required', Rule::in(['ok', 'drift', 'rejudged'])],
            'generated_at' => 'required|date',
        ]);
        
        $draft = Draft::create([
            'id' => Str::uuid()->toString(),
            'draft_version' => $validated['draft_version'],
            'branch' => $validated['branch'],
            'node_id' => $validated['node_id'],
            'adherence' => $validated['adherence'],
            'generated_at' => $validated['generated_at'],
        ]);
        
        return response()->json([
            'success' => true,
            'data' => $draft,
            'message' => '草稿创建成功'
        ], 201);
    }
    
    /**
     * 添加草稿片段
     */
    public function addSegments(Request $request, string $draftId): JsonResponse
    {
        $draft = Draft::findOrFail($draftId);
        
        $validated = $request->validate([
            'segments' => 'required|array',
            'segments.*.seg_type' => ['required', Rule::in(['text', 'ref', 'mark'])],
            'segments.*.content' => 'nullable|string',
            'segments.*.artifact_ref' => 'nullable|string|max:100',
            'segments.*.mark_type' => ['nullable', Rule::in(['a', 'b'])],
            'segments.*.order_num' => 'integer|min:0',
        ]);
        
        $createdSegs = [];
        foreach ($validated['segments'] as $index => $segData) {
            $seg = DraftSeg::create([
                'id' => Str::uuid()->toString(),
                'draft_id' => $draftId,
                'seg_type' => $segData['seg_type'],
                'content' => $segData['content'] ?? null,
                'artifact_ref' => $segData['artifact_ref'] ?? null,
                'mark_type' => $segData['mark_type'] ?? null,
                'order_num' => $segData['order_num'] ?? $index,
            ]);
            $createdSegs[] = $seg;
        }
        
        return response()->json([
            'success' => true,
            'data' => $createdSegs,
            'message' => '片段添加成功'
        ], 201);
    }
    
    /**
     * 添加草稿校验
     */
    public function addChecks(Request $request, string $draftId): JsonResponse
    {
        $draft = Draft::findOrFail($draftId);
        
        $validated = $request->validate([
            'checks' => 'required|array',
            'checks.*.check_type' => ['required', Rule::in(['backlink', 'claim', 'unit'])],
            'checks.*.is_ok' => 'required|boolean',
            'checks.*.is_deferred' => 'boolean',
        ]);
        
        $createdChecks = [];
        foreach ($validated['checks'] as $checkData) {
            $check = DraftCheck::create([
                'id' => Str::uuid()->toString(),
                'draft_id' => $draftId,
                'check_type' => $checkData['check_type'],
                'is_ok' => $checkData['is_ok'],
                'is_deferred' => $checkData['is_deferred'] ?? false,
            ]);
            $createdChecks[] = $check;
        }
        
        return response()->json([
            'success' => true,
            'data' => $createdChecks,
            'message' => '校验添加成功'
        ], 201);
    }
    
    /**
     * 采纳草稿
     */
    public function adopt(string $draftId): JsonResponse
    {
        $draft = Draft::findOrFail($draftId);
        
        // TODO: 实现采纳逻辑（更新节点的 adopted_draft_id）
        
        return response()->json([
            'success' => true,
            'data' => $draft,
            'message' => '草稿已采纳'
        ]);
    }
}
