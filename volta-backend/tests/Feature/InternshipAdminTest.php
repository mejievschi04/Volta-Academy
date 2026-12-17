<?php

namespace Tests\Feature;

use App\Models\Course;
use App\Models\Internship;
use App\Models\InternshipGroup;
use App\Models\Team;
use App\Models\Test;
use App\Models\TestResult;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Evidența stagiarilor: stagiul se pune peste contul de cursant, iar progresul și nota se calculează singure.
 */
class InternshipAdminTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    private User $student;

    private Team $store;

    private InternshipGroup $group;

    protected function setUp(): void
    {
        parent::setUp();
        $this->admin = User::factory()->create(['role' => 'admin', 'status' => 'active']);
        $this->student = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Ion Stagiar', 'last_login_at' => null]);
        $this->store = Team::create(['name' => 'Volta 1', 'owner_id' => $this->admin->id]);
        $this->group = InternshipGroup::create(['name' => 'Grupa ianuarie']);
    }

    private function start(array $extra = []): array
    {
        return $this->actingAs($this->admin, 'sanctum')
            ->postJson('/api/admin/internships', [
                'user_id' => $this->student->id,
                'team_id' => $this->store->id,
                'position' => 'vanzator',
                'sector' => 'tehnic',
                'group_id' => $this->group->id,
                ...$extra,
            ])
            ->assertCreated()
            ->json();
    }

    public function test_starting_an_internship_assigns_the_published_program_courses(): void
    {
        $published = Course::factory()->published()->create();
        $draft = Course::factory()->create(['status' => 'draft']);
        $this->group->courses()->attach([$published->id => ['order' => 0], $draft->id => ['order' => 1]]);

        $body = $this->start();

        $this->assertSame(1, $body['assigned_courses']);
        $this->assertSame('active', $body['internship']['status']);
        $this->assertSame(['completed' => 0, 'total' => 1], $body['internship']['progress']);
        $this->assertTrue($body['internship']['user']['never_logged_in']);
        $this->assertTrue(DB::table('course_user')->where('user_id', $this->student->id)->where('course_id', $published->id)->where('enrolled', true)->exists());
        $this->assertFalse(DB::table('course_user')->where('user_id', $this->student->id)->where('course_id', $draft->id)->exists());
    }

    public function test_progress_and_final_score_come_from_learning_data(): void
    {
        $done = Course::factory()->published()->create();
        $open = Course::factory()->published()->create();
        $this->group->courses()->attach([$done->id => ['order' => 0], $open->id => ['order' => 1]]);
        $test = Test::factory()->published()->create();
        $this->group->update(['final_test_id' => $test->id]);
        $id = $this->start()['internship']['id'];

        DB::table('course_user')->where('user_id', $this->student->id)->where('course_id', $done->id)->update(['completed_at' => now()]);
        foreach ([[60, false], [92, true]] as $i => [$percentage, $passed]) {
            TestResult::create([
                'test_id' => $test->id, 'user_id' => $this->student->id, 'score' => $percentage, 'max_score' => 100,
                'percentage' => $percentage, 'passed' => $passed, 'attempt_number' => $i + 1,
                'completed_at' => now(), 'status' => 'completed',
            ]);
        }

        $row = $this->actingAs($this->admin, 'sanctum')->getJson("/api/admin/internships/{$id}")->assertOk()->json('internship');
        $this->assertSame(['completed' => 1, 'total' => 2], $row['progress']);
        $this->assertEquals(92, $row['final_score']['percentage']);
        $this->assertTrue($row['final_score']['passed']);
    }

    public function test_status_changes_are_kept_and_close_the_internship(): void
    {
        $id = $this->start()['internship']['id'];

        $this->actingAs($this->admin, 'sanctum')
            ->putJson("/api/admin/internships/{$id}", ['status' => 'withdrawn', 'status_note' => 'A plecat', 'suspend_account' => true])
            ->assertOk()
            ->assertJsonPath('internship.status', 'withdrawn')
            ->assertJsonPath('internship.ended_at', now()->toDateString());

        $this->assertSame('suspended', $this->student->fresh()->status);
        $history = $this->actingAs($this->admin, 'sanctum')->getJson("/api/admin/internships/{$id}")->json('history');
        $this->assertSame(['withdrawn', 'active'], array_column($history, 'to_status'));
        $this->assertSame('A plecat', $history[0]['note']);

        // a revenit: stagiu nou pe același cont, cel vechi rămâne în istoric
        $this->student->update(['status' => 'active']);
        $second = $this->start()['internship']['id'];
        $other = $this->actingAs($this->admin, 'sanctum')->getJson("/api/admin/internships/{$second}")->json('other_internships');
        $this->assertSame([$id], array_column($other, 'id'));
    }

    public function test_only_one_open_internship_and_only_for_students(): void
    {
        $this->start();
        $this->actingAs($this->admin, 'sanctum')
            ->postJson('/api/admin/internships', ['user_id' => $this->student->id, 'position' => 'casier', 'group_id' => $this->group->id])
            ->assertStatus(422)
            ->assertJsonPath('message', 'Cursantul are deja un stagiu în curs.');

        $this->actingAs($this->admin, 'sanctum')
            ->postJson('/api/admin/internships', ['user_id' => $this->admin->id, 'position' => 'casier', 'group_id' => $this->group->id])
            ->assertStatus(422)
            ->assertJsonPath('message', 'Doar un cursant poate fi stagiar.');

        $this->actingAs($this->admin, 'sanctum')
            ->getJson('/api/admin/internships/candidates?search=Ion')
            ->assertOk()
            ->assertJsonCount(0);
    }

    public function test_list_filters_counts_and_overdue(): void
    {
        $this->start(['due_at' => now()->subDay()->toDateString(), 'started_at' => now()->subMonth()->toDateString()]);
        $other = User::factory()->create(['role' => 'student', 'status' => 'active']);
        Internship::create(['user_id' => $other->id, 'position' => 'casier', 'status' => 'finished', 'due_at' => now()->subYear()]);

        $all = $this->actingAs($this->admin, 'sanctum')->getJson('/api/admin/internships')->assertOk()->json();
        $this->assertSame(['active' => 1, 'finished' => 1], $all['counts']);

        $open = $this->actingAs($this->admin, 'sanctum')->getJson('/api/admin/internships?status=open')->json('data');
        $this->assertCount(1, $open);
        $this->assertTrue($open[0]['overdue']);

        $this->actingAs($this->admin, 'sanctum')
            ->getJson('/api/admin/internships?status=finished')
            ->assertJsonPath('data.0.overdue', false);
        $this->actingAs($this->admin, 'sanctum')
            ->getJson("/api/admin/internships?team_id={$this->store->id}")
            ->assertJsonCount(1, 'data');
    }

    public function test_users_list_separates_interns_from_employees(): void
    {
        $employee = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $this->start();

        $interns = $this->actingAs($this->admin, 'sanctum')->getJson('/api/admin/users?kind=interns')->assertOk()->json('data');
        $this->assertSame([$this->student->id], array_column($interns, 'id'));
        $this->assertTrue((bool) $interns[0]['is_intern']);

        $employees = $this->actingAs($this->admin, 'sanctum')->getJson('/api/admin/users?kind=employees')->json('data');
        $this->assertSame([$employee->id], array_column($employees, 'id'));
    }

    public function test_phone_is_validated_and_searchable(): void
    {
        $this->actingAs($this->admin, 'sanctum')
            ->postJson('/api/admin/internships', ['user_id' => $this->student->id, 'position' => 'casier', 'phone' => 'sună-l'])
            ->assertStatus(422)
            ->assertJsonValidationErrors('phone');

        $this->start(['phone' => '069 123 456']);

        $this->actingAs($this->admin, 'sanctum')
            ->getJson('/api/admin/internships?search=69123')
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.phone', '069 123 456');
        $this->actingAs($this->admin, 'sanctum')
            ->getJson('/api/admin/internships?search=777888')
            ->assertJsonCount(0, 'data');
    }

    public function test_export_has_the_matrix_columns_and_respects_filters(): void
    {
        $test = Test::factory()->published()->create();
        $this->group->update(['final_test_id' => $test->id]);
        $this->start(['phone' => '069 123 456']);
        $other = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Ana Finisat']);
        Internship::create(['user_id' => $other->id, 'position' => 'casier', 'status' => 'finished']);

        $response = $this->actingAs($this->admin, 'sanctum')->get('/api/admin/internships/export?status=open');
        $response->assertOk();
        $this->assertStringContainsString('spreadsheetml', $response->headers->get('Content-Type'));

        $zip = new \ZipArchive();
        $this->assertTrue($zip->open($response->getFile()->getPathname()));
        $sheet = $zip->getFromName('xl/worksheets/sheet1.xml');
        $zip->close();

        foreach (['Nume / Prenume', 'Telefon', 'Grupă', 'Magazin', 'Cursuri finisate', 'DDL', 'Test Final Stagiu'] as $header) {
            $this->assertStringContainsString($header, $sheet);
        }
        $this->assertStringContainsString('Ion Stagiar', $sheet);
        $this->assertStringContainsString('069 123 456', $sheet);
        $this->assertStringContainsString('neaccesat', $sheet);
        $this->assertStringContainsString('Grupa ianuarie', $sheet);
        $this->assertStringContainsString('<autoFilter ref="A1:O', $sheet);
        $this->assertStringNotContainsString('>Statut<', $sheet);
        $this->assertStringNotContainsString('Ana Finisat', $sheet);
    }

    public function test_users_list_still_works_before_the_internships_migration(): void
    {
        \Illuminate\Support\Facades\Schema::drop('internship_status_changes');
        \Illuminate\Support\Facades\Schema::drop('internships');
        \App\Support\SchemaCache::flush();

        try {
            $this->actingAs($this->admin, 'sanctum')->getJson('/api/admin/users')->assertOk();
            $this->actingAs($this->admin, 'sanctum')->getJson('/api/admin/users?kind=interns')->assertOk();
        } finally {
            // tabela revine la rollback; testele următoare nu trebuie să moștenească „nu există”
            \App\Support\SchemaCache::flush();
        }
    }

    public function test_instructors_cannot_and_analysts_only_read(): void
    {
        $instructor = User::factory()->create(['role' => 'instructor', 'status' => 'active']);
        $analyst = User::factory()->create(['role' => 'analyst', 'status' => 'active']);

        $this->actingAs($instructor, 'sanctum')->getJson('/api/admin/internships')->assertForbidden();
        $this->actingAs($analyst, 'sanctum')->getJson('/api/admin/internships')->assertOk();
        $this->actingAs($analyst, 'sanctum')
            ->postJson('/api/admin/internships', ['user_id' => $this->student->id, 'position' => 'casier'])
            ->assertForbidden();
    }
}
