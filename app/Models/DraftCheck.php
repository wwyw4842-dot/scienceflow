<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class DraftCheck extends Model
{
    protected $table = 'draft_checks';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'draft_id',
        'check_type',
        'is_ok',
        'is_deferred',
    ];
    
    protected $casts = [
        'check_type' => 'string',
        'is_ok' => 'boolean',
        'is_deferred' => 'boolean',
    ];
    
    /**
     * 所属草稿
     */
    public function draft(): BelongsTo
    {
        return $this->belongsTo(Draft::class, 'draft_id');
    }
}
