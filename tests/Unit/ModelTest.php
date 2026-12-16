<?php

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;
use App\Models\User;
use App\Models\Node;
use App\Models\Anchor;
use Illuminate\Support\Str;

class ModelTest extends TestCase
{
    /**
     * 测试 User 模型创建
     */
    public function test_user_model_creation(): void
    {
        $user = new User([
            'id' => Str::uuid()->toString(),
            'role' => 'pi',
            'name' => '张老师',
        ]);
        
        $this->assertEquals('pi', $user->role);
        $this->assertEquals('张老师', $user->name);
    }
    
    /**
     * 测试 Node 模型属性
     */
    public function test_node_model_attributes(): void
    {
        $node = new Node([
            'id' => Str::uuid()->toString(),
            'title' => '基准面板回归',
            'zone' => 'verify',
            'owner' => 'yi',
            'x' => 100,
            'y' => 200,
        ]);
        
        $this->assertEquals('verify', $node->zone);
        $this->assertEquals('yi', $node->owner);
        $this->assertEquals(100, $node->x);
        $this->assertFalse($node->is_custom);
    }
    
    /**
     * 测试 Anchor 模型
     */
    public function test_anchor_model(): void
    {
        $anchor = new Anchor([
            'id' => Str::uuid()->toString(),
            'anchor_type' => 'question',
            'label' => '研究问题',
            'value' => '数字经济对绿色创新的影响',
            'confirmed_at' => now(),
        ]);
        
        $this->assertEquals('question', $anchor->anchor_type);
        $this->assertNotNull($anchor->confirmed_at);
    }
}
