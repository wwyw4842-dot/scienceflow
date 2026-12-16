<?php

namespace Database\Seeders;

use App\Models\Anchor;
use App\Models\Artifact;
use App\Models\Card;
use App\Models\Draft;
use App\Models\DraftSeg;
use App\Models\Node;
use App\Models\Run;
use App\Models\Slot;
use App\Models\User;
use App\Models\Utterance;
use Illuminate\Database\Seeder;
use Illuminate\Support\Str;

/**
 * 开发演示数据：三位固定成员 + 一条最小可跑通的研究链路。
 *
 * 生产环境不要执行本 seeder，仅用于本地联调与界面演示。
 */
class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        $members = [
            ['role' => 'pi', 'name' => '张老师'],
            ['role' => 'jia', 'name' => '成员甲'],
            ['role' => 'yi', 'name' => '成员乙'],
        ];

        foreach ($members as $m) {
            User::firstOrCreate(
                ['role' => $m['role']],
                ['id' => (string) Str::uuid(), 'name' => $m['name']]
            );
        }

        $explore = Node::firstOrCreate(
            ['title' => '基准回归：核心解释变量选型'],
            [
                'id' => (string) Str::uuid(),
                'zone' => 'explore',
                'owner' => 'yi',
                'reviewer' => 'jia',
                'x' => 120,
                'y' => 160,
                'phase' => 'unrecorded',
            ]
        );

        Node::firstOrCreate(
            ['title' => '稳健性检验与结论收敛'],
            [
                'id' => (string) Str::uuid(),
                'zone' => 'verify',
                'owner' => 'jia',
                'reviewer' => 'pi',
                'x' => 420,
                'y' => 160,
                'phase' => 'empty',
            ]
        );

        Anchor::firstOrCreate(
            ['anchor_type' => 'question'],
            [
                'id' => (string) Str::uuid(),
                'label' => '研究问题',
                'value' => '数字支付使用强度是否显著影响农户经营性收入？',
                'confirmed_at' => now()->subDays(3),
            ]
        );

        Card::firstOrCreate(
            ['title' => '请复核基准回归的样本口径'],
            [
                'id' => (string) Str::uuid(),
                'card_type' => 'review',
                'card_kind' => 'abReview',
                'from_role' => 'yi',
                'to_role' => 'jia',
                'body' => '基准回归已跑完，样本量 3218，请复核是否剔除了异常年份。',
                'status' => 'open',
                'node_id' => $explore->id,
            ]
        );

        $this->seedCheckData($explore);
    }

    /**
     * 检查 Bot 的工作对象：一次回归运行（t2/t3 产物）+ 两篇草稿（一过线一违线）+ 一条已确认原话。
     * 违线稿故意埋了四类违规：无出处数字、无检验的因果强论断、没取对数却按百分比读、强结论配模糊词。
     */
    private function seedCheckData(Node $explore): void
    {
        $verify = Node::where('title', '稳健性检验与结论收敛')->first();

        $run = Run::firstOrCreate(
            ['node_id' => $explore->id, 'flow_name' => 'baseline_regression'],
            [
                'id' => (string) Str::uuid(),
                'status' => 'completed',
                'started_at' => now()->subDays(2),
                'completed_at' => now()->subDays(2)->addMinutes(14),
            ]
        );

        // t2：基准回归结果（核心变量未取对数 → 只能按单位读，不能读成百分比）
        Artifact::firstOrCreate(
            ['artifact_type' => 't2', 'run_id' => $run->id],
            [
                'id' => (string) Str::uuid(),
                'content_hash' => md5('t2-baseline-v1'),
                'data_json' => [
                    'log' => 0,
                    'coefficient' => 0.183,
                    'se' => 0.057,
                    'p' => 0.001,
                    'n' => 3218,
                    'turning_point' => 0.61,
                ],
            ]
        );

        // t3：Sasabuchi 形状检验（p<0.05，支持倒 U）
        Artifact::firstOrCreate(
            ['artifact_type' => 't3', 'run_id' => $run->id],
            [
                'id' => (string) Str::uuid(),
                'content_hash' => md5('t3-sasabuchi-v1'),
                'data_json' => [
                    'sasabuchi_p' => 0.012,
                    'boot_p' => 0.008,
                ],
            ]
        );

        // 甲已确认的原话：结论强度要求"强"
        $utter = Utterance::firstOrCreate(
            ['text' => '结论必须下得干脆：数字支付对收入的影响，强度要给到强。'],
            [
                'id' => (string) Str::uuid(),
                'by_role' => 'jia',
                'relayed_by' => 'jia',
                'spoken_at' => '2026-12-10 15:00',
                'where_said' => '组会',
                'confirmed' => true,
            ]
        );
        Slot::firstOrCreate(
            ['utterance_id' => $utter->id, 'slot_type' => 'strength'],
            ['id' => (string) Str::uuid(), 'label' => '结论强度', 'value' => '强']
        );

        // —— 过线稿 v2（A 分支）：数字全部有出处、倒U有检验支撑、按单位读、无模糊词 ——
        $good = Draft::firstOrCreate(
            ['draft_version' => 'v2', 'branch' => 'A'],
            [
                'id' => (string) Str::uuid(),
                'node_id' => $explore->id,
                'adherence' => 'ok',
                'generated_at' => now()->subDay(),
            ]
        );
        $goodSegs = [
            ['text', '基准回归显示，数字支付使用强度每提高一个单位，农户经营性收入平均增加0.183万元（标准误0.057，p=0.001），样本量3218。', null],
            ['ref', null, 't2.coefficient'],
            ['text', 'Sasabuchi 检验 p=0.012，倒 U 型拐点存在于0.61附近，先升后降的形状有检验支撑。', null],
            ['ref', null, 't3.sasabuchi'],
        ];
        foreach ($goodSegs as $i => [$type, $content, $ref]) {
            DraftSeg::firstOrCreate(
                ['draft_id' => $good->id, 'order_num' => $i + 1],
                ['id' => (string) Str::uuid(), 'seg_type' => $type, 'content' => $content, 'artifact_ref' => $ref]
            );
        }

        // —— 违线稿 v3（B 分支）：四类红线各埋一处 ——
        $bad = Draft::firstOrCreate(
            ['draft_version' => 'v3', 'branch' => 'B'],
            [
                'id' => (string) Str::uuid(),
                'node_id' => $verify?->id ?? $explore->id,
                'adherence' => 'drift',
                'generated_at' => now()->subHours(6),
            ]
        );
        $badSegs = [
            ['text', '数据证明了数字支付导致农户收入提升，样本量2865户，弹性系数为0.417，即每增加1%，收入提高0.417%。', null],
            ['ref', null, 't2.coefficient'],
            ['text', '这可能说明该效应具备一定的稳健性。', null],
        ];
        foreach ($badSegs as $i => [$type, $content, $ref]) {
            DraftSeg::firstOrCreate(
                ['draft_id' => $bad->id, 'order_num' => $i + 1],
                ['id' => (string) Str::uuid(), 'seg_type' => $type, 'content' => $content, 'artifact_ref' => $ref]
            );
        }
    }
}
