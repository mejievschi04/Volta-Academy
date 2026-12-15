<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class InternshipStatusChange extends Model
{
    public const UPDATED_AT = null;

    protected $fillable = ['internship_id', 'from_status', 'to_status', 'note', 'changed_by'];

    public function author(): BelongsTo
    {
        return $this->belongsTo(User::class, 'changed_by');
    }
}
