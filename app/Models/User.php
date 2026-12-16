<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class User extends Model
{
    protected $table = 'users';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'role',
        'name',
    ];
    
    protected $casts = [
        'role' => 'string',
    ];
    
    /**
     * 该用户发起的卡片
     */
    public function sentCards(): HasMany
    {
        return $this->hasMany(Card::class, 'from_role', 'role');
    }
    
    /**
     * 该用户接收的卡片
     */
    public function receivedCards(): HasMany
    {
        return $this->hasMany(Card::class, 'to_role', 'role');
    }
    
    /**
     * 该用户的原话记录
     */
    public function utterances(): HasMany
    {
        return $this->hasMany(Utterance::class, 'by_role', 'role');
    }
}
