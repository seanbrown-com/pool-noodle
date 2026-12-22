import { packCloud } from '#lib/gallery/home-videos/cloud.ts';
import { expect, test } from 'vitest';

test.each([false, true])('packs 75 frequency-weighted, non-overlapping links (compact=%s)', (compact) => {
  const terms = Array.from({ length: 90 }, (_, i) => ({ count: i + 1, label: 'family '.repeat((i % 3) + 1) + i }));
  const { items, width, height } = packCloud(terms, compact);
  expect(items).toHaveLength(75);
  expect(items[0].count).toBe(90);
  expect(items[0].font).toBeGreaterThan(items.at(-1)!.font);
  expect(items.some((term) => term.rotate)).toBe(true);
  for (const [i, a] of items.entries()) {
    expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= width + 0.001 && a.y + a.h <= height + 0.001).toBe(true);
    expect(
      items
        .slice(i + 1)
        .some(
          (b) =>
            a.x < b.x + b.w - 0.001 && b.x < a.x + a.w - 0.001 && a.y < b.y + b.h - 0.001 && b.y < a.y + a.h - 0.001,
        ),
    ).toBe(false);
  }
});
