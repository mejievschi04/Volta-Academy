<?php

namespace Tests\Feature;

use App\Models\GuideDocument;
use App\Models\User;
use App\Services\GuideCorpusSearch;
use App\Services\GuideDocumentAnswerer;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class GuideDocumentsTest extends TestCase
{
    use RefreshDatabase;

    private const PROCEDURE = 'Procedura de concediu: angajatul anunta conducerea cu paisprezece zile inainte de prima zi libera.';

    public function test_student_cannot_upload_or_delete_documents(): void
    {
        $instructor = User::factory()->create(['role' => 'instructor', 'status' => 'active']);
        $student = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $document = $this->documentFor($instructor);

        $file = UploadedFile::fake()->createWithContent('procedura.txt', self::PROCEDURE);

        $this->actingAs($student, 'sanctum')
            ->post('/api/guides/documents', ['file' => $file])
            ->assertForbidden();

        $this->actingAs($student, 'sanctum')
            ->deleteJson('/api/guides/documents/' . $document->id)
            ->assertForbidden();

        $this->assertNotNull($document->fresh());
    }

    public function test_instructor_uploads_text_and_listing_hides_extracted_text(): void
    {
        $instructor = User::factory()->create(['role' => 'instructor', 'status' => 'active']);
        $student = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $file = UploadedFile::fake()->createWithContent('procedura.txt', self::PROCEDURE);

        $created = $this->actingAs($instructor, 'sanctum')
            ->post('/api/guides/documents', ['file' => $file])
            ->assertCreated()
            ->assertJsonPath('document.original_name', 'procedura.txt');

        $path = GuideDocument::query()->value('storage_path');
        $this->assertNotEmpty($path);
        Storage::disk('public')->assertExists($path);
        $this->assertStringContainsString('concediu', (string) GuideDocument::query()->value('extracted_text'));

        $listed = $this->actingAs($student, 'sanctum')
            ->getJson('/api/guides/documents')
            ->assertOk()
            ->json('data.0');

        $this->assertSame($created->json('document.id'), $listed['id']);
        $this->assertArrayNotHasKey('extracted_text', $listed);
        $this->assertArrayNotHasKey('storage_path', $listed);
    }

    public function test_unreadable_pdf_is_rejected_and_not_stored(): void
    {
        $instructor = User::factory()->create(['role' => 'instructor', 'status' => 'active']);
        $file = UploadedFile::fake()->createWithContent('scan.pdf', "%PDF-1.4\n% fara text");

        $this->actingAs($instructor, 'sanctum')
            ->post('/api/guides/documents', ['file' => $file])
            ->assertStatus(422)
            ->assertJsonPath('message', 'Nu am putut citi text din acest fișier. Încearcă un PDF cu text, DOCX sau TXT.');

        $this->assertSame(0, GuideDocument::query()->count());
        $this->assertSame([], Storage::disk('public')->allFiles('guides/documents'));
    }

    public function test_instructor_cannot_delete_another_instructors_document(): void
    {
        $owner = User::factory()->create(['role' => 'instructor', 'status' => 'active']);
        $other = User::factory()->create(['role' => 'instructor', 'status' => 'active']);
        $admin = User::factory()->create(['role' => 'admin', 'status' => 'active']);
        $document = $this->documentFor($owner);

        $this->actingAs($other, 'sanctum')
            ->deleteJson('/api/guides/documents/' . $document->id)
            ->assertForbidden();

        $this->actingAs($admin, 'sanctum')
            ->deleteJson('/api/guides/documents/' . $document->id)
            ->assertOk();

        $this->assertNull($document->fresh());
    }

    public function test_unrelated_question_does_not_call_the_model(): void
    {
        $instructor = User::factory()->create(['role' => 'instructor', 'status' => 'active']);
        $this->documentFor($instructor, self::PROCEDURE);
        $this->enableVolt();
        Http::preventStrayRequests();

        $this->actingAs($instructor, 'sanctum')
            ->postJson('/api/guides/ask', ['question' => 'Care este capitala Frantei?'])
            ->assertOk()
            ->assertJsonPath('grounded', false)
            ->assertJsonPath('answer', GuideDocumentAnswerer::NOT_FOUND)
            ->assertJsonPath('sources', []);

        Http::assertNothingSent();
    }

    public function test_matching_question_sends_only_the_excerpt_to_the_model(): void
    {
        $student = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $instructor = User::factory()->create(['role' => 'instructor', 'status' => 'active']);
        $this->documentFor($instructor, self::PROCEDURE, 'procedura.txt');
        $this->enableVolt();

        Http::fake([
            'https://ai.test/v1/chat/completions' => Http::response([
                'choices' => [[
                    'message' => ['content' => 'Angajatul anunță conducerea cu paisprezece zile înainte.'],
                ]],
            ]),
        ]);

        $this->actingAs($student, 'sanctum')
            ->postJson('/api/guides/ask', [
                'question' => 'Cu cate zile inainte se anunta concediul?',
                'history' => [
                    ['role' => 'user', 'content' => 'Ce spune procedura de concediu?'],
                    ['role' => 'assistant', 'content' => 'Procedura cere un anunt.'],
                ],
            ])
            ->assertOk()
            ->assertJsonPath('grounded', true)
            ->assertJsonPath('sources.0', 'procedura.txt');

        Http::assertSent(function ($request) {
            $body = $request->body();

            return str_contains($body, 'procedura.txt')
                && str_contains($body, 'paisprezece zile')
                && str_contains($body, 'Extrase din documente')
                && str_contains($body, 'din afara extraselor');
        });
    }

    public function test_follow_up_uses_the_previous_question_and_a_new_topic_does_not(): void
    {
        $instructor = User::factory()->create(['role' => 'instructor', 'status' => 'active']);
        $this->documentFor($instructor, self::PROCEDURE, 'procedura.txt');
        $search = app(GuideCorpusSearch::class);

        $followUp = $search->select('mai multe detalii', 'Cum se cere concediul?');
        $this->assertSame('match', $followUp['reason']);
        $this->assertSame(['procedura.txt'], $followUp['sources']);

        $otherTopic = $search->select('Care este capitala Frantei?', 'Cum se cere concediul?');
        $this->assertSame('none', $otherTopic['reason']);
        $this->assertSame([], $otherTopic['chunks']);
    }

    public function test_question_without_documents_does_not_call_the_model(): void
    {
        $student = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $this->enableVolt();
        Http::preventStrayRequests();

        $this->actingAs($student, 'sanctum')
            ->postJson('/api/guides/ask', ['question' => 'Cum se cere concediul?'])
            ->assertOk()
            ->assertJsonPath('answer', GuideDocumentAnswerer::NO_DOCUMENTS)
            ->assertJsonPath('grounded', false);

        Http::assertNothingSent();
    }

    public function test_ask_is_hidden_when_volt_is_off(): void
    {
        $student = User::factory()->create(['role' => 'student', 'status' => 'active']);
        config([
            'ai.enabled' => false,
            'ai.groq.api_key' => '',
        ]);

        $this->actingAs($student, 'sanctum')
            ->postJson('/api/guides/ask', ['question' => 'Cum se cere concediul?'])
            ->assertNotFound();
    }

    private function documentFor(User $user, string $text = self::PROCEDURE, string $name = 'procedura.txt'): GuideDocument
    {
        return GuideDocument::create([
            'user_id' => $user->id,
            'original_name' => $name,
            'storage_path' => 'guides/documents/' . $name,
            'extension' => 'txt',
            'size_bytes' => strlen($text),
            'extracted_text' => $text,
        ]);
    }

    private function enableVolt(): void
    {
        config([
            'ai.enabled' => true,
            'ai.provider' => 'groq',
            'ai.groq.api_key' => 'test-key',
            'ai.groq.api_url' => 'https://ai.test/v1',
            'ai.groq.model' => 'llama-test',
        ]);
    }
}
