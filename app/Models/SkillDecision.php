<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class SkillDecision extends Model
{
    protected $table = 'skill_decisions';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'step_id',
        'snippet_id',
        'strength',
        'decided_by',
        'reason',
        'is_overridden',
    ];
    
    protected $casts = [
        'snippet_id' => 'string',
        'strength' => 'string',
        'decided_by' => 'string',
        'is_overridden' => 'boolean',
    ];
    
    /**
     * 所属步骤
     */
    public function step(): BelongsTo
    {
        return $this->belongsTo(Step::class, 'step_id');
    }
}
