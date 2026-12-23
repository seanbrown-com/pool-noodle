import { expect, test } from 'vitest';
import { dayWindow, inSeason, isHoliday } from './events.ts';

test('uses the actual holiday including movable Easter and US Thanksgiving', () => {
  for (const date of [
    '2021-07-04',
    '2024-12-25',
    '2024-03-31',
    '2025-04-20',
    '2026-04-05',
    '2024-11-28',
    '2018-11-22',
    '2018-09-03',
    '2026-05-25',
  ]) {
    expect(isHoliday(date), date).toBe(true);
  }
  for (const date of ['2021-07-05', '2026-04-06', '2018-11-29', '2024-11-21', '2018-09-10', '2024-12-27']) {
    expect(isHoliday(date), date).toBe(false);
  }
});
test('covers the earliest and latest time zones for a local day', () => {
  expect(dayWindow('2024-01-01')).toEqual({ gte: '2023-12-31T10:00:00.000Z', lt: '2024-01-02T12:00:00.000Z' });
});

test('seasonal includes both boundary days over New Year and clamps leap day', () => {
  const now = new Date(2026, 0, 1);
  for (const date of ['2018-12-02', '2024-01-31', '2019-12-31']) expect(inSeason(date, now)).toBe(true);
  for (const date of ['2018-12-01', '2024-02-01']) expect(inSeason(date, now)).toBe(false);
  expect(inSeason('2019-01-29', new Date(2024, 1, 29))).toBe(true);
});
