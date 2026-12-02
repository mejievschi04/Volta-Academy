import test from 'node:test';
import assert from 'node:assert/strict';
import { formatSeenTime, receiptLabel, receiptSignature } from '../src/utils/messageReceipts.js';

const now = new Date(2026, 11, 2, 15, 0);

test('ora la care a fost văzut: azi, ieri, altă zi', () => {
	assert.equal(formatSeenTime(new Date(2026, 11, 2, 14, 32).toISOString(), now), 'azi la 14:32');
	assert.equal(formatSeenTime(new Date(2026, 11, 1, 9, 5).toISOString(), now), 'ieri la 09:05');
	assert.match(formatSeenTime(new Date(2026, 10, 28, 18, 0).toISOString(), now), /^28 .+ la 18:00$/);
	assert.match(formatSeenTime(new Date(2025, 10, 28, 18, 0).toISOString(), now), /2025 la 18:00$/);
	assert.equal(formatSeenTime(null, now), '');
});

test('textul confirmării în conversații directe și în grupuri', () => {
	const seenAt = new Date(2026, 11, 2, 14, 32).toISOString();
	assert.equal(receiptLabel({ seen_count: 0, recipients_count: 1 }, false, now), 'Trimis');
	assert.equal(receiptLabel({ seen_count: 1, recipients_count: 1, seen_at: seenAt }, false, now), 'Văzut azi la 14:32');
	assert.equal(receiptLabel({ seen_count: 2, recipients_count: 5 }, true, now), 'Văzut de 2 din 5');
	assert.equal(receiptLabel({ seen_count: 5, recipients_count: 5 }, true, now), 'Văzut de toți');
	assert.equal(receiptLabel(null, true, now), 'Trimis');
});

test('semnătura se schimbă când cineva vede mesajul', () => {
	assert.notEqual(receiptSignature({ seen_count: 0, recipients_count: 3 }), receiptSignature({ seen_count: 1, recipients_count: 3 }));
	assert.equal(receiptSignature(null), '');
});
