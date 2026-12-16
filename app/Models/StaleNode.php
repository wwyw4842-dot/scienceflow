<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class StaleNode extends Model
{
    protected $table = 'stale_nodes';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'node_id',
        'stale_type',
        'caused_by',
    ];
    
    protected $casts = [
        'stale_type' => 'string',
    ];
    
    /**
     * 关联的节点
     */
    public function node(): BelongsTo
    {
        return $this->belongsTo(Node::class, 'node_id');
    }
}
