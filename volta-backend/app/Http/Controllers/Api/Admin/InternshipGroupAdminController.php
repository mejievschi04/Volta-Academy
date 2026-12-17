<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\Internship;
use App\Models\InternshipGroup;
use App\Services\InternshipService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Grupele de stagiu: stagiarii grupați doar între ei. Cursurile grupei li se atribuie tuturor stagiarilor ei
 * în curs; cine le termină și trece testul final își încheie singur stagiul.
 */
class InternshipGroupAdminController extends Controller
{
    public function __construct(private InternshipService $internships)
    {
    }

    public function index(): JsonResponse
    {
        $groups = InternshipGroup::query()
            ->with(['finalTest:id,title', 'finalExam:id,title', 'finalTeam:id,name', 'courses:id,title'])
            ->withCount([
                'internships as open_count' => fn ($q) => $q->whereIn('status', Internship::OPEN),
                'internships as total_count',
            ])
            ->orderByDesc('id')
            ->get();
        $programs = $this->internships->programCourseIds($groups->pluck('id')->all());

        return response()->json([
            'data' => $groups->map(fn (InternshipGroup $group) => $this->row($group, $programs[$group->id] ?? []))->values(),
            // stagiari în curs fără grupă (de dinainte de grupe): pagina îi arată separat, ca să fie puși într-una
            'ungrouped' => Internship::query()->whereNull('group_id')->whereIn('status', Internship::OPEN)->count(),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $this->validated($request, null);
        $group = DB::transaction(function () use ($data, $request) {
            $group = InternshipGroup::create([...$data, 'created_by' => $request->user()->id]);
            $this->syncCourses($group, $data['course_ids'] ?? []);

            return $group;
        });

        return response()->json(['group' => $this->fresh($group)], 201);
    }

    public function update(Request $request, $id): JsonResponse
    {
        $group = InternshipGroup::findOrFail($id);
        $data = $this->validated($request, $group);
        $before = $this->internships->programCourseIds([$group->id])[$group->id] ?? [];

        DB::transaction(function () use ($group, $data) {
            $group->update($data);
            if (array_key_exists('course_ids', $data)) {
                $this->syncCourses($group, $data['course_ids'] ?? []);
            }
        });
        $this->internships->syncGroupProgram($group, $before);
        // un curs scos sau alt test final poate însemna că unii au terminat deja
        $this->internships->finishCompleted($group->internships()->whereIn('status', Internship::OPEN)->pluck('user_id'));

        return response()->json(['group' => $this->fresh($group)]);
    }

    /** Stagiarii rămân fără grupă; cursurile primite și progresul lor rămân. */
    public function destroy($id): JsonResponse
    {
        InternshipGroup::findOrFail($id)->delete();

        return response()->json(['message' => 'Grupa a fost ștearsă.']);
    }

    /** @param  list<int>  $courseIds  în ordinea aleasă */
    private function syncCourses(InternshipGroup $group, array $courseIds): void
    {
        $pivot = [];
        foreach (array_values(array_unique(array_map('intval', $courseIds))) as $order => $courseId) {
            $pivot[$courseId] = ['order' => $order];
        }
        $group->courses()->sync($pivot);
    }

    /** @return array<string, mixed> */
    private function validated(Request $request, ?InternshipGroup $group): array
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'course_ids' => ['sometimes', 'nullable', 'array', 'max:200'],
            'course_ids.*' => ['integer', 'exists:courses,id'],
            'final_test_id' => ['nullable', 'integer', 'exists:tests,id'],
            'final_exam_id' => ['nullable', 'integer', 'exists:exams,id', 'prohibits:final_test_id'],
            'final_team_id' => ['nullable', 'integer', 'exists:teams,id'],
            'due_at' => ['nullable', 'date'],
        ], [
            'name.required' => 'Dă un nume grupei.',
            'final_exam_id.prohibits' => 'Alege ca evaluare finală un singur examen.',
        ]);
        $data['name'] = trim($data['name']);

        // evaluarea finală e un examen. Un test rămâne doar la grupele mutate din programele vechi,
        // până îl schimbă adminul; altul nou nu se mai poate pune.
        if (! empty($data['final_test_id']) && (int) $data['final_test_id'] !== (int) $group?->final_test_id) {
            throw \Illuminate\Validation\ValidationException::withMessages([
                'final_test_id' => 'Ca evaluare finală se alege un examen. Testele rămân în cursurile lor.',
            ]);
        }

        return $data;
    }

    /** @return array<string, mixed> */
    private function fresh(InternshipGroup $group): array
    {
        $group = InternshipGroup::query()
            ->with(['finalTest:id,title', 'finalExam:id,title', 'finalTeam:id,name', 'courses:id,title'])
            ->withCount([
                'internships as open_count' => fn ($q) => $q->whereIn('status', Internship::OPEN),
                'internships as total_count',
            ])
            ->findOrFail($group->id);

        return $this->row($group, $this->internships->programCourseIds([$group->id])[$group->id] ?? []);
    }

    /**
     * @param  list<int>  $program
     * @return array<string, mixed>
     */
    private function row(InternshipGroup $group, array $program): array
    {
        return [
            'id' => $group->id,
            'name' => $group->name,
            'courses' => $group->courses->map(fn ($c) => ['id' => $c->id, 'title' => $c->title])->values(),
            'final_test' => $group->finalTest ? ['id' => $group->finalTest->id, 'title' => $group->finalTest->title] : null,
            'final_exam' => $group->finalExam ? ['id' => $group->finalExam->id, 'title' => $group->finalExam->title] : null,
            'final_team' => $group->finalTeam ? ['id' => $group->finalTeam->id, 'name' => $group->finalTeam->name] : null,
            'due_at' => $group->due_at?->format('Y-m-d'),
            // testul final trebuie să fie într-un curs al grupei (grupele mutate din programele vechi pot să nu-l aibă)
            'final_test_unreachable' => $group->final_test_id !== null && ! DB::table('course_test')
                ->where('test_id', $group->final_test_id)
                ->whereIn('course_id', $group->courses->pluck('id'))
                ->exists(),
            'program_courses' => count($program),
            'open_count' => (int) $group->open_count,
            'total_count' => (int) $group->total_count,
        ];
    }
}
