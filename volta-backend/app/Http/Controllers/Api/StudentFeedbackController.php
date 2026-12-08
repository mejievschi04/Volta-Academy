<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class StudentFeedbackController extends Controller
{
    public function store(Request $request)
    {
        $user = $request->user();
        abort_unless(($user->role ?? 'student') === 'student', 403);

        $feedback = $request->validate([
            'rating' => 'required|integer|between:1,5',
            'message' => 'nullable|string|max:1000',
        ]);
        $submittedAt = now();

        DB::transaction(function () use ($user, $feedback, $submittedAt) {
            DB::table('student_feedback')->upsert([
                'user_id' => $user->id,
                'rating' => $feedback['rating'],
                'message' => $feedback['message'] ?? null,
                'submitted_at' => $submittedAt,
            ], ['user_id'], ['rating', 'message', 'submitted_at']);

            User::whereKey($user->id)
                ->whereNull('feedback_prompt_completed_at')
                ->update(['feedback_prompt_completed_at' => $submittedAt]);
        });

        return response()->noContent();
    }

    public function index(Request $request)
    {
        abort_unless($request->user()->isAdmin(), 403);

        $scores = DB::table('student_feedback')
            ->join('users', 'users.id', '=', 'student_feedback.user_id')
            ->select('student_feedback.user_id', 'users.name', 'rating', 'message')
            ->orderByDesc('submitted_at')
            ->orderByDesc('student_feedback.user_id')
            ->paginate(20);

        return response()->json([
            'scores' => $scores,
            'average' => DB::table('student_feedback')->avg('rating'),
        ]);
    }
}
