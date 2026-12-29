<?php

namespace App\Services;

use App\Models\Test;
use App\Models\Question;
use App\Models\QuestionBank;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use App\Support\SchemaCache;

/**
 * TestBuilderService
 * 
 * Handles standalone test creation and management
 * Separated from course logic
 * Focus: Assessment & Questions
 */
class TestBuilderService
{
    /**
     * Create a new test
     */
    public function createTest(array $data, User $creator): Test
    {
        $insert = [
            'title' => $data['title'],
            'description' => $data['description'] ?? null,
            'type' => $data['type'] ?? 'final',
            'status' => 'draft',
            'time_limit_minutes' => $data['time_limit_minutes'] ?? null,
            'max_attempts' => array_key_exists('max_attempts', $data)
                ? ($data['max_attempts'] === null || $data['max_attempts'] === '' ? null : (int) $data['max_attempts'])
                : 1,
            'passing_score' => isset($data['passing_score']) ? round((float) $data['passing_score'], 2) : 70,
            'randomize_questions' => (bool)($data['randomize_questions'] ?? false),
            'randomize_answers' => (bool)($data['randomize_answers'] ?? false),
            'show_results_immediately' => (bool)($data['show_results_immediately'] ?? true),
            'show_correct_answers' => $this->resolveShowCorrectAnswers($data),
            'show_only_submitted_answers' => $this->resolveShowOnlySubmittedAnswers($data),
            'allow_review' => (bool)($data['allow_review'] ?? true),
            'requires_manual_verification' => (bool)($data['requires_manual_verification'] ?? false),
            'question_source' => $data['question_source'] ?? 'direct',
            'question_set_id' => !empty($data['question_set_id']) ? (int)$data['question_set_id'] : null,
            'created_by' => $creator->id,
            'version' => $data['version'] ?? '1.0.0',
        ];

        if (SchemaCache::hasColumn('tests', 'question_selection')) {
            $insert['question_selection'] = isset($data['question_selection'])
                ? $this->normalizeQuestionSelection($data['question_selection'])
                : null;
        }

        $test = Test::create($insert);

        // Add questions if provided
        if (isset($data['questions']) && is_array($data['questions'])) {
            $this->addQuestionsToTest($test, $data['questions']);
        }

        if (($data['status'] ?? 'draft') === 'published') {
            return $this->publishTest($test->fresh());
        }

        return $test;
    }

    /**
     * Update a test
     */
    public function updateTest(Test $test, array $data): Test
    {
        // Prevent updating published tests that are in use
        if ($test->status === 'published') {
            $usageCount = DB::table('course_test')
                ->where('test_id', $test->id)
                ->count();

            if ($usageCount > 0 && isset($data['questions'])) {
                throw new \Exception('Cannot modify questions of a published test that is linked to courses. Create a new version instead.');
            }
        }

        // Extract questions from data if present
        $questions = $data['questions'] ?? null;
        unset($data['questions']);

        // „Publică” din lista de teste trimite doar status=published; fără verificarea de la publishTest
        // ajungeau publicate teste fără nicio întrebare.
        if (($data['status'] ?? null) === 'published' && $test->status !== 'published') {
            $this->assertCanPublish($test, $data, is_array($questions) ? count($questions) : null);
        }

        // Filtrează doar coloanele care există în tabel (evită "Undefined column")
        $table = $test->getTable();
        $updateData = [];
        foreach ($data as $key => $value) {
            if (SchemaCache::hasColumn($table, $key)) {
                if ($key === 'question_selection') {
                    $value = $this->normalizeQuestionSelection($value);
                }
                $updateData[$key] = $value;
            }
        }

        // question_set_id: asigură int sau null
        if (array_key_exists('question_set_id', $updateData) && empty($updateData['question_set_id'])) {
            $updateData['question_set_id'] = null;
        } elseif (isset($updateData['question_set_id'])) {
            $updateData['question_set_id'] = (int) $updateData['question_set_id'];
        }

        if (array_key_exists('passing_score', $updateData) && $updateData['passing_score'] !== null) {
            $updateData['passing_score'] = round((float) $updateData['passing_score'], 2);
        }
        $test->update($updateData);

        // Cursantul e corectat după pragul de pe legătura curs–test; o schimbare a pragului testului
        // trebuie să ajungă și acolo (altfel adminul vedea pragul nou, iar cursantul pe cel vechi).
        if (array_key_exists('passing_score', $updateData) && $updateData['passing_score'] !== null
            && SchemaCache::hasColumn('course_test', 'passing_score')) {
            DB::table('course_test')->where('test_id', $test->id)->update(['passing_score' => $updateData['passing_score']]);
        }

        // Refresh to get updated question_source if it was changed
        $test->refresh();

        // Handle questions update if provided and test uses direct questions
        if ($questions !== null && $test->question_source === 'direct') {
            $this->syncDirectQuestions($test, $questions);
        }

        return $test->fresh();
    }

    /** Preserve question IDs when a builder submits its full question list. */
    protected function syncDirectQuestions(Test $test, array $questions): void
    {
        $questions = $this->applyDefaultPointsIfNeeded($questions);
        $existing = $test->questions()->get()->keyBy('id');
        $keptIds = [];

        DB::transaction(function () use ($test, $questions, $existing, &$keptIds) {
            foreach ($questions as $index => $questionData) {
                $id = (int) ($questionData['id'] ?? 0);
                $attributes = [
                    'test_id' => $test->id,
                    'question_bank_id' => null,
                    'type' => $this->normalizeQuestionType($questionData['type'] ?? 'multiple_choice'),
                    'content' => $questionData['content'] ?? '',
                    'answers' => $this->normalizeAnswersForType($questionData['type'] ?? 'multiple_choice', $questionData['answers'] ?? []),
                    'points' => isset($questionData['points']) && $questionData['points'] !== '' ? (int) $questionData['points'] : 1,
                    'order' => $questionData['order'] ?? $index,
                    'explanation' => $questionData['explanation'] ?? null,
                    'metadata' => $questionData['metadata'] ?? null,
                ];

                $question = $id > 0 ? $existing->get($id) : null;
                if ($question) {
                    unset($attributes['test_id'], $attributes['question_bank_id']);
                    $question->update($attributes);
                    $keptIds[] = $question->id;
                } else {
                    $question = Question::create($attributes);
                    $keptIds[] = $question->id;
                }
            }

            $test->questions()->whereNotIn('id', $keptIds ?: [0])->delete();
        });
    }

    /**
     * Add questions to a test
     */
    public function addQuestionsToTest(Test $test, array $questions): void
    {
        if ($test->question_source === 'bank') {
            throw new \Exception('Cannot add direct questions to a test that uses a question bank');
        }

        $questions = $this->applyDefaultPointsIfNeeded($questions);

        foreach ($questions as $index => $questionData) {
            Question::create([
                'test_id' => $test->id,
                'question_bank_id' => null,
                'type' => $this->normalizeQuestionType($questionData['type'] ?? 'multiple_choice'),
                'content' => $questionData['content'],
                'answers' => $this->normalizeAnswersForType($questionData['type'] ?? 'multiple_choice', $questionData['answers'] ?? []),
                'points' => isset($questionData['points']) && $questionData['points'] !== '' ? (int) $questionData['points'] : 1,
                'order' => $questionData['order'] ?? $index,
                'explanation' => $questionData['explanation'] ?? null,
                'metadata' => $questionData['metadata'] ?? null,
            ]);
        }
    }

    /**
     * Update a question
     */
    public function updateQuestion(Question $question, array $data): Question
    {
        // Check if question belongs to a published test that's in use
        if ($question->test && $question->test->status === 'published') {
            $usageCount = DB::table('course_test')
                ->where('test_id', $question->test_id)
                ->count();

            if ($usageCount > 0) {
                throw new \Exception('Cannot modify questions of a published test that is linked to courses. Create a new version instead.');
            }
        }

        if (isset($data['answers']) && is_array($data['answers'])) {
            $data['answers'] = $this->normalizeAnswersForType($data['type'] ?? $question->type ?? 'multiple_choice', $data['answers']);
        }

        $question->update($data);
        return $question->fresh();
    }

    /**
     * Delete a question
     */
    public function deleteQuestion(Question $question): bool
    {
        // Check if question belongs to a published test that's in use
        if ($question->test && $question->test->status === 'published') {
            $usageCount = DB::table('course_test')
                ->where('test_id', $question->test_id)
                ->count();

            if ($usageCount > 0) {
                throw new \Exception('Cannot delete questions from a published test that is linked to courses.');
            }
        }

        return $question->delete();
    }

    /**
     * Publish a test
     */
    /**
     * Testul are întrebări de pus cursantului (direct sau din bancă). $data = câmpurile care urmează să se salveze.
     */
    private function assertCanPublish(Test $test, array $data, ?int $directQuestionCount): void
    {
        $source = $data['question_source'] ?? $test->question_source ?: 'direct';
        if ($source === 'bank') {
            $bankId = array_key_exists('question_set_id', $data) ? $data['question_set_id'] : $test->question_set_id;
            $bank = $bankId ? QuestionBank::find($bankId) : null;
            if (! $bank || $bank->questions()->count() === 0) {
                throw \Illuminate\Validation\ValidationException::withMessages([
                    'status' => 'Testul nu poate fi publicat: banca de întrebări lipsește sau e goală.',
                ]);
            }

            return;
        }
        if (($directQuestionCount ?? $test->questions()->count()) === 0) {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'status' => 'Testul nu poate fi publicat fără întrebări. Adaugă cel puțin o întrebare.',
            ]);
        }
        // null = întrebările deja salvate; o întrebare abia adăugată și necompletată nu ajunge la cursanți
        if ($directQuestionCount === null) {
            foreach ($test->questions()->orderBy('order')->orderBy('id')->get()->values() as $index => $question) {
                if (self::isUntouchedPlaceholder($question)) {
                    throw \Illuminate\Validation\ValidationException::withMessages([
                        'status' => 'Testul nu poate fi publicat: întrebarea '.($index + 1).' nu e completată. Scrie întrebarea și răspunsurile sau șterge-o.',
                    ]);
                }
            }
        }
    }

    /** Întrebarea-model pusă de „Adaugă întrebare”, cu textul sau cu răspunsurile rămase neschimbate. */
    public static function isUntouchedPlaceholder(Question $question): bool
    {
        $plain = fn ($html) => trim(html_entity_decode(strip_tags((string) $html), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
        if (in_array($plain($question->content), ['', 'Întrebare nouă'], true)
            && ! preg_match('/<(img|video|iframe)\b/i', (string) $question->content)) {
            return true;
        }
        $answers = array_map(fn ($a) => $plain(is_array($a) ? ($a['text'] ?? '') : $a), (array) $question->answers);

        return array_values($answers) === ['Răspuns A', 'Răspuns B'];
    }

    public function publishTest(Test $test): Test
    {
        $this->assertCanPublish($test, [], null);

        $test->update(['status' => 'published']);
        return $test->fresh();
    }

    /**
     * Delete a test (soft delete).
     * Elimină mai întâi legăturile din course_test; altfel testul rămâne referit de cursuri
     * iar soft delete nu declanșează CASCADE la nivel de FK.
     */
    public function deleteTest(Test $test): bool
    {
        return DB::transaction(function () use ($test) {
            if (SchemaCache::hasTable('course_test')) {
                DB::table('course_test')->where('unlock_after_test_id', $test->id)->update(['unlock_after_test_id' => null]);
                DB::table('course_test')->where('test_id', $test->id)->delete();
            }

            return $test->delete();
        });
    }

    /**
     * Create a question bank
     */
    public function createQuestionBank(array $data, User $creator): QuestionBank
    {
        $bank = QuestionBank::create([
            'title' => $data['title'],
            'description' => $data['description'] ?? null,
            'status' => $data['status'] ?? 'draft',
            'created_by' => $creator->id,
        ]);

        // Add questions if provided
        if (isset($data['questions']) && is_array($data['questions'])) {
            $this->addQuestionsToBank($bank, $data['questions']);
        }

        return $bank;
    }

    /**
     * Add questions to a question bank
     */
    public function addQuestionsToBank(QuestionBank $bank, array $questions): void
    {
        foreach ($questions as $index => $questionData) {
            Question::create([
                'test_id' => null,
                'question_bank_id' => $bank->id,
                'type' => $this->normalizeQuestionType($questionData['type'] ?? 'multiple_choice'),
                'content' => $questionData['content'],
                'answers' => $this->normalizeAnswersForType($questionData['type'] ?? 'multiple_choice', $questionData['answers'] ?? []),
                'points' => isset($questionData['points']) && $questionData['points'] !== '' ? (int) $questionData['points'] : 1,
                'order' => $questionData['order'] ?? $index,
                'explanation' => $questionData['explanation'] ?? null,
                'metadata' => $questionData['metadata'] ?? null,
            ]);
        }
    }

    /**
     * Increment version string (e.g., "1.0.0" -> "1.0.1")
     */
    protected function incrementVersion(string $version): string
    {
        $parts = explode('.', $version);
        $lastIndex = count($parts) - 1;
        $parts[$lastIndex] = (int)$parts[$lastIndex] + 1;
        return implode('.', $parts);
    }

    /**
     * Implicit test total: 100 puncte, distribuite egal pe întrebări
     * când niciuna nu are punctaj introdus manual.
     */
    protected function applyDefaultPointsIfNeeded(array $questions): array
    {
        $count = count($questions);
        if ($count === 0) {
            return $questions;
        }

        $hasManualPoints = false;
        foreach ($questions as $q) {
            if (!is_array($q)) {
                continue;
            }
            if (array_key_exists('points', $q) && $q['points'] !== null && $q['points'] !== '') {
                $hasManualPoints = true;
                break;
            }
        }

        if ($hasManualPoints) {
            return $questions;
        }

        if ($count > 100) {
            // Fallback: păstrăm minim 1 punct/întrebare (nu putem împărți 100 în int >=1 la >100 întrebări)
            foreach ($questions as $i => $q) {
                if (!is_array($q)) {
                    continue;
                }
                $questions[$i]['points'] = 1;
            }
            return $questions;
        }

        $base = intdiv(100, $count);
        $remainder = 100 - ($base * $count);
        foreach ($questions as $i => $q) {
            if (!is_array($q)) {
                continue;
            }
            $questions[$i]['points'] = $base + ($i < $remainder ? 1 : 0);
        }

        return $questions;
    }

    protected function normalizeQuestionSelection($selection): ?array
    {
        if (!is_array($selection)) {
            return null;
        }

        $normalized = $selection;
        if (!array_key_exists('include_starred', $normalized)) {
            $normalized['include_starred'] = true;
        } else {
            $normalized['include_starred'] = (bool) $normalized['include_starred'];
        }

        if (isset($normalized['count'])) {
            $normalized['count'] = max(0, (int) $normalized['count']);
        }

        if (isset($normalized['folder_ids']) && is_array($normalized['folder_ids'])) {
            $normalized['folder_ids'] = array_values(array_unique(array_filter(array_map('intval', $normalized['folder_ids']))));
        }

        return $normalized;
    }

    protected function normalizeQuestionType(?string $type): string
    {
        $type = strtolower(trim((string) $type));
        $allowed = ['multiple_choice', 'single_choice', 'true_false', 'yes_no', 'matching', 'image_matching', 'ordering'];

        return in_array($type, $allowed, true) ? $type : 'multiple_choice';
    }

    public function normalizeQuestionAnswersForType(?string $questionType, array $answers): array
    {
        return $this->normalizeAnswersForType($questionType, $answers);
    }

    protected function normalizeAnswersForType(?string $questionType, array $answers): array
    {
        $type = $this->normalizeQuestionType($questionType);
        $normalized = [];

        foreach (array_values($answers) as $idx => $item) {
            $row = is_array($item) ? $item : [];

            if ($type === 'matching') {
                $left = $row['left'] ?? $row['text'] ?? $row['question'] ?? '';
                $right = $row['right'] ?? $row['answer_text'] ?? $row['content'] ?? '';
                $left = is_string($left) ? $left : (string) $left;
                $right = is_string($right) ? $right : (string) $right;

                $normalized[] = [
                    'left' => $left,
                    'right' => $right,
                    'text' => $left,
                    'answer_text' => $right,
                    'is_correct' => true,
                    'order' => $idx,
                ];
                continue;
            }

            if ($type === 'image_matching') {
                $left = $row['left'] ?? $row['text'] ?? $row['question'] ?? '';
                $imageUrl = $row['image_url'] ?? $row['imageUrl'] ?? $row['image'] ?? '';
                $left = is_string($left) ? $left : (string) $left;
                $imageUrl = is_string($imageUrl) ? $imageUrl : (string) $imageUrl;
                $imageUrl = \App\Support\QuestionImageUrl::sanitize($imageUrl);
                $normalized[] = [
                    'left' => $left,
                    'text' => $left,
                    'image_url' => $imageUrl,
                    'is_correct' => true,
                    'order' => $idx,
                ];
                continue;
            }

            if ($type === 'ordering') {
                $text = $row['text'] ?? $row['answer_text'] ?? $row['content'] ?? $row['label'] ?? '';
                $normalized[] = [
                    'text' => is_string($text) ? $text : (string) $text,
                    'is_correct' => true,
                    'order' => $idx,
                ];
                continue;
            }

            $text = $row['text'] ?? $row['answer_text'] ?? $row['content'] ?? '';
            $normalized[] = [
                'text' => is_string($text) ? $text : (string) $text,
                'is_correct' => filter_var($row['is_correct'] ?? false, FILTER_VALIDATE_BOOLEAN),
                'order' => isset($row['order']) ? (int) $row['order'] : $idx,
            ];
        }

        if ($type === 'yes_no') {
            $noIsCorrect = false;
            foreach ($normalized as $answer) {
                $text = mb_strtolower(trim((string) ($answer['text'] ?? '')));
                if (! empty($answer['is_correct']) && in_array($text, ['nu', 'no', 'fals', 'false'], true)) {
                    $noIsCorrect = true;
                    break;
                }
            }

            return [
                ['text' => 'Da', 'is_correct' => ! $noIsCorrect, 'order' => 0],
                ['text' => 'Nu', 'is_correct' => $noIsCorrect, 'order' => 1],
            ];
        }

        if (in_array($type, ['single_choice', 'true_false', 'yes_no'], true)) {
            $correctIndex = null;
            foreach ($normalized as $idx => $answer) {
                if (! empty($answer['is_correct'])) {
                    $correctIndex = $idx;
                    break;
                }
            }
            $correctIndex ??= 0;
            foreach ($normalized as $idx => $answer) {
                $normalized[$idx]['is_correct'] = $idx === $correctIndex;
            }
        }

        return $normalized;
    }

    private function resolveShowOnlySubmittedAnswers(array $data): bool
    {
        if (array_key_exists('show_only_submitted_answers', $data)) {
            return (bool) $data['show_only_submitted_answers'];
        }

        return ! (bool) ($data['show_correct_answers'] ?? false);
    }

    private function resolveShowCorrectAnswers(array $data): bool
    {
        if ($this->resolveShowOnlySubmittedAnswers($data)) {
            return false;
        }

        return (bool) ($data['show_correct_answers'] ?? false);
    }
}
