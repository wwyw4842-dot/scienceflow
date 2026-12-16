<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * 草稿系统：双分支草稿、片段与红线校验结果。
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('drafts', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('草稿ID');
            $table->enum('draft_version', ['v1', 'v2', 'B', 'v3'])->comment('版本标识');
            $table->enum('branch', ['A', 'B'])->comment('分支');
            $table->string('node_id', 36)->comment('关联节点ID');
            $table->enum('adherence', ['ok', 'drift', 'rejudged'])->comment('遵从度');
            $table->dateTime('generated_at')->comment('生成时间');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('node_id', 'idx_node');
            $table->index('branch', 'idx_branch');
            $table->foreign('node_id')->references('id')->on('nodes')->cascadeOnDelete();
        });

        Schema::create('draft_segs', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('片段ID');
            $table->string('draft_id', 36)->comment('所属草稿ID');
            $table->enum('seg_type', ['text', 'ref', 'mark'])->comment('片段类型');
            $table->text('content')->nullable()->comment('文本内容');
            $table->string('artifact_ref', 100)->nullable()->comment('产物引用 (如 t2.coefficient)');
            $table->enum('mark_type', ['a', 'b'])->nullable()->comment('标记类型');
            $table->integer('order_num')->default(0)->comment('顺序');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('draft_id', 'idx_draft');
            $table->foreign('draft_id')->references('id')->on('drafts')->cascadeOnDelete();
        });

        Schema::create('draft_checks', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('校验ID');
            $table->string('draft_id', 36)->comment('所属草稿ID');
            $table->enum('check_type', ['backlink', 'claim', 'unit'])->comment('校验类型');
            $table->boolean('is_ok')->comment('是否通过');
            $table->boolean('is_deferred')->default(false)->comment('是否延期（标为假说）');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('draft_id', 'idx_draft');
            $table->foreign('draft_id')->references('id')->on('drafts')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('draft_checks');
        Schema::dropIfExists('draft_segs');
        Schema::dropIfExists('drafts');
    }
};
