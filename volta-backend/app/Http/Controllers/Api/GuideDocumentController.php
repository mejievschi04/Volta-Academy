<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\GuideDocument;
use App\Services\GuideDocumentAnswerer;
use App\Services\GuideDocumentTextExtractor;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class GuideDocumentController extends Controller
{
    private const ALLOWED_EXTENSIONS = ['pdf', 'docx', 'txt'];

    public function __construct(private GuideDocumentTextExtractor $extractor) {}

    public function index()
    {
        $documents = GuideDocument::query()
            ->with('uploader:id,name')
            ->orderByDesc('id')
            ->limit(200)
            ->get()
            ->map(fn (GuideDocument $document) => $this->serialize($document));

        return response()->json(['data' => $documents]);
    }

    public function store(Request $request)
    {
        $this->assertCanMutate($request);

        $validated = $request->validate([
            'file' => 'required|file|max:51200',
        ], [
            'file.required' => 'Selectează un fișier.',
            'file.max' => 'Fișierul este prea mare. Limita este 50 MB.',
        ]);

        $file = $validated['file'];
        $extension = strtolower((string) $file->getClientOriginalExtension());
        if (! in_array($extension, self::ALLOWED_EXTENSIONS, true)) {
            return response()->json([
                'message' => 'Încarcă un PDF, DOCX sau TXT.',
            ], 422);
        }

        $storedName = Str::uuid()->toString() . '.' . $extension;
        $path = $file->storeAs('guides/documents', $storedName, 'public');
        if (! is_string($path) || $path === '') {
            return response()->json(['message' => 'Încărcarea documentului a eșuat.'], 500);
        }

        $absolute = Storage::disk('public')->path($path);
        $text = $this->extractor->extract($absolute, $extension);
        if ($text === '') {
            Storage::disk('public')->delete($path);

            return response()->json([
                'message' => 'Nu am putut citi text din acest fișier. Încearcă un PDF cu text, DOCX sau TXT.',
            ], 422);
        }

        $original = basename(str_replace('\\', '/', (string) $file->getClientOriginalName()));
        $original = trim($original) !== '' ? $original : ('document.' . $extension);

        $document = GuideDocument::create([
            'user_id' => $request->user()->id,
            'original_name' => Str::limit($original, 255, ''),
            'storage_path' => $path,
            'mime_type' => $file->getMimeType(),
            'extension' => $extension,
            'size_bytes' => (int) $file->getSize(),
            'extracted_text' => $text,
        ]);
        $document->load('uploader:id,name');

        return response()->json([
            'message' => 'Document încărcat.',
            'document' => $this->serialize($document),
        ], 201);
    }

    public function destroy(Request $request, int $id)
    {
        $document = GuideDocument::findOrFail($id);
        $this->assertCanDelete($request, $document);

        if ($document->storage_path) {
            Storage::disk('public')->delete($document->storage_path);
        }
        $document->delete();

        return response()->json(['message' => 'Document eliminat.']);
    }

    public function ask(Request $request, GuideDocumentAnswerer $answerer)
    {
        $validated = $request->validate([
            'question' => 'required|string|max:2000',
            'history' => 'nullable|array|max:8',
            'history.*.role' => 'required_with:history|string|in:user,assistant',
            'history.*.content' => 'required_with:history|string|max:4000',
        ], [
            'question.required' => 'Scrie o întrebare.',
        ]);

        try {
            $result = $answerer->answer(
                trim($validated['question']),
                array_values($validated['history'] ?? [])
            );
        } catch (\RuntimeException $e) {
            Log::warning('Guide document answer failed', ['message' => $e->getMessage()]);

            return response()->json(['message' => $e->getMessage()], 503);
        } catch (\Throwable $e) {
            Log::warning('Guide document answer failed', ['message' => $e->getMessage()]);

            return response()->json([
                'message' => 'Nu s-a putut obține un răspuns.',
            ], 503);
        }

        return response()->json($result);
    }

    private function serialize(GuideDocument $document): array
    {
        return [
            'id' => $document->id,
            'original_name' => $document->original_name,
            'extension' => $document->extension,
            'size_bytes' => $document->size_bytes,
            'created_at' => $document->created_at,
            'uploader' => $document->uploader ? [
                'id' => $document->uploader->id,
                'name' => $document->uploader->name,
            ] : null,
        ];
    }

    private function assertCanMutate(Request $request): void
    {
        $user = $request->user();
        if ($user->isAnalyst() || ! ($user->isAdmin() || $user->isInstructor())) {
            abort(403, 'Doar administratorii și instructorii pot modifica documentele.');
        }
    }

    private function assertCanDelete(Request $request, GuideDocument $document): void
    {
        $this->assertCanMutate($request);
        $user = $request->user();
        if ($user->isInstructor() && ! $user->isAdmin() && (int) $document->user_id !== (int) $user->id) {
            abort(403, 'Poți șterge doar documentele încărcate de tine.');
        }
    }
}
