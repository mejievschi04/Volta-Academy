<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Stagiul unui cursant. Valorile vin din matricea de evidență a stagiarilor folosită până acum în Excel.
 */
class Internship extends Model
{
    public const STATUSES = [
        'pending' => 'În așteptare',
        'active' => 'Activ',
        'finished' => 'Finisat',
        'withdrawn' => 'S-a retras',
        'rejected_store' => 'Respins Șef mag.',
        'rejected_cip' => 'Respins CIP',
    ];

    /** Cât timp stagiul e într-una din acestea, cursantul e stagiar. */
    public const OPEN = ['pending', 'active'];

    public const POSITIONS = [
        'merceolog' => 'Merceolog',
        'vanzator' => 'Vânzător',
        'casier' => 'Casier',
        'operator' => 'Operator',
    ];

    public const SECTORS = [
        'iluminare' => 'Iluminare',
        'tehnic' => 'Tehnic',
        'scule' => 'Scule, consumabile',
    ];

    protected $fillable = [
        'user_id',
        'phone',
        'team_id',
        'position',
        'sector',
        'status',
        'course_map_id',
        'final_test_id',
        'mentor_id',
        'started_at',
        'due_at',
        'ended_at',
        'notes',
        'created_by',
    ];

    protected $casts = [
        'started_at' => 'date:Y-m-d',
        'due_at' => 'date:Y-m-d',
        'ended_at' => 'date:Y-m-d',
    ];

    public function isOpen(): bool
    {
        return in_array($this->status, self::OPEN, true);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function team(): BelongsTo
    {
        return $this->belongsTo(Team::class);
    }

    public function courseMap(): BelongsTo
    {
        return $this->belongsTo(CourseMap::class);
    }

    public function finalTest(): BelongsTo
    {
        return $this->belongsTo(Test::class, 'final_test_id');
    }

    public function mentor(): BelongsTo
    {
        return $this->belongsTo(User::class, 'mentor_id');
    }

    public function statusChanges(): HasMany
    {
        return $this->hasMany(InternshipStatusChange::class)->orderByDesc('id');
    }
}
