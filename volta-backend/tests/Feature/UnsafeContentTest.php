<?php

namespace Tests\Feature;

use App\Models\ContentBlock;
use App\Models\Course;
use App\Models\Lesson;
use App\Models\MediaAsset;
use App\Models\User;
use App\Support\HtmlSanitizer;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Conținutul scris de un instructor nu are voie să ruleze cod la cursanți sau la admin. */
class UnsafeContentTest extends TestCase
{
    use RefreshDatabase;

    public static function dangerousHtml(): array
    {
        return [
            ['<img src="x" onerror="alert(1)">'],
            ['<img src=x/onerror=alert(1)>'],
            ['<svg/onload=alert(1)></svg>'],
            ['<p>a</p><script>alert(1)</script>'],
            ['<scr<script>ipt>alert(1)</script>'],
            ['<a href=javascript:alert(1)>x</a>'],
            ['<a href="java&#115;cript:alert(1)">x</a>'],
            ["<a href=\"java\nscript:alert(1)\">x</a>"],
            ['<a href="&#1;javascript&colon;alert(1)">x</a>'],
            ['<iframe srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"></iframe>'],
            ['<iframe src="data:text/html,<script>alert(1)</script>"></iframe>'],
        ];
    }

    #[DataProvider('dangerousHtml')]
    public function test_code_is_removed(string $html): void
    {
        foreach ([HtmlSanitizer::cleanLesson($html), HtmlSanitizer::clean($html)] as $clean) {
            $this->assertDoesNotMatchRegularExpression('#<[^>]*(\son\w+=|srcdoc|script|data:text|<svg)#i', html_entity_decode($clean));
        }
    }

    public function test_normal_lesson_content_is_left_untouched(): void
    {
        $html = '<h2 style="text-align:center">Baterii – ț ș ă</h2><p>Data: 12 mai &amp; preț=5&nbsp;lei</p>'
            . '<figure data-rte-image-wrap="1"><img src="/storage/content/images/a.webp" style="width: 50%"></figure>'
            . '<img src="data:image/png;base64,iVBORw0KGgo="><a href="https://example.test/?a=1&amp;b=2" target="_blank">link</a>'
            . '<figure data-lesson-video="true" data-src="https://youtu.be/abcdefgh"><iframe src="https://www.youtube-nocookie.com/embed/abcdefgh?rel=0" allowfullscreen="true"></iframe></figure>';

        $this->assertSame($html, HtmlSanitizer::cleanLesson($html));
    }

    public function test_lessons_and_text_blocks_are_cleaned_when_saved(): void
    {
        $lesson = Lesson::create(['course_id' => $this->course()[1]->id, 'title' => 'L', 'type' => 'text', 'status' => 'draft', 'order' => 1, 'content' => '<p>Bună țară</p><img src="x" onerror="alert(1)">']);
        $block = ContentBlock::create([
            'lesson_id' => $lesson->id, 'type' => 'text', 'order' => 1,
            'source' => '<p onclick="x()">a</p>', 'payload' => ['html' => '<p>b</p><script>x()</script>'],
        ]);

        $this->assertSame('<p>Bună țară</p><img src="x">', $lesson->fresh()->content);
        $this->assertSame('<p>a</p>', $block->fresh()->source);
        $this->assertSame('<p>b</p>', $block->fresh()->payload['html']);
    }

    public function test_builder_refuses_html_and_svg_even_when_renamed(): void
    {
        Storage::fake('public');
        [$teacher, $course] = $this->course();
        $html = '<!DOCTYPE html><html><body><script>alert(1)</script></body></html>';
        $svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
        foreach (['a.html' => $html, 'a.pdf' => $html, 'a.svg' => $svg, 'a.png' => $svg] as $name => $content) {
            $this->upload($teacher, $course, $this->file($name, $content))->assertUnprocessable();
        }
        $this->assertSame([], Storage::disk('public')->allFiles());

        $this->upload($teacher, $course, $this->file('a.pdf', "%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF"))->assertCreated();
        $this->upload($teacher, $course, $this->file('note.txt', 'Text simplu'))->assertCreated();
        $this->upload($teacher, $course, UploadedFile::fake()->image('poza.png'))->assertCreated();
    }

    public function test_html_uploaded_earlier_is_downloaded_not_opened(): void
    {
        Storage::fake('public');
        [$teacher, $course] = $this->course();
        foreach (['text/html' => 'attachment', 'image/svg+xml' => 'attachment', 'application/pdf' => 'inline'] as $mime => $disposition) {
            Storage::disk('public')->put('content-blocks/other/x', 'x');
            $asset = MediaAsset::create([
                'course_id' => $course->id, 'uploaded_by_user_id' => $teacher->id, 'disk' => 'public',
                'type' => 'other', 'path' => 'content-blocks/other/x', 'filename' => 'x', 'mime_type' => $mime, 'size' => 1,
            ]);
            $response = $this->actingAs($teacher, 'sanctum')->get("/api/admin/courses/{$course->id}/builder/media/{$asset->id}/file")->assertOk();
            $this->assertStringStartsWith($disposition, $response->headers->get('Content-Disposition'));
        }
    }

    private function course(): array
    {
        $teacher = User::factory()->create(['role' => 'instructor', 'status' => 'active']);

        return [$teacher, Course::factory()->create(['teacher_id' => $teacher->id])];
    }

    /** Fișier real: cele din UploadedFile::fake() raportează tipul după nume, nu după conținut. */
    private function file(string $name, string $content): UploadedFile
    {
        $path = tempnam(sys_get_temp_dir(), 'upload');
        file_put_contents($path, $content);

        return new UploadedFile($path, $name, null, null, true);
    }

    private function upload(User $teacher, Course $course, UploadedFile $file)
    {
        return $this->actingAs($teacher, 'sanctum')
            ->post("/api/admin/courses/{$course->id}/builder/upload", ['file' => $file], ['Accept' => 'application/json']);
    }
}
