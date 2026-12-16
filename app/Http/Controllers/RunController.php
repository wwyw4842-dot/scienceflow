<?php

namespace App\Http\Controllers;

use App\Models\Run;
use App\Models\Step;
use App\Models\SkillDecision;
use Illuminate\Http\Request;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class RunController extends Controller
{
    /**
     * 获取运行列表
     */
    public function index(Request $request): JsonResponse
    {
        $nodeId = $request->query('node_id');
        $status = $request->query('status');
        
        $query = Run::with(['steps.decisions']);
        
        if ($nodeId) {
            $query->where('node_id', $nodeId);
        }
        
        if ($status) {
            $query->where('status', $status);
        }
        
        $runs = $query->orderBy('created_at', 'desc')->paginate(20);
        
        return response()->json([
            'success' => true,
            'data' => $runs->items(),
            'meta' => [
                'current_page' => $runs->currentPage(),
                'per_page' => $runs->perPage(),
                'total' => $runs->total(),
            ]
        ]);
    }
    
    /**
     * 获取运行详情
     */
    public function show(string $id): JsonResponse
    {
        $run = Run::with(['steps.decisions', 'artifacts'])->findOrFail($id);
        
        return response()->json([
            'success' => true,
            'data' => $run
        ]);
    }
    
    /**
     * 启动运行
     */
    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'node_id' => 'required|string|exists:nodes,id',
            'flow_name' => 'required|string|max:100',
        ]);
        
        $run = Run::create([
            'id' => Str::uuid()->toString(),
            'node_id' => $validated['node_id'],
            'flow_name' => $validated['flow_name'],
            'status' => 'pending',
        ]);
        
        return response()->json([
            'success' => true,
            'data' => $run,
            'message' => '运行已创建'
        ], 201);
    }
    
    /**
     * 添加步骤
     */
    public function addStep(Request $request, string $runId): JsonResponse
    {
        $run = Run::findOrFail($runId);
        
        $validated = $request->validate([
            'step_type' => ['required', Rule::in(['code', 'llm', 'check'])],
            'title' => 'required|string|max:200',
            'detail' => 'nullable|string',
            'order_num' => 'integer|min:0',
        ]);
        
        // 获取当前最大 order_num
        $maxOrder = Step::where('run_id', $runId)->max('order_num') ?? 0;
        
        $step = Step::create([
            'id' => Str::uuid()->toString(),
            'run_id' => $runId,
            'step_type' => $validated['step_type'],
            'title' => $validated['title'],
            'detail' => $validated['detail'] ?? null,
            'status' => 'pending',
            'order_num' => $validated['order_num'] ?? ($maxOrder + 1),
        ]);
        
        return response()->json([
            'success' => true,
            'data' => $step,
            'message' => '步骤添加成功'
        ], 201);
    }
    
    /**
     * 添加 Skill 决策
     */
    public function addDecision(Request $request, string $runId, string $stepId): JsonResponse
    {
        // 验证 step 属于该 run
        $step = Step::where('run_id', $runId)->findOrFail($stepId);
        
        $validated = $request->validate([
            'snippet_id' => ['required', Rule::in(['conservative', 'threeLine', 'coefReport', 'litExpand', 'turningPoint', 'logUnit'])],
            'strength' => ['required', Rule::in(['default', 'suggest', 'off'])],
            'decided_by' => ['required', Rule::in(['llm', 'code', 'rule', 'human'])],
            'reason' => 'required|string',
            'is_overridden' => 'boolean',
        ]);
        
        $decision = SkillDecision::create([
            'id' => Str::uuid()->toString(),
            'step_id' => $stepId,
            'snippet_id' => $validated['snippet_id'],
            'strength' => $validated['strength'],
            'decided_by' => $validated['decided_by'],
            'reason' => $validated['reason'],
            'is_overridden' => $validated['is_overridden'] ?? false,
        ]);
        
        return response()->json([
            'success' => true,
            'data' => $decision,
            'message' => 'Skill决策记录成功'
        ], 201);
    }
}
