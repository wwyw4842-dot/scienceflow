<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Laravel\Sanctum\HasApiTokens;

class User extends Authenticatable
{
    use HasApiTokens;

    protected $table = 'users';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'role',
        'name',
    ];
    
    protected $hidden = [
        'remember_token',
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
