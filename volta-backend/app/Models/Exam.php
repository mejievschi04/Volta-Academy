<?php

namespace App\Models;

use App\Casts\SafeJsonArray;
use App\Models\Concerns\GeneratesCoverThumbnail;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Factories\HasFactory;

class Exam extends Model
{
    use HasFactory;
    use GeneratesCoverThumbnail;

    /** Coloana copertei pentru miniatura din liste (GeneratesCoverThumbnail). */
    public const COVER_COLUMN = 'cover_image_path';

    protected $fillable = [
        'course_id',
        'created_by',
        'module_id',
        'lesson_id',
        'title',
        'description',
        'status',
        'max_score',
        'passing_score',
        'time_limit_minutes',
        'max_attempts',
        'is_required',
        'unlock_after_completion',
        'unlock_target_id',
        'unlock_target_type',
        'question_types',
        'settings',
        'attempts_count',
        'passes_count',
        'average_score',
        'cover_image_path',
    ];

    protected $appends = [
        'cover_image_url',
    ];

    protected $casts = [
        'question_types' => SafeJsonArray::class,
        'settings' => SafeJsonArray::class,
        'is_required' => 'boolean',
        'passing_score' => 'float',
        'unlock_after_completion' => 'boolean',
        'average_score' => 'decimal:2',
    ];

    public function getCoverImageUrlAttribute(): ?string
    {
        $path = $this->cover_image_path ?? null;

        return $path ? '/storage/' . ltrim($path, '/') : null;
    }

    public function course()
    {
        return $this->belongsTo(Course::class);
    }

    public function creator()
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function module()
    {
        return $this->belongsTo(Module::class);
    }

    public function lesson()
    {
        return $this->belongsTo(Lesson::class);
    }


    public function questions()
    {
        return $this->hasMany(ExamQuestion::class)->orderBy('order');
    }

    public function results()
    {
        return $this->hasMany(ExamResult::class);
    }

    public function isOwnedByInstructor(User $user): bool
    {
        $ownerId = $this->course_id ? $this->course?->teacher_id : ($this->created_by ?? null);

        return $ownerId !== null && (int) $ownerId === (int) $user->id;
    }

    /**
     * Vizibilitate pentru elevi (catalog / acces fără curs).
     * all_students și selected_students rămân pentru examenele salvate înainte de echipe.
     * teams: membru al unei echipe alese și absent din excluded_student_ids.
     */
    public function isVisibleToLearner(User $user): bool
    {
        // examenul final al grupei de stagiu e deschis stagiarilor ei în curs, oricum ar fi setat accesul
        if (\App\Models\Internship::isFinalExamOf((int) $user->id, (int) $this->id)) {
            return true;
        }

        $settings = is_array($this->settings) ? $this->settings : [];
        $mode = $settings['access_mode'] ?? 'all_students';
        if ($mode === 'selected_students') {
            $ids = array_map('intval', (array) ($settings['selected_students'] ?? []));

            return in_array((int) $user->id, $ids, true);
        }

        if ($mode === 'teams') {
            $teamIds = array_values(array_filter(array_map('intval', (array) ($settings['team_ids'] ?? []))));
            if ($teamIds === []) {
                return false;
            }
            $excluded = array_map('intval', (array) ($settings['excluded_student_ids'] ?? []));
            if (in_array((int) $user->id, $excluded, true)) {
                return false;
            }

            return $user->teams()->whereIn('teams.id', $teamIds)->exists();
        }

        return true;
    }

    /** @return \Illuminate\Support\Collection<int, int> */
    public function learnerIdsIfPublished(): \Illuminate\Support\Collection
    {
        return $this->status === 'published' ? $this->learnerIds() : collect();
    }

    /**
     * Cursanții care văd examenul, cu aceleași reguli ca isVisibleToLearner().
     *
     * @return \Illuminate\Support\Collection<int, int>
     */
    public function learnerIds(): \Illuminate\Support\Collection
    {
        $settings = is_array($this->settings) ? $this->settings : [];
        $mode = $settings['access_mode'] ?? 'all_students';
        $ids = fn (string $key) => array_values(array_filter(array_map('intval', (array) ($settings[$key] ?? []))));

        $query = User::query()->where('role', 'student');
        if ($mode === 'selected_students') {
            $query->whereIn('id', $ids('selected_students'));
        } elseif ($mode === 'teams') {
            $query->whereHas('teams', fn ($q) => $q->whereIn('teams.id', $ids('team_ids')))
                ->whereNotIn('id', $ids('excluded_student_ids'));
        }
        $learners = $query->pluck('id');

        if (\App\Support\SchemaCache::hasColumn('internship_groups', 'final_exam_id')) {
            $learners = $learners->concat(Internship::query()
                ->whereIn('status', Internship::OPEN)
                ->whereHas('group', fn ($q) => $q->where('final_exam_id', $this->id))
                ->pluck('user_id'));
        }

        return $learners->map(fn ($id) => (int) $id)->unique()->values();
    }
}
