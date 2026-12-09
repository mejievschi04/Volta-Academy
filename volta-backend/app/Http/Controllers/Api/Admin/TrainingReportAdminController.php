<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Services\TrainingReportService;
use Illuminate\Http\Request;

class TrainingReportAdminController extends Controller
{
    /** Raportul pe instruire al anului (.xlsx): o foaie pe echipă, cursurile grupate pe luni. */
    public function download(Request $request, TrainingReportService $report)
    {
        $user = $request->user();
        if (! $user || ! ($user->isAdmin() || $user->isAnalyst())) {
            abort(403, 'Doar administratorii pot descărca raportul pe instruire.');
        }

        $validated = $request->validate([
            'year' => 'nullable|integer|min:2000|max:2100',
        ]);
        $year = (int) ($validated['year'] ?? now()->year);

        $path = tempnam(sys_get_temp_dir(), 'instruire_');
        $report->writeXlsx($year, $path);

        return response()->download(
            $path,
            "Raport_instruire_{$year}.xlsx",
            ['Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
        )->deleteFileAfterSend(true);
    }
}
