<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Utterance extends Model
{
    protected $table = 'utterances';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'by_role',
        'relayed_by',
        'text',
        'spoken_at',
        'where_said',
        'confirmed',
    ];
    
    protected $casts = [
        'by_role' => 'string',
        'relayed_by' => 'string',
        'confirmed' => 'boolean',
    ];
    
    /**
     * 关联的槽位
     */
    public function slots(): HasMany
    {
        return $this->hasMany(Slot::class);
    }
}
