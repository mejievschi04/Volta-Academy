<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class GuideDocument extends Model
{
    protected $fillable = [
        'user_id',
        'original_name',
        'storage_path',
        'mime_type',
        'extension',
        'size_bytes',
        'extracted_text',
    ];

    protected $hidden = [
        'storage_path',
        'extracted_text',
    ];

    protected $casts = [
        'size_bytes' => 'integer',
    ];

    public function uploader(): BelongsTo
    {
        return $this->belongsTo(User::class, 'user_id');
    }
}
