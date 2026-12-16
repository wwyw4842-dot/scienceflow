<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * 用户与 Sanctum 访问令牌。
 *
 * ScienceFlow 固定三位成员（pi 导师 / jia 成员甲 / yi 成员乙），
 * id 为 UUID 字符串，由应用层生成，数据库不自增。
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('users', function (Blueprint $table) {
            $table->string('id', 36)->primary()->comment('用户ID (UUID)');
            $table->enum('role', ['pi', 'jia', 'yi'])->comment('角色：导师/甲/乙');
            $table->string('name', 50)->comment('姓名');
            $table->rememberToken();
            $table->timestamp('created_at')->nullable()->useCurrent()->comment('创建时间');
            $table->timestamp('updated_at')->nullable()->useCurrentOnUpdate()->comment('更新时间');

            $table->index('role', 'idx_role');
        });

        // Sanctum 个人访问令牌表。
        // tokenable_id 必须与 users.id 同为字符串主键，否则 UUID 无法写入。
        Schema::create('personal_access_tokens', function (Blueprint $table) {
            $table->id();
            $table->string('tokenable_type', 255);
            $table->string('tokenable_id', 36);
            $table->string('name');
            $table->string('token', 64)->unique();
            $table->text('abilities')->nullable();
            $table->timestamp('last_used_at')->nullable();
            $table->timestamp('expires_at')->nullable();
            $table->timestamps();

            $table->index(['tokenable_type', 'tokenable_id'], 'idx_tokenable');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('personal_access_tokens');
        Schema::dropIfExists('users');
    }
};
