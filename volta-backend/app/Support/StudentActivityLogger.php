<?php

namespace App\Support;

use App\Models\ActivityLog;
use App\Models\Course;
use App\Models\ExamResult;
use App\Models\TestResult;
use App\Models\User;
use Illuminate\Support\Facades\DB;

class StudentActivityLogger
{
    /**
     * @return bool True if a new completed_course log was written.
     */
    public static function logCompletedCourseIfFirst(User $user, Course $course): bool
    {
        if ($user->isLearningActivityExempt()) {
            return false;
        }

        if (self::hasActionForModel($user->id, 'completed_course', 'Course', $course->id)) {
            return false;
        }

        ActivityLog::create([
            'user_id' => $user->id,
            'action' => 'completed_course',
            'model_type' => 'Course',
            'model_id' => $course->id,
            'description' => "{$user->name} a finalizat cursul \"{$course->title}\"",
            'new_values' => [
                'course_id' => $course->id,
                'course_title' => $course->title,
                'progress_percentage' => 100,
                'completed_at' => now()->toDateTimeString(),
            ],
            'ip_address' => request()?->ip(),
            'user_agent' => request()?->userAgent(),
        ]);

        return true;
    }

    /**
     * Log exam/test completion only on first passing attempt for that assessment.
     */
    public static function logCompletedExamIfFirstPass(
        User $user,
        string $modelType,
        int $modelId,
        string $description,
        array $newValues
    ): bool {
        if ($user->isLearningActivityExempt()) {
            return false;
        }

        if (empty($newValues['passed'])) {
            return false;
        }

        if (self::hasActionForModel($user->id, 'completed_exam', $modelType, $modelId)) {
            return false;
        }

        ActivityLog::create([
            'user_id' => $user->id,
            'action' => 'completed_exam',
            'model_type' => $modelType,
            'model_id' => $modelId,
            'description' => $description,
            'new_values' => $newValues,
            'ip_address' => request()?->ip(),
            'user_agent' => request()?->userAgent(),
        ]);

        return true;
    }

    /** Promovarea stabilită de admin (verificare manuală, scor corectat) apare în jurnal la numele cursantului. */
    public static function logPassAfterReview(TestResult|ExamResult $result): void
    {
        $isTest = $result instanceof TestResult;
        $assessment = $isTest ? $result->test : $result->exam;
        $user = User::find($result->user_id);
        $modelType = $isTest ? 'Test' : 'Exam';
        if (! $result->passed || ! $assessment || ! $user || $user->isLearningActivityExempt()
            || self::hasActionForModel($user->id, 'completed_exam', $modelType, (int) $assessment->id)) {
            return;
        }

        $percentage = (float) $result->percentage;
        ActivityLog::create([
            'user_id' => $user->id,
            'action' => 'completed_exam',
            'model_type' => $modelType,
            'model_id' => $assessment->id,
            'description' => "{$user->name} a finalizat testul \"{$assessment->title}\" și a obținut {$percentage}%",
            'new_values' => [
                'exam_id' => $assessment->id,
                'exam_title' => $assessment->title,
                'score' => $result->score,
                'percentage' => $percentage,
                'passed' => true,
                'attempt_number' => $result->attempt_number,
                'reviewed' => true,
            ],
        ]);
    }

    public static function hasActionForModel(int $userId, string $action, string $modelType, int $modelId): bool
    {
        return ActivityLog::query()
            ->where('user_id', $userId)
            ->where('action', $action)
            ->where('model_id', $modelId)
            ->where(function ($q) use ($modelType) {
                $q->where('model_type', $modelType)
                    ->orWhere('model_type', 'App\\Models\\' . $modelType);
            })
            ->exists();
    }

}
