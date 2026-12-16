<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * 协同卡片与锚点变更申请。
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('cards', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('卡片ID');
            $table->enum('card_type', ['review', 'signoff', 'conflict', 'handoff', 'stale'])->comment('卡片类型');
            $table->enum('card_kind', [
                'relay', 'override', 'abReview', 'applyNote', 'signoff',
                'anchor', 'abConflict', 'handoff', 'handoffReturn', 'stale',
            ])->comment('卡片种类');
            $table->enum('from_role', ['pi', 'jia', 'yi'])->comment('发起人');
            $table->enum('to_role', ['pi', 'jia', 'yi'])->comment('接收人');
            $table->string('title', 200)->comment('标题');
            $table->text('body')->comment('正文');
            $table->text('note')->nullable()->comment('补充说明');
            $table->enum('status', ['draft', 'open', 'done'])->default('draft')->comment('状态');
            $table->text('result')->nullable()->comment('处理结果');
            $table->dateTime('done_at')->nullable()->comment('完成时间');
            $table->string('node_id', 36)->nullable()->comment('关联节点ID（stale卡片）');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('to_role', 'idx_to_role');
            $table->index('status', 'idx_status');
            $table->index('card_type', 'idx_type');
            $table->foreign('node_id')->references('id')->on('nodes')->nullOnDelete();
        });

        Schema::create('card_anchor_changes', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('变更ID');
            $table->string('card_id', 36)->comment('所属卡片ID');
            $table->enum('anchor_type', ['question', 'hypothesis', 'measure', 'sample'])->comment('锚点类型');
            $table->text('before_value')->comment('变更前值');
            $table->text('after_value')->comment('变更后值');
            $table->text('reason')->comment('变更原因');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('card_id', 'idx_card');
            $table->foreign('card_id')->references('id')->on('cards')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('card_anchor_changes');
        Schema::dropIfExists('cards');
    }
};
