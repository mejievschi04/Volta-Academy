<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Grupă de stagiu: stagiarii grupați doar între ei, separat de echipele angajaților.
 * Programul grupei = cursurile ei publicate și evaluarea finală (test sau examen); cine le trece își încheie
 * singur stagiul și intră în echipa de final.
 */
class InternshipGroup extends Model
{
    protected $fillable = [
        'name',
        'final_test_id',
        'final_exam_id',
        'final_team_id',
        'due_at',
        'created_by',
    ];

    protected $casts = [
        'due_at' => 'date:Y-m-d',
    ];

    public function finalTest(): BelongsTo
    {
        return $this->belongsTo(Test::class, 'final_test_id');
    }

    public function finalExam(): BelongsTo
    {
        return $this->belongsTo(Exam::class, 'final_exam_id');
    }

    /** Echipa de angajați în care intră automat cine își încheie stagiul. */
    public function finalTeam(): BelongsTo
    {
        return $this->belongsTo(Team::class, 'final_team_id');
    }

    public function courses(): BelongsToMany
    {
        return $this->belongsToMany(Course::class, 'course_internship_group')
            ->withPivot('order')
            ->withTimestamps()
            ->orderBy('course_internship_group.order');
    }

    public function internships(): HasMany
    {
        return $this->hasMany(Internship::class, 'group_id');
    }
}
