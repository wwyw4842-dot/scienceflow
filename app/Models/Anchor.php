<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Anchor extends Model
{
    protected $table = 'anchors';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'anchor_type',
        'label',
        'value',
        'confirmed_at',
    ];
    
    protected $casts = [
        'anchor_type' => 'string',
        'confirmed_at' => 'datetime',
    ];
}
