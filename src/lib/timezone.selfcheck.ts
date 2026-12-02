import assert from 'node:assert/strict';
import { DEFAULT_EVENT_TIMEZONE, isValidTimezone, toZonedIso } from './timezone.js';
import { isoOffsetMismatch } from './isoOffset.js';

assert.equal(DEFAULT_EVENT_TIMEZONE, 'Europe/Bucharest');
assert.ok(isValidTimezone('Europe/Bucharest'));
assert.ok(isValidTimezone('Europe/London'));
assert.ok(!isValidTimezone('Mars/Olympus'));
assert.ok(!isValidTimezone('Bucharest'));

// Offset-less wall time resolves with the zone's offset for that date (DST aware).
assert.equal(toZonedIso('2026-11-10T11:00:00', 'Europe/Bucharest'), '2026-11-10T11:00:00.000+02:00');
assert.equal(toZonedIso('2026-07-10T11:00:00', 'Europe/Bucharest'), '2026-07-10T11:00:00.000+03:00');
assert.equal(toZonedIso('2026-11-10T11:00', 'Europe/London'), '2026-11-10T11:00:00.000+00:00');
assert.equal(toZonedIso('2026-07-10T11:00:00', 'Europe/London'), '2026-07-10T11:00:00.000+01:00');

// Matching explicit offsets keep the same instant; date-only values are untouched.
assert.equal(toZonedIso('2026-11-10T11:00:00+02:00', 'Europe/Bucharest'), '2026-11-10T11:00:00.000+02:00');
assert.equal(toZonedIso('2026-11-13', 'Europe/Bucharest'), '2026-11-13');

// The offset check follows the chosen zone, not the system zone.
assert.equal(isoOffsetMismatch('2026-11-10T11:00:00+00:00', 'Europe/London'), null);
assert.ok(isoOffsetMismatch('2026-11-10T11:00:00+02:00', 'Europe/London'));
assert.ok(isoOffsetMismatch('2026-11-10T11:00:00+00:00', 'Europe/Bucharest'));

console.log('timezone selfcheck passed');
