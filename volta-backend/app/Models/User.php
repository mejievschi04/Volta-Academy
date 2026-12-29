<?php

namespace App\Models;

use Illuminate\Contracts\Auth\MustVerifyEmail;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use App\Support\CourseUserPivot;
use App\Support\DirectorySearch;
use Illuminate\Database\Eloquent\Builder;
use Laravel\Sanctum\HasApiTokens;

class User extends Authenticatable
{
    use HasApiTokens, HasFactory, Notifiable, SoftDeletes;

    protected $fillable = [
        'name',
        'email',
        'password',
        'avatar',
        'bio',
        'level',
        'points',
        'role',
        'must_change_password',
        'status',
        'permissions',
        'last_login_at',
        'last_activity_at',
        'suspended_reason',
        'suspended_until',
    ];

    /** Nu ies niciodată în JSON: lista de utilizatori din admin trimitea hash-ul parolei tuturor. */
    protected $hidden = [
        'password',
        'remember_token',
    ];

    protected $casts = [
        'permissions' => 'array',
        'last_login_at' => 'datetime',
        'last_activity_at' => 'datetime',
        'suspended_until' => 'datetime',
        'deleted_at' => 'datetime',
    ];

    public function courses() {
        return $this->hasMany(Course::class, 'teacher_id');
    }

    public function events() {
        return $this->hasMany(Event::class, 'instructor_id');
    }

    public function teams() {
        return $this->belongsToMany(Team::class);
    }

    /** Stagiile cursantului, cel mai nou primul. Cât timp unul e deschis, cursantul e stagiar. */
    public function internships() {
        return $this->hasMany(Internship::class)->orderByDesc('id');
    }

    /** Nume, prenume sau email. Nu filtrează după echipă. */
    public function scopeWhereDirectorySearch(Builder $query, ?string $search): Builder
    {
        DirectorySearch::apply($query, $search);

        return $query;
    }

    public function assignedCourses() {
        return $this->belongsToMany(Course::class, 'course_user')
                    ->withPivot(CourseUserPivot::columns())
                    ->withTimestamps();
    }

    public function lessonsProgress()
{
    return $this->belongsToMany(Lesson::class, 'lesson_progress')
                ->withPivot('completed')
                ->withTimestamps();
}

    public function conversations()
    {
        return Conversation::where('user1_id', $this->id)
            ->orWhere('user2_id', $this->id);
    }

    public function isAdmin(): bool
    {
        return ($this->role ?? '') === 'admin';
    }

    public function isInstructor(): bool
    {
        return ($this->role ?? '') === 'instructor';
    }

    /** Părerea despre platformă se cere după prima lecție terminată sau primul test dat, nu la prima intrare. */
    public function isFeedbackPromptDue(): bool
    {
        if ($this->role !== 'student' || $this->feedback_prompt_completed_at !== null) {
            return false;
        }

        return \Illuminate\Support\Facades\DB::table('lesson_progress')->where('user_id', $this->id)->where('completed', true)->exists()
            || TestResult::where('user_id', $this->id)->whereNotNull('completed_at')->exists()
            || ExamResult::where('user_id', $this->id)->whereNotNull('completed_at')->exists();
    }

    public function isAnalyst(): bool
    {
        return ($this->role ?? '') === 'analyst';
    }

    /**
     * Admin, analist și instructor nu intră în tracking-ul de învățare/statistică:
     * pot parcurge cursuri și teste, dar nu li se salvează progresul și rezultatele.
     */
    public function isLearningActivityExempt(): bool
    {
        return in_array($this->role ?? '', ['admin', 'analyst', 'instructor'], true);
    }

    protected static function booted(): void
    {
        static::saving(function (User $user) {
            if (is_string($user->email)) {
                $user->email = strtolower(trim($user->email));
            }
        });
    }

}
