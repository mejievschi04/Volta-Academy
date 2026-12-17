<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class ExamResult extends Model
{
    use HasFactory;

    protected static function booted(): void
    {
        // examenul final promovat (și corectat) poate încheia stagiul (InternshipService::finishCompleted)
        static::saved(function (self $result) {
            if ($result->passed && ! $result->needs_manual_review
                && ($result->wasRecentlyCreated || $result->wasChanged(['passed', 'needs_manual_review']))) {
                app(\App\Services\InternshipService::class)->finishCompletedQuietly((int) $result->user_id);
            }
        });
    }

    protected $fillable = [
        'exam_id',
        'user_id',
        'attempt_number',
        'score',
        'total_points',
        'percentage',
        'passed',
        'answers',
        'completed_at',
        'needs_manual_review',
        'manual_review_scores',
        'reviewed_at',
        'reviewed_by',
    ];

    protected $casts = [
        'answers' => 'array',
        'passed' => 'boolean',
        'percentage' => 'float',
        'completed_at' => 'datetime',
        'needs_manual_review' => 'boolean',
        'manual_review_scores' => 'array',
        'reviewed_at' => 'datetime',
    ];

    public function exam()
    {
        return $this->belongsTo(Exam::class);
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }
}
