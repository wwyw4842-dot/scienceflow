<?php

namespace App\Services;

use App\Models\TraceEvent;
use Illuminate\Support\Facades\Log;

/**
 * 追溯事件记录服务
 * 
 * 负责记录研究过程中的所有关键事件，形成可追溯的过程树
 */
class TraceService
{
    /**
     * 记录原话事件
     */
    public function recordUtterance(string $nodeId, string $branch, string $byRole, string $utterance): TraceEvent
    {
        return TraceEvent::create([
            'id' => $this->generateId(),
            'node_id' => $nodeId,
            'event_kind' => 'say',
            'branch' => $branch,
            'by_role' => $byRole,
            'title' => '录入原话',
            'detail' => $utterance,
            'quote' => $utterance,
            'occurred_at' => now(),
        ]);
    }
    
    /**
     * 记录 Skill 门控事件
     */
    public function recordGate(string $nodeId, string $branch, array $decisions): TraceEvent
    {
        return TraceEvent::create([
            'id' => $this->generateId(),
            'node_id' => $nodeId,
            'event_kind' => 'gate',
            'branch' => $branch,
            'title' => 'Skill 门控决策',
            'detail' => json_encode($decisions, JSON_UNESCAPED_UNICODE),
            'occurred_at' => now(),
        ]);
    }
    
    /**
     * 记录写作事件
     */
    public function recordWrite(string $nodeId, string $branch, string $draftId, string $summary): TraceEvent
    {
        return TraceEvent::create([
            'id' => $this->generateId(),
            'node_id' => $nodeId,
            'event_kind' => 'write',
            'branch' => $branch,
            'draft_id' => $draftId,
            'title' => '生成草稿',
            'detail' => $summary,
            'occurred_at' => now(),
        ]);
    }
    
    /**
     * 记录校验事件
     */
    public function recordCheck(string $nodeId, string $branch, array $checks): TraceEvent
    {
        $passedCount = count(array_filter($checks, fn($c) => $c['is_ok']));
        $totalCount = count($checks);
        
        return TraceEvent::create([
            'id' => $this->generateId(),
            'node_id' => $nodeId,
            'event_kind' => 'check',
            'branch' => $branch,
            'title' => "红线校验：{$passedCount}/{$totalCount} 通过",
            'detail' => json_encode($checks, JSON_UNESCAPED_UNICODE),
            'occurred_at' => now(),
        ]);
    }
    
    /**
     * 记录代码运行事件
     */
    public function recordCode(string $nodeId, string $branch, string $runId, string $flowName): TraceEvent
    {
        return TraceEvent::create([
            'id' => $this->generateId(),
            'node_id' => $nodeId,
            'event_kind' => 'code',
            'branch' => $branch,
            'title' => "运行流程：{$flowName}",
            'detail' => "Run ID: {$runId}",
            'occurred_at' => now(),
        ]);
    }
    
    /**
     * 记录改判事件
     */
    public function recordRejudge(string $nodeId, string $branch, string $snippetId, string $fromStrength, string $toStrength): TraceEvent
    {
        return TraceEvent::create([
            'id' => $this->generateId(),
            'node_id' => $nodeId,
            'event_kind' => 'rejudge',
            'branch' => $branch,
            'title' => "改判 Skill：{$snippetId}",
            'detail' => "从 {$fromStrength} 改为 {$toStrength}",
            'occurred_at' => now(),
        ]);
    }
    
    /**
     * 记录分叉决策事件
     */
    public function recordDecide(string $nodeId, string $branch, string $choice, string $note): TraceEvent
    {
        return TraceEvent::create([
            'id' => $this->generateId(),
            'node_id' => $nodeId,
            'event_kind' => 'decide',
            'branch' => $branch,
            'title' => "选择分支 {$choice}",
            'detail' => $note,
            'occurred_at' => now(),
        ]);
    }
    
    /**
     * 获取节点的完整追溯链
     */
    public function getNodeTraceChain(string $nodeId, ?string $branch = null): array
    {
        $query = TraceEvent::where('node_id', $nodeId);
        
        if ($branch) {
            $query->where('branch', $branch);
        }
        
        return $query->orderBy('occurred_at', 'asc')->get()->toArray();
    }
    
    /**
     * 生成唯一ID
     */
    private function generateId(): string
    {
        return \Illuminate\Support\Str::uuid()->toString();
    }
}
