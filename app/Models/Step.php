<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Step extends Model
{
    protected $table = 'steps';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'run_id',
        'step_type',
        'title',
        'detail',
        'status',
        'order_num',
    ];
    
    protected $casts = [
        'step_type' => 'string',
        'status' => 'string',
        'order_num' => 'integer',
    ];
    
    /**
     * 所属运行
     */
    public function run(): BelongsTo
    {
        return $this->belongsTo(Run::class);
    }
    
    /**
     * Skill决策
     */
    public function decisions(): HasMany
    {
        return $this->hasMany(SkillDecision::class, 'step_id');
    }
}
