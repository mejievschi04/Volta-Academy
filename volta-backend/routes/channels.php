<?php

use Illuminate\Support\Facades\Broadcast;

// Fiecare utilizator ascultă doar propriul canal: semnalele din conversațiile lui.
Broadcast::channel('user.{id}', fn ($user, $id) => (int) $user->id === (int) $id);
