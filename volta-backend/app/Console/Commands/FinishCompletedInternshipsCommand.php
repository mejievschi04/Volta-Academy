<?php

namespace App\Console\Commands;

use App\Services\InternshipService;
use Illuminate\Console\Command;

/**
 * Plasă de siguranță pentru încheierea automată a stagiilor: de obicei se întâmplă imediat după
 * ultimul curs terminat sau testul final promovat; aici se prind cazurile ratate (curs adăugat sau scos din grupă etc.).
 */
class FinishCompletedInternshipsCommand extends Command
{
    protected $signature = 'volta:finish-internships';

    protected $description = 'Încheie („Finisat”) stagiile celor care au terminat cursurile grupei și au trecut testul final.';

    public function handle(InternshipService $internships): int
    {
        $finished = $internships->finishCompleted();
        $this->info($finished === 1 ? '1 stagiu încheiat.' : "{$finished} stagii încheiate.");

        return self::SUCCESS;
    }
}
