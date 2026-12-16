<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Run extends Model
{
    protected $table = 'runs';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'node_id',
        'flow_name',
        'status',
        'started_at',
        'completed_at',
        'error_message',
    ];
    
    protected $casts = [
        'status' => 'string',
        'started_at' => 'datetime',
        'completed_at' => 'datetime',
    ];
    
    /**
     * 关联的节点
     */
    public function node(): BelongsTo
    {
        return $this->belongsTo(Node::class);
    }
    
    /**
     * 包含的步骤
     */
    public function steps(): HasMany
    {
        return $this->hasMany(Step::class);
    }
    
    /**
     * 产生的产物
     */
    public function artifacts(): HasMany
    {
        return $this->hasMany(Artifact::class);
    }
}
