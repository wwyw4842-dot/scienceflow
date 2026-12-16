<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * 原话系统：导师原话记录与从中抽取的槽位。
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('utterances', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('原话ID');
            $table->enum('by_role', ['pi', 'jia', 'yi'])->comment('说话人角色');
            $table->enum('relayed_by', ['pi', 'jia', 'yi'])->nullable()->comment('代录人角色');
            $table->text('text')->comment('原话内容');
            $table->string('spoken_at', 50)->comment('说话时间描述');
            $table->string('where_said', 100)->comment('说话场景');
            $table->boolean('confirmed')->default(false)->comment('是否已确认');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('by_role', 'idx_by_role');
            $table->index('confirmed', 'idx_confirmed');
        });

        Schema::create('slots', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('槽位ID');
            $table->string('utterance_id', 36)->comment('所属原话ID');
            $table->enum('slot_type', ['strength', 'object', 'model'])->comment('槽位类型');
            $table->string('label', 100)->comment('标签');
            $table->string('value', 200)->comment('值');
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('utterance_id', 'idx_utterance');
            $table->foreign('utterance_id')->references('id')->on('utterances')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('slots');
        Schema::dropIfExists('utterances');
    }
};
