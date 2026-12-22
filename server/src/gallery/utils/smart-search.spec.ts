import { SmartSearchDto } from 'src/dtos/search.dto.js';
import { requestedSearchDistance, withinSearchDistance } from 'src/gallery/utils/smart-search.js';
import { paginationHelper } from 'src/utils/pagination.js';

describe('structured smart search distance', () => {
  const query = { query: 'live music concert on stage', filter: { type: { eq: 'VIDEO' } } };

  it('accepts an optional bounded numeric cutoff alongside a structured filter', () => {
    expect(SmartSearchDto.schema.parse({ ...query, maxDistance: 0.925 })).toMatchObject({ maxDistance: 0.925 });
    expect(SmartSearchDto.schema.parse(query).maxDistance).toBeUndefined();
    for (const maxDistance of [-1, 2.1, '0.925', null]) {
      expect(SmartSearchDto.schema.safeParse({ ...query, maxDistance }).success).toBe(false);
    }
  });

  it('keeps ranking unchanged without a request and respects a stricter configured limit', () => {
    for (const request of [0, 2, undefined]) {
      expect(requestedSearchDistance(request, 0.8)).toBeUndefined();
    }
    expect(requestedSearchDistance(0.925, 0)).toBe(0.925);
    expect(requestedSearchDistance(0.925, 0.98)).toBe(0.925);
    expect(requestedSearchDistance(0.925, 0.85)).toBe(0.85);
  });

  it('drops the unrelated tail before deciding whether to offer another page', () => {
    const rows = [0.8814, 0.8825, 0.883, 0.8957, 0.9493, 0.9522, 0.97].map((distance) => ({ distance }));
    const page = (take: number) => paginationHelper(withinSearchDistance(rows.slice(0, take + 1), 0.925), take);
    expect(page(3)).toEqual({ items: rows.slice(0, 3), hasNextPage: true });
    expect(page(4)).toEqual({ items: rows.slice(0, 4), hasNextPage: false });
    expect(page(36)).toEqual({ items: rows.slice(0, 4), hasNextPage: false });
    expect(withinSearchDistance(rows)).toBe(rows);
  });

  it('includes boundary ties, allows more than four matches and permits an empty result', () => {
    const rows = Array.from({ length: 40 }, () => ({ distance: 0.925 }));
    expect(withinSearchDistance(rows, 0.925)).toHaveLength(40);
    expect(withinSearchDistance(rows, 0.9)).toEqual([]);
  });
});
