<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * 研究地图骨架：节点、节点关系、课题锚点。
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('nodes', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('节点ID');
            $table->string('title', 200)->comment('节点标题');
            $table->enum('zone', ['explore', 'verify'])->comment('区域：探索区/校验区');
            $table->enum('owner', ['pi', 'jia', 'yi'])->comment('主责任人');
            $table->enum('reviewer', ['pi', 'jia', 'yi'])->nullable()->comment('对方复核人');
            $table->integer('x')->default(0)->comment('画布X坐标');
            $table->integer('y')->default(0)->comment('画布Y坐标');
            $table->boolean('is_custom')->default(false)->comment('是否自定义节点');
            $table->enum('phase', [
                'empty', 'unrecorded', 'blocked', 'passed',
                'forked', 'decided', 'signoff', 'final',
            ])->default('empty')->comment('阶段状态');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('zone', 'idx_zone');
            $table->index('owner', 'idx_owner');
        });

        Schema::create('edges', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('边ID');
            $table->string('source_id', 36)->comment('源节点ID');
            $table->string('target_id', 36)->comment('目标节点ID');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('source_id', 'idx_source');
            $table->index('target_id', 'idx_target');
            $table->foreign('source_id')->references('id')->on('nodes')->cascadeOnDelete();
            $table->foreign('target_id')->references('id')->on('nodes')->cascadeOnDelete();
        });

        Schema::create('anchors', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('锚点ID');
            $table->enum('anchor_type', ['question', 'hypothesis', 'measure', 'sample'])->comment('锚点类型');
            $table->string('label', 100)->comment('标签');
            $table->text('value')->comment('值');
            $table->dateTime('confirmed_at')->comment('确认时间');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('anchor_type', 'idx_anchor_type');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('anchors');
        Schema::dropIfExists('edges');
        Schema::dropIfExists('nodes');
    }
};
