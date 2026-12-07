import assert from 'node:assert/strict';
import { googleEventBounds } from './eventBounds.js';

assert.deepEqual(
  googleEventBounds(
    '2026-08-29T10:00:00.000+03:00',
    '2026-08-29T10:30:00.000+03:00',
    false,
  ),
  {
    start: { dateTime: '2026-08-29T10:00:00.000+03:00', date: null },
    end: { dateTime: '2026-08-29T10:30:00.000+03:00', date: null },
  },
);

assert.deepEqual(googleEventBounds('2026-08-28', '2026-08-29', true), {
  start: { date: '2026-08-28', dateTime: null },
  end: { date: '2026-08-29', dateTime: null },
});

assert.deepEqual(
  googleEventBounds('2026-08-28T00:00:00.000+03:00', '2026-08-29T00:00:00.000+03:00', true),
  {
    start: { date: '2026-08-28', dateTime: null },
    end: { date: '2026-08-29', dateTime: null },
  },
);

assert.deepEqual(
  googleEventBounds('2026-12-30T11:00:00.000+02:00', '2026-12-30T12:00:00.000+02:00', false, 'Europe/Bucharest'),
  {
    start: { dateTime: '2026-12-30T11:00:00.000+02:00', date: null, timeZone: 'Europe/Bucharest' },
    end: { dateTime: '2026-12-30T12:00:00.000+02:00', date: null, timeZone: 'Europe/Bucharest' },
  },
);

console.log('eventBounds.selfcheck: ok');
