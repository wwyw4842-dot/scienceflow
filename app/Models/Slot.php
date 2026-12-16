<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Slot extends Model
{
    protected $table = 'slots';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'utterance_id',
        'slot_type',
        'label',
        'value',
    ];
    
    protected $casts = [
        'slot_type' => 'string',
    ];
    
    /**
     * 所属原话
     */
    public function utterance(): BelongsTo
    {
        return $this->belongsTo(Utterance::class);
    }
}
