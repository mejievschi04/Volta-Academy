<?php

namespace Tests\Feature;

use App\Models\Course;
use App\Models\Exam;
use App\Models\ExamResult;
use App\Models\Internship;
use App\Models\InternshipGroup;
use App\Models\Team;
use App\Models\Test;
use App\Models\TestResult;
use App\Models\User;
use App\Services\CourseProgressService;
use App\Services\TrainingReportService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Grupele de stagiu: cursurile grupei ajung la toți stagiarii ei, iar cine le termină
 * și trece testul final își încheie singur stagiul.
 */
class InternshipGroupTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->admin = User::factory()->create(['role' => 'admin', 'status' => 'active']);
    }

    private function group(array $payload): InternshipGroup
    {
        $id = $this->actingAs($this->admin, 'sanctum')
            ->postJson('/api/admin/internships/groups', $payload)
            ->assertCreated()
            ->json('group.id');

        return InternshipGroup::findOrFail($id);
    }

    private function intern(InternshipGroup $group, string $status = 'active'): Internship
    {
        $user = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $id = $this->actingAs($this->admin, 'sanctum')
            ->postJson('/api/admin/internships', [
                'user_id' => $user->id,
                'position' => 'vanzator',
                'group_id' => $group->id,
                'status' => $status,
            ])
            ->assertCreated()
            ->json('internship.id');

        return Internship::findOrFail($id);
    }

    private function hasCourse(Internship $internship, Course $course): bool
    {
        return DB::table('course_user')->where('user_id', $internship->user_id)->where('course_id', $course->id)->where('enrolled', true)->exists();
    }

    private function complete(Internship $internship, Course $course): void
    {
        app(CourseProgressService::class)->markCourseCompletedByAdmin($internship->user, $course);
    }

    public function test_a_new_internship_needs_a_group_and_takes_its_deadline(): void
    {
        $user = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $this->actingAs($this->admin, 'sanctum')
            ->postJson('/api/admin/internships', ['user_id' => $user->id, 'position' => 'casier'])
            ->assertStatus(422)
            ->assertJsonValidationErrors('group_id');

        $group = $this->group(['name' => 'Grupa C', 'due_at' => '2027-01-31']);
        $this->assertSame('2027-01-31', $this->intern($group)->due_at->format('Y-m-d'));
    }

    public function test_group_courses_reach_every_member_and_removed_ones_leave_only_if_unstarted(): void
    {
        [$first, $second, $added] = Course::factory()->published()->count(3)->create();
        $group = $this->group(['name' => 'Grupa A', 'course_ids' => [$first->id, $second->id]]);

        $a = $this->intern($group);
        $b = $this->intern($group);
        foreach ([$a, $b] as $internship) {
            $this->assertTrue($this->hasCourse($internship, $first));
            $this->assertTrue($this->hasCourse($internship, $second));
        }
        $this->assertSame('internship', DB::table('course_user')->where('user_id', $a->user_id)->where('course_id', $second->id)->value('assignment_source'));

        DB::table('course_user')->where('user_id', $a->user_id)->where('course_id', $second->id)->update(['started_at' => now(), 'progress_percentage' => 40]);
        $this->actingAs($this->admin, 'sanctum')
            ->putJson("/api/admin/internships/groups/{$group->id}", ['name' => 'Grupa A', 'course_ids' => [$first->id, $added->id]])
            ->assertOk()
            ->assertJsonPath('group.open_count', 2)
            ->assertJsonPath('group.program_courses', 2);

        $this->assertTrue($this->hasCourse($a, $added));
        $this->assertTrue($this->hasCourse($b, $added));
        $this->assertTrue($this->hasCourse($a, $second), 'cursul început rămâne');
        $this->assertFalse($this->hasCourse($b, $second), 'cursul neînceput pleacă');

        $listed = $this->actingAs($this->admin, 'sanctum')->getJson("/api/admin/internships?group_id={$group->id}")->assertOk()->json('data');
        $this->assertCount(2, $listed);
        $this->assertSame('Grupa A', $listed[0]['group']['name']);
        $this->assertSame(2, $listed[0]['progress']['total']);
    }

    public function test_changing_group_swaps_unstarted_courses_and_keeps_other_assignments(): void
    {
        [$shared, $onlyA, $onlyB, $direct] = Course::factory()->published()->count(4)->create();
        $a = $this->group(['name' => 'A', 'course_ids' => [$shared->id, $onlyA->id, $direct->id]]);
        $b = $this->group(['name' => 'B', 'course_ids' => [$shared->id, $onlyB->id]]);

        $intern = $this->intern($a);
        DB::table('course_user')->where('user_id', $intern->user_id)->where('course_id', $direct->id)->update(['assignment_source' => 'direct']);

        $this->actingAs($this->admin, 'sanctum')
            ->putJson("/api/admin/internships/{$intern->id}", ['group_id' => $b->id])
            ->assertOk()
            ->assertJsonPath('internship.group.name', 'B');

        $this->assertTrue($this->hasCourse($intern, $shared));
        $this->assertTrue($this->hasCourse($intern, $onlyB));
        $this->assertTrue($this->hasCourse($intern, $direct), 'atribuirea directă rămâne');
        $this->assertFalse($this->hasCourse($intern, $onlyA));
    }

    public function test_internship_finishes_by_itself_after_the_last_course_and_the_final_test(): void
    {
        [$first, $second] = Course::factory()->published()->count(2)->create();
        $test = Test::factory()->published()->create();
        DB::table('course_test')->insert(['course_id' => $second->id, 'test_id' => $test->id, 'created_at' => now(), 'updated_at' => now()]);
        // test final: doar la grupele mutate din programele vechi (cele noi primesc examen)
        $group = $this->group(['name' => 'Grupa D', 'course_ids' => [$first->id, $second->id]]);
        $group->update(['final_test_id' => $test->id]);
        $intern = $this->intern($group);

        $this->complete($intern, $first);
        $this->complete($intern, $second);
        $this->assertSame('active', $intern->fresh()->status, 'testul final lipsește încă');

        TestResult::create([
            'test_id' => $test->id, 'user_id' => $intern->user_id, 'score' => 55, 'max_score' => 100,
            'percentage' => 55, 'passed' => false, 'attempt_number' => 1, 'completed_at' => now(), 'status' => 'completed',
        ]);
        $this->assertSame('active', $intern->fresh()->status, 'testul picat nu încheie stagiul');

        TestResult::create([
            'test_id' => $test->id, 'user_id' => $intern->user_id, 'score' => 90, 'max_score' => 100,
            'percentage' => 90, 'passed' => true, 'attempt_number' => 2, 'completed_at' => now(), 'status' => 'completed',
        ]);
        $fresh = $intern->fresh();
        $this->assertSame('finished', $fresh->status);
        $this->assertSame(now()->toDateString(), $fresh->ended_at->format('Y-m-d'));
        $this->assertStringStartsWith('Încheiat automat', $fresh->statusChanges()->first()->note);
        $this->assertTrue($this->hasCourse($intern, $first), 'cursurile rămân la final');

        // a ieșit din lista stagiarilor în curs și din numărătoarea grupei
        $this->actingAs($this->admin, 'sanctum')->getJson('/api/admin/internships?status=open')->assertJsonCount(0, 'data');
        $this->actingAs($this->admin, 'sanctum')->getJson('/api/admin/internships/groups')->assertJsonPath('data.0.open_count', 0);
    }

    public function test_final_exam_opens_to_the_group_and_passing_it_moves_the_intern_to_the_final_team(): void
    {
        $course = Course::factory()->published()->create();
        $teamCourse = Course::factory()->published()->create();
        $store = Team::create(['name' => 'Volta 3', 'owner_id' => $this->admin->id]);
        $store->courses()->attach($teamCourse->id);
        // examen doar pentru o echipă anume: stagiarii grupei îl văd oricum
        $exam = Exam::create([
            'title' => 'Examen final stagiu', 'status' => 'published', 'course_id' => null,
            'passing_score' => 70, 'max_attempts' => 2,
            'settings' => ['access_mode' => 'teams', 'team_ids' => [$store->id]],
        ]);

        $this->actingAs($this->admin, 'sanctum')
            ->postJson('/api/admin/internships/groups', ['name' => 'X', 'final_test_id' => Test::factory()->published()->create()->id, 'final_exam_id' => $exam->id])
            ->assertStatus(422)
            ->assertJsonValidationErrors('final_exam_id');

        $group = $this->group(['name' => 'Grupa G', 'course_ids' => [$course->id], 'final_exam_id' => $exam->id, 'final_team_id' => $store->id]);
        $intern = $this->intern($group);
        $outsider = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $this->assertTrue($exam->isVisibleToLearner($intern->user));
        $this->assertFalse($exam->isVisibleToLearner($outsider));
        $listed = $this->actingAs($intern->user, 'sanctum')->getJson('/api/exams')->assertOk()->json('data');
        $this->assertSame([$exam->id], array_column($listed, 'id'));

        $this->complete($intern, $course);
        $this->assertSame('active', $intern->fresh()->status, 'examenul lipsește încă');

        // în verificare: încă nu
        $result = ExamResult::create([
            'exam_id' => $exam->id, 'user_id' => $intern->user_id, 'attempt_number' => 1, 'score' => 8, 'total_points' => 10,
            'percentage' => 80, 'passed' => true, 'needs_manual_review' => true, 'completed_at' => now(),
        ]);
        $this->assertSame('active', $intern->fresh()->status);
        $row = $this->actingAs($this->admin, 'sanctum')->getJson("/api/admin/internships/{$intern->id}")->json('internship');
        $this->assertTrue($row['final_score']['pending_review']);
        $this->assertSame('exam', $row['final_test']['type']);

        // corectat: stagiul se încheie, iar el trece în echipa de final cu cursurile ei
        $result->update(['needs_manual_review' => false, 'reviewed_at' => now()]);
        $this->assertSame('finished', $intern->fresh()->status);
        $this->assertTrue($intern->user->teams()->where('teams.id', $store->id)->exists());
        $this->assertTrue($this->hasCourse($intern, $teamCourse));
        $this->assertSame($store->id, $intern->fresh()->team_id, 'magazinul din evidență arată echipa nouă');
        $this->assertFalse($exam->fresh()->isVisibleToLearner($outsider));
    }

    public function test_the_final_evaluation_is_an_exam_and_an_old_test_stays_until_replaced(): void
    {
        $course = Course::factory()->published()->create();
        $test = Test::factory()->published()->create();
        DB::table('course_test')->insert(['course_id' => $course->id, 'test_id' => $test->id, 'created_at' => now(), 'updated_at' => now()]);

        // un test nu se mai poate alege ca evaluare finală, nici la grupă nouă
        $this->actingAs($this->admin, 'sanctum')
            ->postJson('/api/admin/internships/groups', ['name' => 'T', 'course_ids' => [$course->id], 'final_test_id' => $test->id])
            ->assertStatus(422)
            ->assertJsonValidationErrors('final_test_id');

        // grupa mutată din programul vechi își păstrează testul la salvare, dar nu primește altul
        $group = $this->group(['name' => 'Veche', 'course_ids' => [$course->id]]);
        $group->update(['final_test_id' => $test->id]);
        $this->actingAs($this->admin, 'sanctum')
            ->putJson("/api/admin/internships/groups/{$group->id}", ['name' => 'Veche 2', 'course_ids' => [$course->id], 'final_test_id' => $test->id])
            ->assertOk();
        $this->actingAs($this->admin, 'sanctum')
            ->putJson("/api/admin/internships/groups/{$group->id}", ['name' => 'Veche 2', 'course_ids' => [$course->id], 'final_test_id' => Test::factory()->published()->create()->id])
            ->assertStatus(422)
            ->assertJsonValidationErrors('final_test_id');

        $this->actingAs($this->admin, 'sanctum')->getJson('/api/admin/internships/options')
            ->assertOk()->assertJsonMissingPath('tests');
    }

    public function test_the_group_list_flags_a_final_test_left_outside_the_courses(): void
    {
        // ca la grupele mutate din programele vechi: testul final nu e în cursurile grupei
        $course = Course::factory()->published()->create();
        $test = Test::factory()->published()->create();
        $group = InternshipGroup::create(['name' => 'Mutată', 'final_test_id' => $test->id]);
        $group->courses()->attach($course->id, ['order' => 0]);

        $flag = fn () => $this->actingAs($this->admin, 'sanctum')->getJson('/api/admin/internships/groups')
            ->assertOk()->json('data.0.final_test_unreachable');
        $this->assertTrue($flag());

        DB::table('course_test')->insert(['course_id' => $course->id, 'test_id' => $test->id, 'created_at' => now(), 'updated_at' => now()]);
        $this->assertFalse($flag());
    }

    public function test_opening_the_list_finishes_interns_who_already_met_the_conditions(): void
    {
        $course = Course::factory()->published()->create();
        $intern = $this->intern($this->group(['name' => 'Veche', 'course_ids' => [$course->id]]));
        DB::table('course_user')->where('user_id', $intern->user_id)->update(['completed_at' => now()]);

        $this->actingAs($this->admin, 'sanctum')->getJson('/api/admin/internships?status=open')->assertOk()->assertJsonCount(0, 'data');
        $this->assertSame('finished', $intern->fresh()->status);
    }

    public function test_starting_an_internship_reactivates_a_suspended_account(): void
    {
        $group = $this->group(['name' => 'Revenire']);
        $user = User::factory()->create(['role' => 'student', 'status' => 'suspended', 'suspended_reason' => 'Stagiu: Retras']);

        $this->actingAs($this->admin, 'sanctum')->getJson('/api/admin/internships/candidates?search='.urlencode($user->email))
            ->assertOk()->assertJsonPath('0.suspended', true);
        $this->actingAs($this->admin, 'sanctum')
            ->postJson('/api/admin/internships', ['user_id' => $user->id, 'position' => 'vanzator', 'group_id' => $group->id])
            ->assertCreated();

        $user->refresh();
        $this->assertSame('active', $user->status);
        $this->assertNull($user->suspended_reason);
    }

    public function test_a_team_chosen_for_the_intern_wins_over_the_group_team(): void
    {
        $course = Course::factory()->published()->create();
        $groupTeam = Team::create(['name' => 'Volta 3', 'owner_id' => $this->admin->id]);
        $ownTeam = Team::create(['name' => 'Call Center', 'owner_id' => $this->admin->id]);
        $group = $this->group(['name' => 'Grupa I', 'course_ids' => [$course->id], 'final_team_id' => $groupTeam->id]);

        $own = $this->intern($group);
        $this->actingAs($this->admin, 'sanctum')
            ->putJson("/api/admin/internships/{$own->id}", ['final_team_id' => $ownTeam->id])
            ->assertOk()
            ->assertJsonPath('internship.final_team.name', 'Call Center');
        $default = $this->intern($group);

        $this->complete($own, $course);
        $this->complete($default, $course);

        $this->assertSame('finished', $own->fresh()->status);
        $this->assertTrue($own->user->teams()->where('teams.id', $ownTeam->id)->exists());
        $this->assertFalse($own->user->teams()->where('teams.id', $groupTeam->id)->exists());
        $this->assertTrue($default->user->teams()->where('teams.id', $groupTeam->id)->exists());
    }

    public function test_moving_to_the_final_team_leaves_the_old_teams_and_their_courses(): void
    {
        $groupCourse = Course::factory()->published()->create();
        $oldCourse = Course::factory()->published()->create();
        $newCourse = Course::factory()->published()->create();
        $old = Team::create(['name' => 'Volta 7', 'owner_id' => $this->admin->id]);
        $new = Team::create(['name' => 'Volta 4', 'owner_id' => $this->admin->id]);
        $old->courses()->attach($oldCourse->id);
        $new->courses()->attach($newCourse->id);

        $group = $this->group(['name' => 'Grupa J', 'course_ids' => [$groupCourse->id], 'final_team_id' => $new->id]);
        $intern = $this->intern($group);
        $intern->user->teams()->attach($old->id);
        DB::table('course_user')->insert(['user_id' => $intern->user_id, 'course_id' => $oldCourse->id, 'enrolled' => true, 'assignment_source' => 'team', 'created_at' => now(), 'updated_at' => now()]);

        $this->complete($intern, $groupCourse);

        $user = $intern->user->fresh();
        $this->assertSame([$new->id], $user->teams()->pluck('teams.id')->all());
        $this->assertFalse(DB::table('course_user')->where('user_id', $user->id)->where('course_id', $oldCourse->id)->exists(), 'cursul vechii echipe pleacă');
        $this->assertTrue($this->hasCourse($intern, $newCourse), 'primește cursul echipei noi');
        $this->assertTrue($this->hasCourse($intern, $groupCourse), 'cursul grupei rămâne');
    }

    public function test_finishing_by_hand_also_moves_to_the_final_team(): void
    {
        $store = Team::create(['name' => 'Volta 7', 'owner_id' => $this->admin->id]);
        $group = $this->group(['name' => 'Grupa H', 'final_team_id' => $store->id]);
        $intern = $this->intern($group);

        $this->actingAs($this->admin, 'sanctum')
            ->putJson("/api/admin/internships/{$intern->id}", ['status' => 'finished'])
            ->assertOk();
        $this->assertTrue($intern->user->teams()->where('teams.id', $store->id)->exists());

        // retras: nu intră în echipă
        $other = $this->intern($group);
        $this->actingAs($this->admin, 'sanctum')
            ->putJson("/api/admin/internships/{$other->id}", ['status' => 'withdrawn'])
            ->assertOk();
        $this->assertFalse($other->user->teams()->where('teams.id', $store->id)->exists());
    }

    public function test_without_a_final_test_the_last_course_is_enough_and_the_hourly_check_catches_the_rest(): void
    {
        [$first, $second] = Course::factory()->published()->count(2)->create();
        $group = $this->group(['name' => 'Grupa E', 'course_ids' => [$first->id]]);
        $intern = $this->intern($group);
        $other = $this->intern($group);

        $this->complete($intern, $first);
        $this->assertSame('finished', $intern->fresh()->status);

        // terminat direct în baza de date (fără cârlig): îl prinde verificarea din oră în oră
        DB::table('course_user')->where('user_id', $other->user_id)->update(['completed_at' => now(), 'progress_percentage' => 100]);
        $this->assertSame('active', $other->fresh()->status);
        $this->artisan('volta:finish-internships')->assertSuccessful();
        $this->assertSame('finished', $other->fresh()->status);

        // o grupă fără cursuri și fără test nu încheie nimic
        $empty = $this->intern($this->group(['name' => 'Goală']));
        $this->artisan('volta:finish-internships')->assertSuccessful();
        $this->assertSame('active', $empty->fresh()->status);
    }

    public function test_deleting_a_group_keeps_internships_and_courses(): void
    {
        $course = Course::factory()->published()->create();
        $group = $this->group(['name' => 'Grupa F', 'course_ids' => [$course->id]]);
        $intern = $this->intern($group);

        $this->actingAs($this->admin, 'sanctum')->deleteJson("/api/admin/internships/groups/{$group->id}")->assertOk();
        $this->assertNull($intern->fresh()->group_id);
        $this->assertTrue($this->hasCourse($intern, $course));
        $this->actingAs($this->admin, 'sanctum')->getJson('/api/admin/internships/groups')->assertJsonPath('ungrouped', 1);
    }

    public function test_open_interns_stay_out_of_employee_reports(): void
    {
        $course = Course::factory()->published()->create();
        $team = Team::create(['name' => 'Volta 1', 'owner_id' => $this->admin->id]);
        $employee = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Angajat Obișnuit']);
        $employee->teams()->attach($team->id);
        $group = $this->group(['name' => 'G', 'course_ids' => [$course->id]]);
        $intern = $this->intern($group);
        $intern->user->update(['name' => 'Stagiar Nou']);
        $intern->user->teams()->attach($team->id);
        $done = $this->intern($group, 'finished');

        $names = collect(app(TrainingReportService::class)->build(\App\Support\ReportPeriod::year((int) now()->format('Y')))['teams'])
            ->flatMap(fn ($t) => collect($t['members'])->pluck('name'))
            ->all();
        $this->assertContains('Angajat Obișnuit', $names);
        $this->assertNotContains('Stagiar Nou', $names);

        $ids = DB::table('users')->where('role', 'student')
            ->tap(fn ($q) => Internship::excludeOpenInterns($q))
            ->pluck('id')->all();
        $this->assertContains($employee->id, $ids);
        $this->assertContains($done->user_id, $ids, 'un stagiu încheiat nu mai e stagiar');
        $this->assertNotContains($intern->user_id, $ids);
    }

    public function test_instructors_cannot_manage_groups(): void
    {
        $instructor = User::factory()->create(['role' => 'instructor', 'status' => 'active']);
        $this->actingAs($instructor, 'sanctum')->getJson('/api/admin/internships/groups')->assertForbidden();
        $this->actingAs($instructor, 'sanctum')->postJson('/api/admin/internships/groups', ['name' => 'X'])->assertForbidden();
    }
}
