<?php

namespace App\Services;

use App\Models\ContentBlock;
use App\Models\Course;
use App\Models\CourseTest;
use App\Models\Event;
use App\Models\Exam;
use App\Models\ExamAnswer;
use App\Models\ExamQuestion;
use App\Models\Lesson;
use App\Models\Module;
use App\Models\Question;
use App\Models\Setting;
use App\Models\Team;
use App\Models\Test;
use App\Models\User;
use App\Support\SchemaCache;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;

/**
 * Importă fișierul JSON din Setări (GenerateDataExportJob). Adaugă ce lipsește și suprascrie ce există,
 * după id (utilizatorii după email); nu șterge nimic în plus față de fișier.
 */
class SettingsImportService
{
    /** @var array<int, int> id-ul utilizatorului din fișier => id-ul lui de aici */
    private array $userIds = [];

    /** @var array<string, array<string, string>> tabel => [coloană => tabelul la care trimite] */
    private array $references = [];

    /** @var array<string, array<int, true>> id-urile existente, pe tabel */
    private array $existingIds = [];

    private int $createdUsers = 0;

    /** @return array{created_users: int} */
    public function import(array $data, User $actor): array
    {
        return Model::unguarded(fn () => DB::transaction(function () use ($data, $actor) {
            $this->importSettings($this->rows($data, 'settings'));
            foreach ($this->rows($data, 'users') as $row) {
                $this->importUser($row, $actor);
            }
            // testele înaintea cursurilor: legăturile curs–test au nevoie de ele
            foreach ($this->rows($data, 'tests') as $row) {
                $this->persist(Test::class, $row, ['created_by' => $this->userId($row['created_by'] ?? null) ?? $actor->id]);
                foreach ($this->rows($row, 'questions') as $question) {
                    $this->persist(Question::class, $question, ['test_id' => $row['id']]);
                }
            }
            foreach ($this->rows($data, 'courses') as $row) {
                $this->importCourse($row);
            }
            foreach ($this->rows($data, 'teams') as $row) {
                $this->importTeam($row, $actor);
            }
            foreach ($this->rows($data, 'exams') as $row) {
                $this->importExam($row);
            }
            foreach ($this->rows($data, 'events') as $row) {
                $this->persist(Event::class, $row);
            }
            $this->syncPostgresSequences();

            return ['created_users' => $this->createdUsers];
        }));
    }

    private function importSettings(array $rows): void
    {
        foreach ($rows as $row) {
            // starea backupului automat ține de serverul acesta, nu de fișier
            if (! isset($row['key'], $row['value']) || str_starts_with((string) $row['key'], 'backup_last_')) {
                continue;
            }
            Setting::set($row['key'], $row['value'], $row['type'] ?? 'string', $row['description'] ?? null);
        }
    }

    private function importUser(array $row, User $actor): void
    {
        $email = strtolower(trim((string) ($row['email'] ?? '')));
        if ($email === '') {
            return;
        }
        $user = User::withTrashed()->whereRaw('LOWER(email) = ?', [$email])->first();
        $attributes = $this->attributes(User::class, $row);
        unset($attributes['id'], $attributes['password'], $attributes['remember_token']);
        if ($user && $user->id === $actor->id) {
            // cine importă nu își poate pierde accesul din cauza unui fișier vechi
            unset($attributes['role'], $attributes['status'], $attributes['must_change_password']);
        }
        if (! $user) {
            // Parolele nu intră în export: contul recreat primește parola implicită și o schimbă la prima intrare.
            $user = new User(['password' => Hash::make('volta2026')]);
            $attributes['must_change_password'] = true;
            if (is_numeric($row['id'] ?? null) && ! $this->exists('users', (int) $row['id'])) {
                $attributes['id'] = (int) $row['id'];
            }
            $this->createdUsers++;
        }
        $user->fill(['email' => $email, 'deleted_at' => null] + $attributes)->save();
        $this->existingIds['users'][$user->id] = true;
        if (is_numeric($row['id'] ?? null)) {
            $this->userIds[(int) $row['id']] = (int) $user->id;
        }
    }

    private function importCourse(array $row): void
    {
        $course = $this->persist(Course::class, $row);
        if (! $course) {
            return;
        }
        foreach ($this->rows($row, 'modules') as $moduleRow) {
            $module = $this->persist(Module::class, $moduleRow, ['course_id' => $course->id]);
            foreach ($module ? $this->rows($moduleRow, 'lessons') : [] as $lesson) {
                $this->importLesson($lesson, $course->id, $module->id);
            }
        }
        foreach ($this->rows($row, 'lessons') as $lesson) {
            if (empty($lesson['module_id'])) {
                $this->importLesson($lesson, $course->id, null);
            }
        }
        foreach ($this->rows($row, isset($row['course_tests']) ? 'course_tests' : 'courseTests') as $link) {
            // aceeași legătură refăcută între timp are alt id
            $same = CourseTest::query()
                ->where('course_id', $course->id)
                ->where('test_id', $link['test_id'] ?? 0)
                ->where('scope', $link['scope'] ?? 'course')
                ->where('scope_id', $link['scope_id'] ?? null)
                ->value('id');
            $this->persist(CourseTest::class, $same ? ['id' => $same] + $link : $link, ['course_id' => $course->id]);
        }
    }

    private function importLesson(array $row, int $courseId, ?int $moduleId): void
    {
        $lesson = $this->persist(Lesson::class, $row, ['course_id' => $courseId, 'module_id' => $moduleId]);
        $blocks = $this->rows($row, isset($row['content_blocks']) ? 'content_blocks' : 'contentBlocks');
        foreach ($lesson ? $blocks : [] as $block) {
            $this->persist(ContentBlock::class, $block, ['lesson_id' => $lesson->id]);
        }
    }

    private function importTeam(array $row, User $actor): void
    {
        $team = $this->persist(Team::class, $row, ['owner_id' => $this->userId($row['owner_id'] ?? null) ?? $actor->id]);
        if (! $team) {
            return;
        }
        $userIds = array_filter(array_map(fn ($user) => $this->userId($user['id'] ?? null), $this->rows($row, 'users')));
        $courseIds = array_filter(array_column($this->rows($row, 'courses'), 'id'), fn ($id) => $this->exists('courses', (int) $id));
        if ($courseIds !== []) {
            $team->courses()->sync($courseIds);
        }
        if ($userIds !== []) {
            $team->users()->sync(array_unique($userIds));
            foreach (User::whereIn('id', $userIds)->get() as $user) {
                app(UserAssignedCoursesService::class)->enrollUserInLinkedTeamCourses($user);
            }
        }
    }

    private function importExam(array $row): void
    {
        $exam = $this->persist(Exam::class, $row);
        foreach ($exam ? $this->rows($row, 'questions') : [] as $questionRow) {
            $question = $this->persist(ExamQuestion::class, $questionRow, ['exam_id' => $exam->id]);
            foreach ($question ? $this->rows($questionRow, 'answers') : [] as $answer) {
                $this->persist(ExamAnswer::class, $answer, ['exam_question_id' => $question->id]);
            }
        }
    }

    /**
     * Creează sau suprascrie rândul cu id-ul din fișier. Null dacă trimite la ceva obligatoriu care nu există.
     *
     * @param  class-string<Model>  $class
     */
    private function persist(string $class, array $row, array $overrides = []): ?Model
    {
        if (! is_numeric($row['id'] ?? null)) {
            return null;
        }
        $table = (new $class)->getTable();
        $attributes = array_merge($this->attributes($class, $row), $overrides);
        foreach ($this->references($table) as $column => $target) {
            if (! isset($attributes[$column])) {
                continue;
            }
            if ($target === 'users' && ! array_key_exists($column, $overrides)) {
                $attributes[$column] = $this->userId($attributes[$column]);
            } elseif (! $this->exists($target, (int) $attributes[$column])) {
                $attributes[$column] = null; // ex. folderul de întrebări, care nu intră în export
            }
            if ($attributes[$column] === null && ! $this->isNullable($table, $column)) {
                return null;
            }
        }

        $query = $class::query();
        if (in_array(SoftDeletes::class, class_uses_recursive($class), true)) {
            $query->withTrashed();
            $attributes['deleted_at'] = null;
        }
        $model = $query->updateOrCreate(['id' => (int) $row['id']], $attributes);
        if (isset($this->existingIds[$table])) {
            $this->existingIds[$table][(int) $model->id] = true;
        }

        return $model;
    }

    /**
     * Doar coloanele reale: exportul include și relații (`teacher`) și atribute calculate (`image_url`).
     *
     * @param  class-string<Model>  $class
     */
    private function attributes(string $class, array $row): array
    {
        $model = new $class;
        $attributes = [];
        foreach ($row as $key => $value) {
            if (! SchemaCache::hasColumn($model->getTable(), (string) $key)) {
                continue;
            }
            if (is_array($value)) {
                if (! $model->hasCast($key)) {
                    continue;
                }
            } elseif (is_string($value) && preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/', $value)) {
                // în fișier orele sunt în UTC, în bază în ora aplicației
                $value = Carbon::parse($value)->setTimezone(config('app.timezone'));
            }
            $attributes[$key] = $value;
        }

        return $attributes;
    }

    private function userId(mixed $id): ?int
    {
        if (! is_numeric($id)) {
            return null;
        }

        return $this->userIds[(int) $id] ?? null;
    }

    private function exists(string $table, int $id): bool
    {
        $this->existingIds[$table] ??= array_fill_keys(DB::table($table)->pluck('id')->all(), true);

        return isset($this->existingIds[$table][$id]);
    }

    /** @return array<string, string> */
    private function references(string $table): array
    {
        return $this->references[$table] ??= collect(Schema::getForeignKeys($table))
            ->filter(fn (array $key) => count($key['columns']) === 1)
            ->mapWithKeys(fn (array $key) => [$key['columns'][0] => $key['foreign_table']])
            ->all();
    }

    private function isNullable(string $table, string $column): bool
    {
        return (bool) (collect(Schema::getColumns($table))->firstWhere('name', $column)['nullable'] ?? true);
    }

    /** @return list<array<string, mixed>> */
    private function rows(array $data, string $key): array
    {
        return array_values(array_filter(is_array($data[$key] ?? null) ? $data[$key] : [], 'is_array'));
    }

    /** Rândurile importate își păstrează id-ul; fără asta, următorul rând nou ar primi un id deja folosit. */
    private function syncPostgresSequences(): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            return;
        }
        $classes = [User::class, Course::class, Module::class, Lesson::class, ContentBlock::class, CourseTest::class,
            Team::class, Test::class, Question::class, Exam::class, ExamQuestion::class, ExamAnswer::class, Event::class];
        foreach ($classes as $class) {
            $table = (new $class)->getTable();
            // niciodată înapoi: id-urile șterse nu se refolosesc
            DB::select("select setval(pg_get_serial_sequence('{$table}', 'id'), greatest((select coalesce(max(id), 1) from {$table}), nextval(pg_get_serial_sequence('{$table}', 'id'))))");
        }
    }
}
