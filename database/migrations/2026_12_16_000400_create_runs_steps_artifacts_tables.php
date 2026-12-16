<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * 运行流程：run → step → skill 决策，以及 run 产生的产物。
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('runs', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('运行ID');
            $table->string('node_id', 36)->comment('关联节点ID');
            $table->string('flow_name', 100)->comment('流程名称');
            $table->enum('status', ['pending', 'running', 'completed', 'failed'])
                ->default('pending')->comment('运行状态');
            $table->dateTime('started_at')->nullable()->comment('开始时间');
            $table->dateTime('completed_at')->nullable()->comment('完成时间');
            $table->text('error_message')->nullable()->comment('错误信息');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('node_id', 'idx_node');
            $table->index('status', 'idx_status');
            $table->foreign('node_id')->references('id')->on('nodes')->cascadeOnDelete();
        });

        Schema::create('steps', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('步骤ID');
            $table->string('run_id', 36)->comment('所属运行ID');
            $table->enum('step_type', ['code', 'llm', 'check'])->comment('步骤类型');
            $table->string('title', 200)->comment('步骤标题');
            $table->text('detail')->nullable()->comment('详细信息');
            $table->enum('status', ['pending', 'running', 'completed', 'failed'])
                ->default('pending')->comment('步骤状态');
            $table->integer('order_num')->default(0)->comment('步骤顺序');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('run_id', 'idx_run');
            $table->foreign('run_id')->references('id')->on('runs')->cascadeOnDelete();
        });

        Schema::create('skill_decisions', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('决策ID');
            $table->string('step_id', 36)->comment('所属步骤ID');
            $table->enum('snippet_id', [
                'conservative', 'threeLine', 'coefReport',
                'litExpand', 'turningPoint', 'logUnit',
            ])->comment('片段ID');
            $table->enum('strength', ['default', 'suggest', 'off'])->comment('强度');
            $table->enum('decided_by', ['llm', 'code', 'rule', 'human'])->comment('决策者');
            $table->text('reason')->comment('决策理由');
            $table->boolean('is_overridden')->default(false)->comment('是否被原话覆盖');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('step_id', 'idx_step');
            $table->index('snippet_id', 'idx_snippet');
            $table->foreign('step_id')->references('id')->on('steps')->cascadeOnDelete();
        });

        Schema::create('artifacts', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('产物ID');
            $table->enum('artifact_type', ['t2', 't3'])->comment('产物类型');
            $table->string('run_id', 36)->comment('所属运行ID');
            $table->string('content_hash', 64)->comment('内容哈希');
            $table->json('data_json')->nullable()->comment('JSON数据（三线表、曲线等）');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('run_id', 'idx_run');
            $table->index('artifact_type', 'idx_type');
            $table->foreign('run_id')->references('id')->on('runs')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('artifacts');
        Schema::dropIfExists('skill_decisions');
        Schema::dropIfExists('steps');
        Schema::dropIfExists('runs');
    }
};
