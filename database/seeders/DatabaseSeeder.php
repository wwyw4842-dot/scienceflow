<?php

namespace Database\Seeders;

use App\Models\Anchor;
use App\Models\Card;
use App\Models\Node;
use App\Models\User;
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
    }
}
