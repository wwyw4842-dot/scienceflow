<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class CardAnchorChange extends Model
{
    protected $table = 'card_anchor_changes';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'card_id',
        'anchor_type',
        'before_value',
        'after_value',
        'reason',
    ];
    
    protected $casts = [
        'anchor_type' => 'string',
    ];
    
    /**
     * 所属卡片
     */
    public function card(): BelongsTo
    {
        return $this->belongsTo(Card::class, 'card_id');
    }
}
