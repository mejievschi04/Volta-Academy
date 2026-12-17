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
        'group_id',
        'phone',
        'team_id',
        'final_team_id',
        'position',
        'sector',
        'status',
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

    /** Echipa în care trece după stagiu, aleasă pentru el; goală = cea a grupei. */
    public function finalTeam(): BelongsTo
    {
        return $this->belongsTo(Team::class, 'final_team_id');
    }

    /** Grupa de stagiu: de la ea vin programul și testul final. */
    public function group(): BelongsTo
    {
        return $this->belongsTo(InternshipGroup::class, 'group_id');
    }

    /** Are cursantul un stagiu în curs într-o grupă al cărei examen final e acesta? */
    public static function isFinalExamOf(int $userId, int $examId): bool
    {
        if (! \App\Support\SchemaCache::hasColumn('internship_groups', 'final_exam_id')) {
            return false;
        }

        return self::query()
            ->where('user_id', $userId)
            ->whereIn('status', self::OPEN)
            ->whereHas('group', fn ($q) => $q->where('final_exam_id', $examId))
            ->exists();
    }

    /**
     * Lasă pe dinafară cursanții cu stagiu deschis (statistici și rapoarte ale angajaților).
     *
     * @param  \Illuminate\Database\Query\Builder|\Illuminate\Database\Eloquent\Builder  $query
     */
    public static function excludeOpenInterns($query, string $userIdColumn = 'users.id')
    {
        if (! \App\Support\SchemaCache::hasTable('internships')) {
            return $query;
        }

        return $query->whereNotIn($userIdColumn, fn ($sub) => $sub->select('user_id')->from('internships')->whereIn('status', self::OPEN));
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
