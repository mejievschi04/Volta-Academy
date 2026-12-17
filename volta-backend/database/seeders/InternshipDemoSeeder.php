<?php

namespace Database\Seeders;

use App\Models\Course;
use App\Models\CourseMap;
use App\Models\Internship;
use App\Models\InternshipGroup;
use App\Models\Team;
use App\Models\Test;
use App\Models\TestResult;
use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

/**
 * Date de test pentru pagina Stagiari: stagiari inventați, pe toate statuturile, cu progres și note.
 * Rulat din nou, înlocuiește datele de test de dinainte. Nu trimite emailuri și notificări.
 *
 *   php artisan db:seed --class=InternshipDemoSeeder
 *   php artisan db:seed --class=InternshipDemoSeeder -- (cu INTERNSHIP_DEMO_REMOVE=1 doar le șterge)
 */
class InternshipDemoSeeder extends Seeder
{
    public const EMAIL_DOMAIN = 'stagiari.test';

    public const MAP_NAME = 'Program stagiu (date de test)';

    /** Grupele de stagiu create de seeder; prima ia stagiarii cu index par, a doua pe cei cu index impar. */
    public const GROUP_NAMES = ['Grupa magazine (date de test)', 'Grupa Call Center și casieri (date de test)'];

    public function run(): void
    {
        DB::transaction(fn () => $this->seed());
    }

    private function seed(): void
    {
        $this->remove();
        if (env('INTERNSHIP_DEMO_REMOVE')) {
            $this->command?->info('Datele de test pentru stagiari au fost șterse.');

            return;
        }

        $admin = User::where('role', 'admin')->orderBy('id')->first();
        $teams = collect(['Volta 1', 'Volta 3', 'Volta 4', 'Volta 7', 'Call Center'])
            ->mapWithKeys(fn ($name, $i) => [$name => Team::firstOrCreate(['name' => $name], ['owner_id' => $admin?->id, 'sort_order' => 100 + $i])]);

        $courseIds = Course::where('status', 'published')->orderBy('id')->limit(5)->pluck('id');
        $map = CourseMap::create(['name' => self::MAP_NAME, 'description' => 'Creată de InternshipDemoSeeder.', 'visibility' => 'private', 'created_by' => $admin?->id, 'order' => 999]);
        $map->courses()->attach($courseIds->mapWithKeys(fn ($id, $i) => [$id => ['order' => $i]])->all());
        $finalTest = Test::where('status', 'published')->orderBy('id')->first();
        $groups = collect(self::GROUP_NAMES)->map(function ($name) use ($admin, $finalTest, $courseIds) {
            $group = InternshipGroup::create([
                'name' => $name,
                'final_test_id' => $finalTest?->id,
                'due_at' => now()->addDays(30)->toDateString(),
                'created_by' => $admin?->id,
            ]);
            $group->courses()->attach($courseIds->mapWithKeys(fn ($id, $i) => [$id => ['order' => $i]])->all());

            return $group;
        });

        // [nume, magazin, post, sector, statut, zile de la start, zile până la termen, cursuri terminate, nota la test, a intrat]
        $rows = [
            ['Andrei Rusu', 'Volta 1', 'vanzator', 'tehnic', 'active', 20, 10, 3, null, true],
            ['Mihaela Cojocaru', 'Volta 1', 'casier', null, 'active', 35, -5, 1, null, true],
            ['Victor Ceban', 'Volta 3', 'merceolog', 'iluminare', 'active', 12, 18, 0, null, false],
            ['Elena Munteanu', 'Volta 4', 'vanzator', 'scule', 'active', 40, -12, 5, 72.5, true],
            ['Dumitru Lungu', 'Volta 7', 'vanzator', 'iluminare', 'active', 8, 22, 2, null, true],
            ['Natalia Popa', 'Call Center', 'operator', null, 'active', 15, 15, 4, null, true],
            ['Sergiu Bivol', 'Volta 3', 'merceolog', null, 'pending', 0, 30, 0, null, false],
            ['Cristina Țurcan', 'Volta 7', 'casier', null, 'pending', 0, 30, 0, null, false],
            ['Ion Grosu', 'Volta 1', 'vanzator', 'tehnic', 'finished', 70, -30, 5, 92, true],
            ['Ana Botnaru', 'Volta 4', 'casier', null, 'finished', 60, -25, 5, 85, true],
            ['Pavel Moraru', 'Call Center', 'operator', null, 'finished', 90, -45, 5, 95, true],
            ['Radu Sârbu', 'Volta 1', 'vanzator', 'scule', 'withdrawn', 30, -10, 1, null, true],
            ['Tudor Vrabie', 'Volta 7', 'merceolog', null, 'withdrawn', 25, -2, 0, null, false],
            ['Liviu Rotaru', 'Volta 3', 'vanzator', 'tehnic', 'rejected_store', 18, 5, 2, null, true],
            ['Oxana Melnic', 'Volta 4', 'casier', null, 'rejected_store', 22, -1, 1, 48, true],
            ['Marin Chiriac', 'Volta 1', 'vanzator', 'iluminare', 'rejected_cip', 45, -15, 3, 55, true],
        ];

        $password = Hash::make('volta2026');
        foreach ($rows as $i => [$name, $store, $position, $sector, $status, $daysAgo, $dueIn, $done, $score, $loggedIn]) {
            $user = User::create([
                'name' => $name,
                'email' => 'stagiar'.($i + 1).'@'.self::EMAIL_DOMAIN,
                'password' => $password,
                'role' => 'student',
                'status' => in_array($status, ['withdrawn', 'rejected_store', 'rejected_cip'], true) && $i % 2 === 0 ? 'suspended' : 'active',
                'must_change_password' => false,
            ]);
            $user->forceFill(['last_login_at' => $loggedIn ? now()->subDays(max(1, intdiv($daysAgo, 3))) : null])->save();
            $user->teams()->syncWithoutDetaching([$teams[$store]->id]);

            $start = now()->subDays($daysAgo)->startOfDay();
            $open = in_array($status, Internship::OPEN, true);
            $internship = Internship::create([
                'user_id' => $user->id,
                // numere inventate; doi stagiari fără telefon, ca în matricea reală
                'phone' => $i % 7 === 3 ? null : sprintf('069 000 %03d', $i + 1),
                'team_id' => $teams[$store]->id,
                'position' => $position,
                'sector' => $sector,
                'status' => $status,
                'group_id' => $groups[$i % 2]->id,
                'mentor_id' => $admin?->id,
                'started_at' => $start->toDateString(),
                'due_at' => now()->addDays($dueIn)->toDateString(),
                'ended_at' => $open ? null : now()->subDays(max(0, -$dueIn))->toDateString(),
                'notes' => $i === 4 ? 'Transferat de la Volta 3, revine vara.' : null,
                'created_by' => $admin?->id,
            ]);

            // istoricul: pornit activ (sau în așteptare), apoi statutul de acum
            $first = $status === 'pending' ? 'pending' : 'active';
            DB::table('internship_status_changes')->insert(['internship_id' => $internship->id, 'from_status' => null, 'to_status' => $first, 'note' => null, 'changed_by' => $admin?->id, 'created_at' => $start]);
            if ($status !== $first) {
                DB::table('internship_status_changes')->insert([
                    'internship_id' => $internship->id,
                    'from_status' => $first,
                    'to_status' => $status,
                    'note' => match ($status) {
                        'finished' => 'A trecut testul final.',
                        'withdrawn' => 'A plecat din companie.',
                        'rejected_store' => 'Nu a corespuns cerințelor magazinului.',
                        'rejected_cip' => 'Nota la testul final sub prag.',
                        default => null,
                    },
                    'changed_by' => $admin?->id,
                    'created_at' => $internship->ended_at ?? now(),
                ]);
            }

            // cursurile programului, fără notificări: direct în course_user
            foreach ($courseIds as $index => $courseId) {
                DB::table('course_user')->insert([
                    'user_id' => $user->id,
                    'course_id' => $courseId,
                    'is_mandatory' => true,
                    'enrolled' => true,
                    'assigned_at' => $start,
                    'enrolled_at' => $start,
                    'started_at' => $index < $done ? $start->copy()->addDays($index + 1) : null,
                    'completed_at' => $index < $done ? $start->copy()->addDays($index + 2) : null,
                    'progress_percentage' => $index < $done ? 100 : 0,
                    'assignment_source' => 'internship',
                    'created_at' => $start,
                    'updated_at' => now(),
                ]);
            }

            if ($score !== null && $finalTest) {
                TestResult::create([
                    'test_id' => $finalTest->id,
                    'user_id' => $user->id,
                    'score' => (int) round($score),
                    'max_score' => 100,
                    'percentage' => $score,
                    'passed' => $score >= (float) ($finalTest->passing_score ?? 70),
                    'attempt_number' => 1,
                    'completed_at' => now()->subDays(3),
                    'status' => 'completed',
                ]);
            }
        }

        $this->command?->info(count($rows).' stagiari de test creați (parola: volta2026, emailuri @'.self::EMAIL_DOMAIN.').');
    }

    /** Conturile de test (cu stagiile, cursurile și rezultatele lor), grupele și mapa de test. Magazinele rămân. */
    private function remove(): void
    {
        $ids = User::withTrashed()->where('email', 'like', '%@'.self::EMAIL_DOMAIN)->pluck('id');
        if ($ids->isNotEmpty()) {
            DB::table('test_results')->whereIn('user_id', $ids)->delete();
            DB::table('course_user')->whereIn('user_id', $ids)->delete();
            User::withTrashed()->whereIn('id', $ids)->forceDelete();
        }
        InternshipGroup::whereIn('name', self::GROUP_NAMES)->delete();
        CourseMap::where('name', self::MAP_NAME)->get()->each->delete();
    }
}
