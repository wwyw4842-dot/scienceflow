<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Artifact extends Model
{
    protected $table = 'artifacts';
    
    public $incrementing = false;
    protected $keyType = 'string';
    
    protected $fillable = [
        'id',
        'artifact_type',
        'run_id',
        'content_hash',
        'data_json',
    ];
    
    protected $casts = [
        'artifact_type' => 'string',
        'data_json' => 'array',
    ];
    
    /**
     * 所属运行
     */
    public function run(): BelongsTo
    {
        return $this->belongsTo(Run::class);
    }
}
