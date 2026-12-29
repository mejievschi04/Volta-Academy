<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Services\TrainingReportService;
use App\Support\ReportPeriod;
use Illuminate\Http\Request;

class TrainingReportAdminController extends Controller
{
    /** Raportul pe instruire pe un an, o lună sau o perioadă (.xlsx): o foaie pe echipă, cursurile grupate pe luni. */
    public function download(Request $request, TrainingReportService $report)
    {
        $user = $request->user();
        if (! $user || ! ($user->isAdmin() || $user->isAnalyst())) {
            abort(403, 'Doar administratorii pot descărca raportul pe instruire.');
        }

        $period = ReportPeriod::fromRequest($request);

        $path = tempnam(sys_get_temp_dir(), 'instruire_');
        $report->writeXlsx($period, $path);

        return response()->download(
            $path,
            "Raport_instruire_{$period->slug}.xlsx",
            ['Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
        )->deleteFileAfterSend(true);
    }
}
