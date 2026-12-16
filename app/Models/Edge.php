<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Edge extends Model
{
    protected $table = 'edges';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'source_id',
        'target_id',
    ];
    
    /**
     * 源节点
     */
    public function sourceNode(): BelongsTo
    {
        return $this->belongsTo(Node::class, 'source_id');
    }
    
    /**
     * 目标节点
     */
    public function targetNode(): BelongsTo
    {
        return $this->belongsTo(Node::class, 'target_id');
    }
}
