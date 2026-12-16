<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class TraceEvent extends Model
{
    protected $table = 'trace_events';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'node_id',
        'event_kind',
        'branch',
        'by_role',
        'title',
        'detail',
        'quote',
        'draft_id',
        'occurred_at',
    ];
    
    protected $casts = [
        'event_kind' => 'string',
        'branch' => 'string',
        'by_role' => 'string',
        'occurred_at' => 'datetime',
    ];
    
    /**
     * 关联的节点
     */
    public function node(): BelongsTo
    {
        return $this->belongsTo(Node::class, 'node_id');
    }
    
    /**
     * 关联的草稿
     */
    public function draft(): BelongsTo
    {
        return $this->belongsTo(Draft::class, 'draft_id');
    }
}
