<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Grupe de stagiu: stagiarii se grupează doar între ei, separat de echipele angajaților.
 * Grupa are cursurile, evaluarea finală (test sau examen), termenul și echipa în care trece cine termină.
 * Stagiile existente cu program intră într-o grupă creată pentru programul lor, cu cursurile mapei.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('internship_groups', function (Blueprint $table) {
            $table->id();
            $table->string('name', 120);
            // evaluarea finală: un test sau un examen (unul singur)
            $table->foreignId('final_test_id')->nullable()->constrained('tests')->nullOnDelete();
            $table->foreignId('final_exam_id')->nullable()->constrained('exams')->nullOnDelete();
            // echipa de angajați în care trece automat cine încheie stagiul
            $table->foreignId('final_team_id')->nullable()->constrained('teams')->nullOnDelete();
            $table->date('due_at')->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
        });

        Schema::create('course_internship_group', function (Blueprint $table) {
            $table->id();
            $table->foreignId('internship_group_id')->constrained('internship_groups')->cascadeOnDelete();
            $table->foreignId('course_id')->constrained('courses')->cascadeOnDelete();
            $table->unsignedInteger('order')->default(0);
            $table->timestamps();

            $table->unique(['internship_group_id', 'course_id']);
        });

        Schema::table('internships', function (Blueprint $table) {
            $table->foreignId('group_id')->nullable()->after('user_id')->constrained('internship_groups')->nullOnDelete();
        });

        $this->moveProgramsIntoGroups();

        Schema::table('internships', function (Blueprint $table) {
            $table->dropConstrainedForeignId('final_test_id');
            $table->dropConstrainedForeignId('course_map_id');
        });
    }

    /** O grupă pentru fiecare program (mapă + test final) folosit de stagiile existente. */
    private function moveProgramsIntoGroups(): void
    {
        $programs = DB::table('internships')
            ->where(fn ($q) => $q->whereNotNull('course_map_id')->orWhereNotNull('final_test_id'))
            ->select('course_map_id', 'final_test_id')
            ->distinct()
            ->get();

        $mapNames = DB::table('course_maps')->pluck('name', 'id');
        $testTitles = DB::table('tests')->pluck('title', 'id');
        $testsPerMap = $programs->groupBy(fn ($p) => (string) $p->course_map_id)->map->count();

        foreach ($programs as $program) {
            $name = $program->course_map_id ? ($mapNames[$program->course_map_id] ?? 'Program') : 'Fără program';
            // același program cu teste finale diferite (sau doar un test) se deosebește prin numele testului
            if (! $program->course_map_id || ($testsPerMap[(string) $program->course_map_id] ?? 1) > 1) {
                $name .= ' – '.($testTitles[$program->final_test_id] ?? 'fără test final');
            }
            $groupId = DB::table('internship_groups')->insertGetId([
                'name' => mb_substr($name, 0, 120),
                'final_test_id' => $program->final_test_id,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            if ($program->course_map_id) {
                $courses = DB::table('course_map_course')->where('course_map_id', $program->course_map_id)
                    ->orderBy('order')->pluck('course_id');
                DB::table('course_internship_group')->insert($courses->values()->map(fn ($courseId, $order) => [
                    'internship_group_id' => $groupId,
                    'course_id' => $courseId,
                    'order' => $order,
                    'created_at' => now(),
                    'updated_at' => now(),
                ])->all());
            }
            DB::table('internships')
                ->where(fn ($q) => $program->course_map_id === null ? $q->whereNull('course_map_id') : $q->where('course_map_id', $program->course_map_id))
                ->where(fn ($q) => $program->final_test_id === null ? $q->whereNull('final_test_id') : $q->where('final_test_id', $program->final_test_id))
                ->update(['group_id' => $groupId]);
        }
    }

    public function down(): void
    {
        Schema::table('internships', function (Blueprint $table) {
            $table->foreignId('course_map_id')->nullable()->constrained('course_maps')->nullOnDelete();
            $table->foreignId('final_test_id')->nullable()->constrained('tests')->nullOnDelete();
        });

        // grupa nu mai știe din ce mapă au venit cursurile: înapoi se pune doar testul final
        foreach (DB::table('internship_groups')->get(['id', 'final_test_id']) as $group) {
            DB::table('internships')->where('group_id', $group->id)->update(['final_test_id' => $group->final_test_id]);
        }

        Schema::table('internships', function (Blueprint $table) {
            $table->dropConstrainedForeignId('group_id');
        });
        Schema::dropIfExists('course_internship_group');
        Schema::dropIfExists('internship_groups');
    }
};
