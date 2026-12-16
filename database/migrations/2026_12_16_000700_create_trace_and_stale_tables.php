<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * 过程追溯事件与过期节点记录。
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('trace_events', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('事件ID');
            $table->string('node_id', 36)->comment('关联节点ID');
            $table->enum('event_kind', [
                'say', 'gate', 'write', 'check', 'code',
                'recheck', 'rejudge', 'wait', 'decide', 'final',
            ])->comment('事件类型');
            $table->enum('branch', ['A', 'B'])->comment('分支');
            $table->enum('by_role', ['pi', 'jia', 'yi'])->nullable()->comment('操作人');
            $table->string('title', 200)->comment('标题');
            $table->text('detail')->comment('详情');
            $table->text('quote')->nullable()->comment('引用原文');
            $table->string('draft_id', 36)->nullable()->comment('关联草稿ID');
            $table->dateTime('occurred_at')->comment('发生时间');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('node_id', 'idx_node');
            $table->index('event_kind', 'idx_kind');
            $table->foreign('node_id')->references('id')->on('nodes')->cascadeOnDelete();
            $table->foreign('draft_id')->references('id')->on('drafts')->nullOnDelete();
        });

        Schema::create('stale_nodes', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('记录ID');
            $table->string('node_id', 36)->comment('节点ID');
            $table->enum('stale_type', ['check', 'rerun'])->comment('过期类型');
            $table->string('caused_by', 36)->nullable()->comment('触发原因ID');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->unique(['node_id', 'stale_type'], 'uk_node_type');
            $table->foreign('node_id')->references('id')->on('nodes')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('stale_nodes');
        Schema::dropIfExists('trace_events');
    }
};
