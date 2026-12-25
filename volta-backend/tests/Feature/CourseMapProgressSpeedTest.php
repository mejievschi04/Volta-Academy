<?php

namespace Tests\Feature;

use App\Models\Course;
use App\Models\CourseMap;
use App\Models\Lesson;
use App\Models\CourseTest;
use App\Models\Module;
use App\Models\Test;
use App\Models\User;
use App\Services\CourseProgressService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Lista de mape pentru cursant: cursurile neîncepute nu mai trec prin calculul complet de progres.
 */
class CourseMapProgressSpeedTest extends TestCase
{
    use RefreshDatabase;

    private User $student;

    private CourseMap $map;

    protected function setUp(): void
    {
        parent::setUp();
        $this->student = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $this->map = CourseMap::create(['name' => 'Produse', 'order' => 1]);
    }

    private function assignedCourse(int $order): Course
    {
        $course = Course::factory()->published()->create(['sequential_unlock' => false]);
        Lesson::withoutEvents(fn () => Lesson::create([
            'course_id' => $course->id, 'module_id' => null, 'title' => "Lecția {$order}",
            'content' => '<p>x</p>', 'type' => 'text', 'status' => 'published', 'order' => 1,
        ]));
        DB::table('course_map_course')->insert(['course_map_id' => $this->map->id, 'course_id' => $course->id, 'order' => $order]);
        DB::table('course_user')->insert([
            'user_id' => $this->student->id, 'course_id' => $course->id, 'enrolled' => true,
            'enrolled_at' => now(), 'created_at' => now(), 'updated_at' => now(),
        ]);

        return $course;
    }

    private function queriesFor(string $url): int
    {
        DB::flushQueryLog();
        DB::enableQueryLog();
        $this->actingAs($this->student, 'sanctum')->getJson($url)->assertOk();
        $count = count(DB::getQueryLog());
        DB::disableQueryLog();

        return $count;
    }

    public function test_map_progress_counts_started_courses_and_untouched_ones_as_zero(): void
    {
        $started = $this->assignedCourse(1);
        $this->assignedCourse(2);
        DB::table('lesson_progress')->insert([
            'user_id' => $this->student->id, 'lesson_id' => $started->lessons()->value('id'),
            'completed' => true, 'progress_percentage' => 100, 'created_at' => now(), 'updated_at' => now(),
        ]);

        $this->actingAs($this->student, 'sanctum')->getJson("/api/course-maps/{$this->map->id}")
            ->assertOk()
            ->assertJsonPath('progress_percentage', 50);

        $row = collect($this->actingAs($this->student, 'sanctum')->getJson('/api/course-maps')->assertOk()->json('data'))
            ->firstWhere('id', $this->map->id);
        $this->assertSame(50, $row['progress_percentage']);
    }

    private function completeLesson(int $lessonId): void
    {
        DB::table('lesson_progress')->insert([
            'user_id' => $this->student->id, 'lesson_id' => $lessonId,
            'completed' => true, 'progress_percentage' => 100, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function attachTest(Course $course, string $status = 'published'): Test
    {
        $test = Test::factory()->create(['status' => $status]);
        CourseTest::create(['course_id' => $course->id, 'test_id' => $test->id, 'scope' => 'course', 'scope_id' => $course->id, 'required' => true, 'order' => 1]);

        return $test;
    }

    private function startCourse(int $order): void
    {
        $course = $this->assignedCourse($order);
        $this->attachTest($course);
        $this->completeLesson((int) $course->lessons()->value('id'));
    }

    public function test_started_courses_do_not_add_queries(): void
    {
        $this->startCourse(1);
        // prima cerere salvează procentul în course_user; se măsoară cererile obișnuite, de după
        $this->queriesFor('/api/course-maps');
        $few = $this->queriesFor('/api/course-maps');

        for ($i = 2; $i <= 15; $i++) {
            $this->startCourse($i);
        }
        $this->queriesFor('/api/course-maps');

        $many = $this->queriesFor('/api/course-maps');
        $this->assertLessThanOrEqual($few + 2, $many, "15 cursuri începute: {$many} interogări față de {$few}");
        $many = $this->queriesFor("/api/course-maps/{$this->map->id}");
        $this->assertLessThanOrEqual($few + 10, $many);
    }

    public function test_batch_progress_matches_the_progress_calculated_per_course(): void
    {
        // module publicate și ciornă, lecții ciornă, test trecut / netrecut / nepublicat, curs finalizat manual
        $withModules = $this->assignedCourse(1);
        foreach (['published', 'draft'] as $status) {
            $module = Module::withoutEvents(fn () => Module::create(['course_id' => $withModules->id, 'title' => $status, 'order' => 1, 'status' => $status]));
            foreach (['published', 'draft'] as $lessonStatus) {
                Lesson::withoutEvents(fn () => Lesson::create([
                    'course_id' => $withModules->id, 'module_id' => $module->id, 'title' => $lessonStatus,
                    'content' => '<p>x</p>', 'type' => 'text', 'status' => $lessonStatus, 'order' => 1,
                ]));
            }
        }
        $passed = $this->assignedCourse(2);
        $test = $this->attachTest($passed);
        DB::table('test_results')->insert([
            'user_id' => $this->student->id, 'test_id' => $test->id, 'course_id' => $passed->id, 'attempt_number' => 1,
            'score' => 10, 'max_score' => 10, 'percentage' => 100, 'passed' => true, 'status' => 'completed',
            'created_at' => now(), 'updated_at' => now(),
        ]);
        $failed = $this->assignedCourse(3);
        $this->attachTest($failed);
        $draftTest = $this->assignedCourse(4);
        $this->attachTest($draftTest, 'draft');
        $manual = $this->assignedCourse(5);
        DB::table('course_user')->where('course_id', $manual->id)->update(['manually_completed' => true, 'completed_at' => now()]);
        $floor = $this->assignedCourse(6);
        DB::table('course_user')->where('course_id', $floor->id)->update(['progress_floor' => 40]);
        foreach ([$withModules, $passed, $failed, $draftTest] as $course) {
            $this->completeLesson((int) $course->lessons()->whereNull('module_id')->value('id'));
        }

        $courses = collect($this->actingAs($this->student, 'sanctum')->getJson("/api/course-maps/{$this->map->id}")->assertOk()->json('courses'))
            ->keyBy('id');

        $expected = [[$withModules, 50], [$passed, 100], [$failed, 90], [$draftTest, 100], [$manual, 100], [$floor, 40]];
        foreach ($expected as [$course, $percent]) {
            $this->assertSame($percent, $courses[$course->id]['progress_percentage']);
            $this->assertSame($percent, (int) round(app(CourseProgressService::class)->calculateCourseProgress($this->student, $course->fresh())));
            $this->assertSame($percent === 100, $courses[$course->id]['completed_at'] !== null);
        }
    }

    public function test_untouched_courses_do_not_add_queries(): void
    {
        $this->assignedCourse(1);
        $few = $this->queriesFor('/api/course-maps');

        for ($i = 2; $i <= 15; $i++) {
            $this->assignedCourse($i);
        }
        $many = $this->queriesFor('/api/course-maps');

        $this->assertLessThanOrEqual($few + 2, $many, "15 cursuri neîncepute: {$many} interogări față de {$few}");
    }
}
