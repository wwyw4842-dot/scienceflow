<?php

namespace App\Services;

use App\Models\Card;
use App\Models\Node;
use App\Models\Anchor;
use Illuminate\Support\Facades\Log;

/**
 * 卡片业务逻辑服务
 * 
 * 负责卡片的自动生成、流转和状态管理
 */
class CardService
{
    /**
     * 自动生成交接卡（当红线校验失败时）
     */
    public function createHandoffCard(array $params): Card
    {
        $card = Card::create([
            'id' => $this->generateId(),
            'card_type' => 'handoff',
            'card_kind' => 'handoff',
            'from_role' => $params['from_role'],
            'to_role' => $params['to_role'],
            'title' => $params['title'],
            'body' => $params['body'],
            'note' => $params['note'] ?? null,
            'status' => 'draft',
            'node_id' => $params['node_id'] ?? null,
        ]);
        
        Log::info("Handoff card created: {$card->id}");
        
        return $card;
    }
    
    /**
     * 自动生成锚点冲突卡
     */
    public function createAnchorConflictCard(array $params): Card
    {
        $card = Card::create([
            'id' => $this->generateId(),
            'card_type' => 'conflict',
            'card_kind' => 'anchor',
            'from_role' => $params['from_role'],
            'to_role' => 'pi', // 冲突卡总是发给导师
            'title' => "锚点变更提议：{$params['anchor_type']}",
            'body' => "成员建议将{$params['anchor_label']}从\"{$params['before_value']}\"改为\"{$params['after_value']}\"",
            'status' => 'open',
        ]);
        
        Log::info("Anchor conflict card created: {$card->id}");
        
        return $card;
    }
    
    /**
     * 自动生成产物过期提醒卡
     */
    public function createStaleCard(string $nodeId, string $toRole): Card
    {
        $node = Node::findOrFail($nodeId);
        
        $card = Card::create([
            'id' => $this->generateId(),
            'card_type' => 'stale',
            'card_kind' => 'stale',
            'from_role' => 'yi', // 通常由实证成员触发
            'to_role' => $toRole,
            'title' => "「{$node->title}」引用的上游产物已更新",
            'body' => '上游锚点或基础数据已采用新版本，请核对是否重跑。系统不会自动覆盖你的心血。',
            'status' => 'open',
            'node_id' => $nodeId,
        ]);
        
        Log::info("Stale card created for node {$nodeId}");
        
        return $card;
    }
    
    /**
     * 批量处理到期卡片
     */
    public function processDueCards(): int
    {
        // TODO: 实现定时任务逻辑，处理超期未处理的卡片
        return 0;
    }
    
    /**
     * 生成唯一ID
     */
    private function generateId(): string
    {
        return \Illuminate\Support\Str::uuid()->toString();
    }
}
