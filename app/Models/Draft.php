<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Draft extends Model
{
    protected $table = 'drafts';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'draft_version',
        'branch',
        'node_id',
        'adherence',
        'generated_at',
    ];
    
    protected $casts = [
        'draft_version' => 'string',
        'branch' => 'string',
        'adherence' => 'string',
        'generated_at' => 'datetime',
    ];
    
    /**
     * 关联的节点
     */
    public function node(): BelongsTo
    {
        return $this->belongsTo(Node::class);
    }
    
    /**
     * 包含的片段
     */
    public function segments(): HasMany
    {
        return $this->hasMany(DraftSeg::class, 'draft_id');
    }
    
    /**
     * 包含的校验
     */
    public function checks(): HasMany
    {
        return $this->hasMany(DraftCheck::class, 'draft_id');
    }
}
