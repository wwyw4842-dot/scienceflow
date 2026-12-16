<?php

namespace App\Http\Controllers;

use App\Models\Artifact;
use Illuminate\Http\Request;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class ArtifactController extends Controller
{
    /**
     * 获取产物列表
     */
    public function index(Request $request): JsonResponse
    {
        $runId = $request->query('run_id');
        $type = $request->query('type');
        
        $query = Artifact::query();
        
        if ($runId) {
            $query->where('run_id', $runId);
        }
        
        if ($type) {
            $query->where('artifact_type', $type);
        }
        
        $artifacts = $query->orderBy('created_at', 'desc')->paginate(20);
        
        return response()->json([
            'success' => true,
            'data' => $artifacts->items(),
            'meta' => [
                'current_page' => $artifacts->currentPage(),
                'per_page' => $artifacts->perPage(),
                'total' => $artifacts->total(),
            ]
        ]);
    }
    
    /**
     * 获取单个产物
     */
    public function show(string $id): JsonResponse
    {
        $artifact = Artifact::findOrFail($id);
        
        return response()->json([
            'success' => true,
            'data' => $artifact
        ]);
    }
    
    /**
     * 保存产物
     */
    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'artifact_type' => ['required', Rule::in(['t2', 't3'])],
            'run_id' => 'required|string|exists:runs,id',
            'content_hash' => 'required|string|max:64',
            'data_json' => 'nullable|array',
        ]);
        
        $artifact = Artifact::create([
            'id' => Str::uuid()->toString(),
            'artifact_type' => $validated['artifact_type'],
            'run_id' => $validated['run_id'],
            'content_hash' => $validated['content_hash'],
            'data_json' => $validated['data_json'] ?? null,
        ]);
        
        return response()->json([
            'success' => true,
            'data' => $artifact,
            'message' => '产物保存成功'
        ], 201);
    }
}
