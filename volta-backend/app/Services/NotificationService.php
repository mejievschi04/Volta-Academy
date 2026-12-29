<?php

namespace App\Services;

use App\Models\Course;
use App\Models\Event;
use App\Models\EventQuestion;
use App\Models\Exam;
use App\Models\Internship;
use App\Models\Notification;
use App\Models\User;
use App\Support\SchemaCache;
use Carbon\CarbonImmutable;

/**
 * Notificările păstrate intenționat: curs atribuit, examen de dat și încercare în plus (elev),
 * stagiu încheiat (elev, admin și responsabil), curs finalizat (staff), cerere de
 * înregistrare (admin) și întrebare la un eveniment (admin). Publicarea unui curs și mesajele
 * din chat nu mai creează notificări.
 */
class NotificationService
{
    public function __construct(
        protected EmailNotificationService $emailNotificationService
    ) {}

    /**
     * Anunță elevul că i s-a atribuit un curs; termenul limită, dacă există, apare în text.
     */
    public function notifyCourseEnrolled(User $student, Course $course): void
    {
        if (! SchemaCache::hasTable('notifications') || $student->isLearningActivityExempt()) {
            return;
        }

        if ($this->hasRecentNotification($student->id, 'course_assigned', ['course_id' => $course->id])) {
            return;
        }

        $deadlineAt = $course->deadline_at;
        $deadline = $deadlineAt
            ? CarbonImmutable::parse($deadlineAt)->timezone(config('app.timezone'))->format('d.m.Y H:i')
            : null;
        $title = 'Curs nou atribuit';
        $description = 'Ți-a fost atribuit cursul "' . $course->title . '"'
            . ($deadline ? ', de finalizat până la ' . $deadline . '.' : '.');
        $actionUrl = '/courses/' . $course->id;

        Notification::create([
            'user_id' => $student->id,
            'type' => 'course_assigned',
            'title' => $title,
            'description' => $description,
            'data' => ['course_id' => $course->id],
            'action_url' => $actionUrl,
            'severity' => $deadline ? 'warning' : 'info',
        ]);

        $this->emailNotificationService->sendToUser($student, $title, $description, $actionUrl, 'Deschide cursul');
    }

    /**
     * Notify staff when a student completes a course.
     */
    public function notifyCourseCompleted(User $student, Course $course): void
    {
        if (! SchemaCache::hasTable('notifications')) {
            return;
        }

        $staffQuery = User::query()->whereIn('role', ['admin', 'instructor']);

        if ($course->teacher_id) {
            $staffQuery->where(function ($q) use ($course) {
                $q->where('role', 'admin')
                    ->orWhere('id', $course->teacher_id);
            });
        }

        $staffUsers = $staffQuery->get();
        $title = 'Curs finalizat';
        $description = $student->name . ' a finalizat cursul "' . $course->title . '"';
        $actionUrl = "/admin/courses/{$course->id}";

        foreach ($staffUsers as $staff) {
            Notification::create([
                'user_id' => $staff->id,
                'type' => 'course_completed',
                'title' => $title,
                'description' => $description,
                'data' => ['course_id' => $course->id, 'user_id' => $student->id],
                'action_url' => $actionUrl,
                'severity' => 'info',
            ]);
        }

        $this->emailNotificationService->sendToMany(
            $staffUsers,
            $title,
            $description,
            $actionUrl,
            'Vezi cursul'
        );
    }

    /**
     * Notify admins when someone requests registration (status pending).
     */
    public function notifyRegistrationRequested(User $user): void
    {
        if (! SchemaCache::hasTable('notifications')) {
            return;
        }

        $admins = User::where('role', 'admin')->get();
        $title = 'Cerere de înregistrare';
        $description = "{$user->name} ({$user->email}) a solicitat înregistrarea.";
        $actionUrl = "/admin/users/{$user->id}";

        foreach ($admins as $admin) {
            Notification::create([
                'user_id' => $admin->id,
                'type' => 'registration_requested',
                'title' => $title,
                'description' => $description,
                'data' => ['user_id' => $user->id],
                'action_url' => $actionUrl,
                'severity' => 'warning',
            ]);
        }

        $this->emailNotificationService->sendToMany(
            $admins,
            $title,
            $description,
            $actionUrl,
            'Revizuiește cererea'
        );
    }

    /**
     * Anunță administratorii când un utilizator lasă o întrebare la tema unui eveniment.
     */
    public function notifyEventQuestion(User $asker, Event $event, EventQuestion $question): void
    {
        if (! SchemaCache::hasTable('notifications')) {
            return;
        }

        $admins = User::query()
            ->where('role', 'admin')
            ->where('id', '!=', $asker->id)
            ->get();

        if ($admins->isEmpty()) {
            return;
        }

        $excerpt = trim(preg_replace('/\s+/u', ' ', (string) $question->body) ?? '');
        if (mb_strlen($excerpt) > 140) {
            $excerpt = rtrim(mb_substr($excerpt, 0, 137)).'…';
        }

        $title = 'Întrebare la eveniment';
        $description = $asker->name.' a întrebat la „'.$event->title.'”: '.$excerpt;
        $actionUrl = '/admin/events?event='.$event->id;

        foreach ($admins as $admin) {
            Notification::create([
                'user_id' => $admin->id,
                'type' => 'event_question',
                'title' => $title,
                'description' => $description,
                'data' => [
                    'event_id' => $event->id,
                    'event_question_id' => $question->id,
                    'user_id' => $asker->id,
                ],
                'action_url' => $actionUrl,
                'severity' => 'info',
            ]);
        }

        $this->emailNotificationService->sendToMany(
            $admins,
            $title,
            $description,
            $actionUrl,
            'Vezi întrebarea'
        );
    }

    /**
     * Un examen publicat a ajuns la cursanți noi. Fiecare e anunțat o singură dată per examen,
     * chiar dacă examenul e retras și publicat din nou.
     *
     * @param  iterable<int>  $userIds
     */
    public function notifyExamAssigned(Exam $exam, iterable $userIds): void
    {
        $this->quietly(function () use ($exam, $userIds) {
            $ids = collect($userIds)->map(fn ($id) => (int) $id)->unique();
            if ($ids->isEmpty()) {
                return;
            }
            $told = Notification::where('type', 'exam_assigned')->where('data->exam_id', $exam->id)->pluck('user_id');
            $this->send(
                User::query()->whereIn('id', $ids->diff($told))->get(),
                'exam_assigned',
                'Test nou de dat',
                'Ai de dat testul „'.$exam->title.'”.',
                "/exams/{$exam->id}",
                ['exam_id' => $exam->id],
                'Deschide testul'
            );
        });
    }

    /** @param  array<string, int>  $data */
    public function notifyExtraAttempt(int $userId, string $title, string $actionUrl, array $data): void
    {
        $this->quietly(fn () => $this->send(
            User::query()->whereKey($userId)->get(),
            'extra_attempt',
            'Încercare în plus',
            'Ai primit încă o încercare la testul „'.$title.'”.',
            $actionUrl,
            $data,
            'Deschide testul'
        ));
    }

    /** Stagiul s-a încheiat cu „Finisat”: află cursantul, responsabilul și administratorii. */
    public function notifyInternshipFinished(Internship $internship, ?int $exceptUserId = null): void
    {
        $this->quietly(function () use ($internship, $exceptUserId) {
            $intern = $internship->user()->first();
            if (! $intern) {
                return;
            }
            $team = $internship->team()->first()?->name;
            $data = ['internship_id' => $internship->id, 'user_id' => $intern->id];
            $this->send(collect([$intern]), 'internship_finished', 'Stagiu încheiat',
                'Felicitări, ai încheiat stagiul!'.($team ? ' Acum faci parte din echipa „'.$team.'”.' : ''),
                '/courses', $data, 'Deschide platforma');

            $staff = User::query()
                ->where(fn ($q) => $q->where('role', 'admin')->when($internship->mentor_id, fn ($q) => $q->orWhere('id', $internship->mentor_id)))
                ->whereNotIn('id', array_filter([$intern->id, $exceptUserId]))
                ->get();
            $admins = $staff->where('role', 'admin');
            $text = $intern->name.' a încheiat stagiul.'.($team ? ' Echipa: „'.$team.'”.' : '');
            $this->send($admins, 'internship_finished', 'Stagiu încheiat', $text, '/admin/internships', $data, 'Vezi stagiarii');
            $this->send($staff->where('role', '!=', 'admin'), 'internship_finished', 'Stagiu încheiat', $text, null, $data);
        });
    }

    /** @param  iterable<User>  $users */
    private function send(iterable $users, string $type, string $title, string $description, ?string $actionUrl, array $data, string $actionLabel = 'Deschide în platformă'): void
    {
        $users = collect($users)->filter(fn (User $user) => $this->emailNotificationService->isActiveUser($user));
        foreach ($users as $user) {
            Notification::create([
                'user_id' => $user->id,
                'type' => $type,
                'title' => $title,
                'description' => $description,
                'data' => $data,
                'action_url' => $actionUrl,
                'severity' => 'info',
            ]);
        }
        if ($users->isNotEmpty()) {
            $this->emailNotificationService->sendToMany($users, $title, $description, $actionUrl, $actionLabel);
        }
    }

    /** O notificare eșuată nu trebuie să oprească salvarea care a declanșat-o. */
    private function quietly(callable $callback): void
    {
        if (! SchemaCache::hasTable('notifications')) {
            return;
        }
        try {
            $callback();
        } catch (\Throwable $e) {
            report($e);
        }
    }

    private function hasRecentNotification(int $userId, string $type, array $dataMatch, int $days = 1): bool
    {
        $query = Notification::where('user_id', $userId)
            ->where('type', $type)
            ->where('created_at', '>=', now()->subDays($days));

        foreach ($dataMatch as $key => $value) {
            $query->where('data->' . $key, $value);
        }

        return $query->exists();
    }
}
