<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Card extends Model
{
    protected $table = 'cards';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'card_type',
        'card_kind',
        'from_role',
        'to_role',
        'title',
        'body',
        'note',
        'status',
        'result',
        'done_at',
        'node_id',
    ];
    
    protected $casts = [
        'card_type' => 'string',
        'card_kind' => 'string',
        'from_role' => 'string',
        'to_role' => 'string',
        'status' => 'string',
        'done_at' => 'datetime',
    ];
    
    /**
     * 关联的节点
     */
    public function node(): BelongsTo
    {
        return $this->belongsTo(Node::class);
    }
    
    /**
     * 锚点变更记录
     */
    public function anchorChanges(): HasMany
    {
        return $this->hasMany(CardAnchorChange::class, 'card_id');
    }
}
