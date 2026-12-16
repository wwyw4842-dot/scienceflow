<?php

namespace App\Services;

use App\Models\Artifact;
use App\Models\Draft;
use App\Models\DraftCheck;
use App\Models\Utterance;
use Illuminate\Support\Str;

/**
 * 检查 Bot 的规则引擎：对一篇草稿真跑四条红线检查。
 *
 * 全部是确定性代码（正则 + 数据库比对），不经过大模型——符合角色卡里
 * "我用代码检查，不靠感觉，也不听写作 Bot 自己说没问题"的设定。
 *
 * 四条红线：
 *  1. backlink  数字必须有出处：正文里的关键数字必须能在产物表 data_json 里找到
 *  2. claim     强论断必须有检验：因果/证实类措辞要有对应设计；宣称倒U须有支持的 Sasabuchi 检验
 *  3. unit      解读匹配变量形式：百分比解读只能用于取过对数的变量
 *  4. adherence 原话遵从：原话要求"结论强度：强"时，正文不得出现模糊词
 *
 * 只读 + 写 draft_checks 结果，绝不改正文。
 */
class CheckService
{
    /** 草稿列表（工具 list_drafts 用） */
    public function listDrafts(): array
    {
        return Draft::with(['node:id,title,phase', 'segments'])
            ->orderBy('generated_at')
            ->get()
            ->map(fn (Draft $d) => [
                'id' => $d->id,
                'label' => $d->draft_version . ' 版',
                'branch' => $d->branch,
                'node' => $d->node?->title,
                'phase' => $d->node?->phase,
                'chars' => mb_strlen($this->plainText($d)),
            ])
            ->all();
    }

    /** 草稿正文（工具 get_draft_text 用） */
    public function draftText(string $draftId): ?string
    {
        $d = Draft::find($draftId);
        return $d ? $this->plainText($d) : null;
    }

    /** 对一篇草稿跑四条红线，写回 draft_checks 并返回逐项结论 */
    public function checkDraft(string $draftId): ?array
    {
        $draft = Draft::with(['segments', 'node:id,title', 'checks'])->find($draftId);
        if (!$draft) {
            return null;
        }

        $text = $this->plainText($draft);
        $pool = $this->artifactNumbers();

        $results = [
            $this->checkBacklink($text, $pool),
            $this->checkClaim($text, $pool),
            $this->checkUnit($text, $this->referencedArtifacts($draft)),
            $this->checkAdherence($text),
        ];

        // 结果写回 draft_checks（每个 check_type 保留最新一次；直接属性赋值避开主键冲突）
        foreach ($results as $r) {
            if (in_array($r['type'], ['backlink', 'claim', 'unit'], true)) {
                $row = DraftCheck::firstOrNew(['draft_id' => $draft->id, 'check_type' => $r['type']]);
                if (!$row->exists) {
                    $row->id = (string) Str::uuid();
                }
                $row->is_ok = $r['ok'];
                $row->is_deferred = false;
                $row->save();
            }
        }

        $failed = array_values(array_filter($results, fn ($r) => !$r['ok']));
        return [
            'draft_id' => $draft->id,
            'label' => $draft->draft_version . ' 版',
            'branch' => $draft->branch,
            'all_passed' => count($failed) === 0,
            'rules' => $results,
        ];
    }

    // ==================== 四条规则 ====================

    /** 红线一：正文关键数字必须能在产物里找到出处 */
    private function checkBacklink(string $text, array $pool): array
    {
        // 带小数点的数（系数、p 值、拐点等）与 4 位以上整数（样本量）视为"结果数字"
        // 注意：数字紧邻中文时 \b 不成立，用前后数字断言代替
        preg_match_all('/\d+\.\d+|(?<!\d)\d{4,}(?!\d)/u', $text, $m);
        $missing = [];
        foreach (array_unique($m[0]) as $num) {
            $v = (float) $num;
            $hit = false;
            foreach ($pool as $p) {
                if (abs(abs($p) - abs($v)) < 0.0005) { $hit = true; break; }
            }
            if (!$hit) $missing[] = $num;
        }
        return [
            'type' => 'backlink',
            'name' => '数字必须有出处',
            'ok' => count($missing) === 0,
            'issues' => $missing
                ? array_map(fn ($x) => "正文里的 {$x} 在任何一张表（产物）中都找不到，属于没有出处的数字", $missing)
                : [],
        ];
    }

    /** 红线二：强论断必须有对应检验支撑 */
    private function checkClaim(string $text, array $pool): array
    {
        $issues = [];
        // 宣称倒 U 存在 → 需要被支持的 Sasabuchi 检验（p < 0.05）
        if (preg_match('/倒\s*U|倒U型|先升后降/u', $text) && preg_match('/存在|证实|证明|确认|成立/u', $text)) {
            $sas = Artifact::where('artifact_type', 't3')->get()
                ->map(fn ($a) => is_array($a->data_json) ? ($a->data_json['sasabuchi_p'] ?? null) : null)
                ->filter(fn ($v) => $v !== null)
                ->min();
            if ($sas === null) {
                $issues[] = '正文宣称存在倒 U 型，但库里没有 Sasabuchi 形状检验，强论断缺检验支撑';
            } elseif ($sas >= 0.05) {
                $issues[] = "正文宣称倒 U 成立，可 Sasabuchi 检验 p={$sas}（≥0.05），检验并不支持这个说法";
            }
        }
        // 因果类措辞 → 需要因果设计（DID/工具变量/断点/实验）
        if (preg_match('/导致|因果|证明了.{0,12}(影响|作用)|确立了影响/u', $text)) {
            $hasDesign = Artifact::get()->contains(function ($a) {
                $j = is_array($a->data_json) ? $a->data_json : [];
                return !empty($j['causal_design']);
            });
            if (!$hasDesign) {
                $issues[] = '正文写了因果措辞（导致/因果/证明了影响），但没有任何因果识别设计（DID、工具变量、断点、实验），相关不能写成定论';
            }
        }
        return [
            'type' => 'claim',
            'name' => '强论断必须有检验',
            'ok' => count($issues) === 0,
            'issues' => $issues,
        ];
    }

    /** 红线三：百分比解读只能用在取过对数的变量上 */
    private function checkUnit(string $text, array $refs): array
    {
        $issues = [];
        if (preg_match('/(每|增)\s*(加|长)?\s*1\s*[%％]|百分之/u', $text)) {
            $unlogged = array_values(array_filter($refs, fn ($a) => empty($a['log'])));
            if ($unlogged) {
                $names = implode('、', array_map(fn ($a) => $a['type'], $unlogged));
                $issues[] = "正文用了百分比读法（每 1% …），但引用的 {$names} 里核心变量没有取过对数。没取对数的变量只能按单位变化读，不能读成百分比";
            }
        }
        return [
            'type' => 'unit',
            'name' => '解读要匹配变量形式',
            'ok' => count($issues) === 0,
            'issues' => $issues,
        ];
    }

    /** 红线四：原话要求"强度：强"时，正文不得出现模糊词 */
    private function checkAdherence(string $text): array
    {
        $issues = [];
        $strong = Utterance::where('confirmed', true)
            ->with('slots')
            ->get()
            ->contains(fn ($u) => $u->slots->contains(fn ($s) => $s->slot_type === 'strength' && $s->value === '强'));
        if ($strong) {
            preg_match_all('/[^。；\n]*(?:可能|或许|大概|似乎|在一定程度上)[^。；\n]*/u', $text, $m);
            foreach (array_unique($m[0]) as $sent) {
                $sent = trim($sent);
                if ($sent !== '') {
                    $issues[] = '原话要求结论强度：强，但这句出现了模糊词——「' . Str::limit($sent, 60) . '」';
                }
            }
        }
        return [
            'type' => 'adherence',
            'name' => '原话遵从检查',
            'ok' => count($issues) === 0,
            'issues' => $issues,
        ];
    }

    // ==================== 辅助 ====================

    /** 把草稿的 text 片段按顺序拼成纯文本 */
    private function plainText(Draft $d): string
    {
        return $d->segments
            ->sortBy('order_num')
            ->where('seg_type', 'text')
            ->pluck('content')
            ->filter()
            ->implode("\n");
    }

    /** 所有产物 data_json 里的数字池（回链比对用） */
    private function artifactNumbers(): array
    {
        $pool = [];
        foreach (Artifact::get() as $a) {
            $this->collectNumbers(is_array($a->data_json) ? $a->data_json : [], $pool);
        }
        return $pool;
    }

    private function collectNumbers(mixed $node, array &$pool): void
    {
        if (is_numeric($node)) {
            $pool[] = (float) $node;
        } elseif (is_array($node)) {
            foreach ($node as $v) $this->collectNumbers($v, $pool);
        }
    }

    /** 草稿引用到的产物清单（unit 规则用） */
    private function referencedArtifacts(Draft $d): array
    {
        $refs = $d->segments->where('seg_type', 'ref')->pluck('artifact_ref')->filter();
        $out = [];
        foreach ($refs as $ref) {
            $type = explode('.', (string) $ref)[0];
            $a = Artifact::where('artifact_type', $type)->first();
            if ($a && is_array($a->data_json)) {
                $out[] = ['type' => $type, 'log' => !empty($a->data_json['log'])];
            }
        }
        return $out;
    }
}
