<?php

namespace App\Services;

use Illuminate\Support\Facades\Log;
use OpenAI;

/**
 * Skill 选择服务
 * 
 * 实现"模型动态挑Skill + 原话前置保护"机制
 * 
 * 流程：
 * 1. 前置硬过滤（代码确定性执行）
 * 2. LLM 在剩余合法片段池中直接选择
 * 3. 后置红线校验
 */
class SkillService
{
    /**
     * 已登记的规范片段定义
     */
    private const SNIPPETS = [
        'conservative' => [
            'name' => '默认保守学术语气',
            'slot' => 'strength',
            'conflicts_with' => ['strong'],
            'applies_to' => ['interpret', 'write'],
        ],
        'threeLine' => [
            'name' => '三线表与星号规范',
            'slot' => null,
            'conflicts_with' => [],
            'applies_to' => ['baseline', 'robust', 'utest'],
        ],
        'coefReport' => [
            'name' => '系数+标准误+样本量汇报格式',
            'slot' => null,
            'conflicts_with' => [],
            'applies_to' => ['interpret'],
        ],
        'litExpand' => [
            'name' => '文献综述扩写',
            'slot' => null,
            'conflicts_with' => [],
            'applies_to' => ['lit'],
        ],
        'turningPoint' => [
            'name' => 'U型拐点置信区间报告',
            'slot' => null,
            'conflicts_with' => [],
            'applies_to' => ['utest'],
        ],
        'logUnit' => [
            'name' => '对数变量单位解读规范',
            'slot' => 'model',
            'conflicts_with' => ['level'],
            'applies_to' => ['interpret'],
        ],
    ];
    
    /**
     * OpenAI 客户端
     */
    private ?object $openai = null;
    
    public function __construct()
    {
        $apiKey = config('services.openai.api_key') ?? env('OPENAI_API_KEY');
        
        if ($apiKey) {
            $this->openai = OpenAI::client($apiKey);
        }
    }
    
    /**
     * 第1步：前置硬过滤
     * 
     * @param array $utteranceSlots 原话槽位 [{'id'=>'strength','value'=>'强'}, ...]
     * @param string $nodeType 节点类型
     * @return array 合法候选片段列表
     */
    public function preFilter(array $utteranceSlots, string $nodeType): array
    {
        $candidates = [];
        
        foreach (self::SNIPPETS as $snippetId => $snippet) {
            // 检查是否适用于当前节点类型
            if (!in_array($nodeType, $snippet['applies_to'])) {
                continue;
            }
            
            // 检查槽位冲突
            $overridden = false;
            if ($snippet['slot']) {
                foreach ($utteranceSlots as $slot) {
                    if ($slot['id'] === $snippet['slot']) {
                        // 原话锁定了该槽位，且与片段方向冲突
                        if ($this->hasConflict($slot['value'], $snippet['conflicts_with'])) {
                            $overridden = true;
                            Log::info("Snippet {$snippetId} overridden by utterance slot {$slot['id']}={$slot['value']}");
                            break;
                        }
                    }
                }
            }
            
            $candidates[] = [
                'id' => $snippetId,
                'name' => $snippet['name'],
                'slot' => $snippet['slot'],
                'overridden' => $overridden,
                'reason_code' => $overridden ? 'OVERRIDDEN_BY_UTTERANCE' : null,
            ];
        }
        
        return $candidates;
    }
    
    /**
     * 第2步：LLM 在合法候选池中选择
     * 
     * @param array $context 上下文信息
     * @param array $candidates 候选片段（preFilter 结果）
     * @return array Skill决策列表
     */
    public function llmSelect(array $context, array $candidates): array
    {
        // 过滤掉被覆盖的片段
        $validCandidates = array_filter($candidates, fn($c) => !$c['overridden']);
        
        if (!$this->openai) {
            Log::warning('OpenAI client not configured, using rule-based selection');
            return $this->ruleBasedSelect($validCandidates, $context);
        }
        
        try {
            $prompt = $this->buildPrompt($context, $validCandidates);
            
            $response = $this->openai->chat()->create([
                'model' => config('services.openai.model', 'gpt-4'),
                'temperature' => 0,
                'messages' => [
                    [
                        'role' => 'system',
                        'content' => '你是科研工作流助手，负责为当前研究步骤选择合适的学术规范片段。请严格根据上下文判断每个片段的适用性。'
                    ],
                    [
                        'role' => 'user',
                        'content' => $prompt
                    ]
                ],
                'response_format' => ['type' => 'json_object'],
            ]);
            
            $result = json_decode($response->choices[0]->message->content, true);
            
            return $this->parseLlmResponse($result, $validCandidates);
            
        } catch (\Exception $e) {
            Log::error('LLM selection failed: ' . $e->getMessage());
            // 降级到规则选择
            return $this->ruleBasedSelect($validCandidates, $context);
        }
    }
    
    /**
     * 第3步：后置红线校验
     * 
     * @param array $decisions LLM决策结果
     * @param array $draftContent 草稿内容
     * @return array 校验结果
     */
    public function postValidate(array $decisions, array $draftContent): array
    {
        $checks = [
            'V_NUM_BACKLINK' => $this->checkBacklink($draftContent),
            'V_CLAIM_TEST' => $this->checkClaimTest($decisions, $draftContent),
            'V_UNIT' => $this->checkUnit($decisions, $draftContent),
        ];
        
        return $checks;
    }
    
    /**
     * 完整的 Skill 选择流程
     */
    public function selectSnippets(array $params): array
    {
        // Step 1: 前置过滤
        $candidates = $this->preFilter(
            $params['utterance_slots'] ?? [],
            $params['node_type']
        );
        
        // Step 2: LLM 选择
        $decisions = $this->llmSelect([
            'node_type' => $params['node_type'],
            'zone' => $params['zone'] ?? 'verify',
            'utterance' => $params['utterance'] ?? '',
            'anchors' => $params['anchors'] ?? [],
        ], $candidates);
        
        // Step 3: 返回结果（后置校验在生成草稿后进行）
        return [
            'decisions' => $decisions,
            'candidates' => $candidates,
            'timestamp' => now()->toIso8601String(),
        ];
    }
    
    // ========== 私有方法 ==========
    
    private function hasConflict(string $slotValue, array $conflictsWith): bool
    {
        $normalized = strtolower($slotValue);
        
        foreach ($conflictsWith as $conflict) {
            if (str_contains($normalized, $conflict)) {
                return true;
            }
        }
        
        return false;
    }
    
    private function buildPrompt(array $context, array $candidates): string
    {
        $candidatesJson = json_encode($candidates, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
        
        return <<<PROMPT
当前研究步骤信息：
- 节点类型：{$context['node_type']}
- 区域：{$context['zone']}
- 用户原话：{$context['utterance']}
- 已确认锚点：{$context['anchors']}

待选择的规范片段清单：
{$candidatesJson}

请为每个片段选择强度：
- "default": 默认挂载
- "suggest": 仅作建议标签
- "off": 本次不挂

返回JSON格式：
{
  "decisions": [
    {"snippet_id": "...", "strength": "...", "reason": "..."}
  ]
}
PROMPT;
    }
    
    private function parseLlmResponse(array $result, array $candidates): array
    {
        $decisions = [];
        
        foreach ($result['decisions'] ?? [] as $decision) {
            $decisions[] = [
                'snippet_id' => $decision['snippet_id'],
                'strength' => $decision['strength'],
                'by' => 'llm',
                'reason' => $decision['reason'],
                'is_overridden' => false,
            ];
        }
        
        return $decisions;
    }
    
    private function ruleBasedSelect(array $candidates, array $context): array
    {
        $decisions = [];
        
        foreach ($candidates as $candidate) {
            // 简单规则：探索区全部设为 suggest，校验区默认挂载
            $strength = $context['zone'] === 'explore' ? 'suggest' : 'default';
            
            $decisions[] = [
                'snippet_id' => $candidate['id'],
                'strength' => $strength,
                'by' => 'rule',
                'reason' => $context['zone'] === 'explore' ? '探索区默认建议' : '校验区默认挂载',
                'is_overridden' => false,
            ];
        }
        
        return $decisions;
    }
    
    private function checkBacklink(array $draftContent): bool
    {
        // 检查所有数字是否为 {{art:#id.field}} 格式
        $text = is_string($draftContent) ? $draftContent : json_encode($draftContent);
        
        // 匹配 standalone 数字（非占位符格式）
        // 允许的数字格式：{{art:t2.coefficient}}, {{art:t3.sample_size}} 等
        $pattern = '/(?<!\{)\b\d+(\.\d+)?\b(?!\})/';
        
        if (preg_match($pattern, $text)) {
            Log::warning('V_NUM_BACKLINK failed: found standalone numbers without artifact reference');
            return false;
        }
        
        return true;
    }
    
    private function checkClaimTest(array $decisions, array $draftContent): bool
    {
        // 检查强因果/U型论断是否有对应检验产物
        $text = is_string($draftContent) ? $draftContent : json_encode($draftContent);
        
        // 检测强因果关键词
        $strongClaimKeywords = ['显著影响', '因果关系', '导致', '引起', '决定'];
        $hasStrongClaim = false;
        
        foreach ($strongClaimKeywords as $keyword) {
            if (mb_strpos($text, $keyword) !== false) {
                $hasStrongClaim = true;
                break;
            }
        }
        
        // 检测U型论断关键词
        $utestKeywords = ['倒U型', 'U型关系', '非线性', '拐点'];
        $hasUTestClaim = false;
        
        foreach ($utestKeywords as $keyword) {
            if (mb_strpos($text, $keyword) !== false) {
                $hasUTestClaim = true;
                break;
            }
        }
        
        // 如果有强论断，检查是否有对应的 Skill 决策选择了检验类片段
        if ($hasStrongClaim || $hasUTestClaim) {
            $hasTestSnippet = false;
            foreach ($decisions as $decision) {
                if (in_array($decision['snippet_id'], ['coefReport', 'turningPoint'])) {
                    $hasTestSnippet = true;
                    break;
                }
            }
            
            if (!$hasTestSnippet) {
                Log::warning('V_CLAIM_TEST failed: strong claim without test snippet');
                return false;
            }
        }
        
        return true;
    }
    
    private function checkUnit(array $decisions, array $draftContent): bool
    {
        // 检查百分比/半弹性表述是否匹配 ln 变量形式
        $text = is_string($draftContent) ? $draftContent : json_encode($draftContent);
        
        // 检测百分比表述
        $percentagePattern = '/提升\s*\d+(\.\d+)?\s*%|增加\s*\d+(\.\d+)?\s*%|减少\s*\d+(\.\d+)?\s*%/u';
        $hasPercentage = preg_match($percentagePattern, $text);
        
        // 检测对数变量关键词
        $hasLogVar = mb_strpos($text, 'ln') !== false || mb_strpos($text, 'log') !== false;
        
        // 如果有百分比表述但没有对数变量，可能存在问题
        if ($hasPercentage && !$hasLogVar) {
            // 进一步检查是否真的有问题（有些情况百分比是合理的）
            Log::info('V_UNIT warning: percentage claim without log variable, may need review');
            // 不直接返回 false，因为可能是合理的水平值解读
        }
        
        return true;
    }
}
