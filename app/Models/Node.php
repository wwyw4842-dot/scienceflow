<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;

class Node extends Model
{
    protected $table = 'nodes';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'title',
        'zone',
        'owner',
        'reviewer',
        'x',
        'y',
        'is_custom',
        'phase',
    ];
    
    protected $casts = [
        'zone' => 'string',
        'owner' => 'string',
        'reviewer' => 'string',
        'is_custom' => 'boolean',
        'phase' => 'string',
        'x' => 'integer',
        'y' => 'integer',
    ];
    
    /**
     * 节点的出边
     */
    public function outgoingEdges(): HasMany
    {
        return $this->hasMany(Edge::class, 'source_id');
    }
    
    /**
     * 节点的入边
     */
    public function incomingEdges(): HasMany
    {
        return $this->hasMany(Edge::class, 'target_id');
    }
    
    /**
     * 关联的运行记录
     */
    public function runs(): HasMany
    {
        return $this->hasMany(Run::class);
    }
    
    /**
     * 关联的草稿
     */
    public function drafts(): HasMany
    {
        return $this->hasMany(Draft::class);
    }
    
    /**
     * 关联的追溯事件
     */
    public function traceEvents(): HasMany
    {
        return $this->hasMany(TraceEvent::class, 'node_id');
    }
    
    /**
     * 过期记录
     */
    public function staleRecords(): HasMany
    {
        return $this->hasMany(StaleNode::class, 'node_id');
    }
}
