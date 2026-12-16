<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class DraftSeg extends Model
{
    protected $table = 'draft_segs';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'draft_id',
        'seg_type',
        'content',
        'artifact_ref',
        'mark_type',
        'order_num',
    ];
    
    protected $casts = [
        'seg_type' => 'string',
        'mark_type' => 'string',
        'order_num' => 'integer',
    ];
    
    /**
     * 所属草稿
     */
    public function draft(): BelongsTo
    {
        return $this->belongsTo(Draft::class, 'draft_id');
    }
}
