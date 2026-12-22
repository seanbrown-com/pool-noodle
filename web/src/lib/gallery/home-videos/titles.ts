import { createUrl } from '#lib/utils.ts';

export type VideoTitle = { id: string; name: string; date: string; title: string };

export async function loadTitles(ids: string[], signal: AbortSignal): Promise<Record<string, VideoTitle>> {
  const result: Record<string, VideoTitle> = {};
  const distinct = [...new Set(ids)];
  for (let offset = 0; offset < distinct.length; offset += 40) {
    const page = distinct.slice(offset, offset + 40);
    const response = await fetch(createUrl('/home-videos/titles'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: page }),
      signal,
    });
    if (!response.ok) throw new Error('Video titles unavailable');
    for (const row of (await response.json()) as VideoTitle[]) {
      if (page.includes(row.id) && row.title?.trim()) result[row.id] = row;
    }
  }
  return result;
}

export const datedFilename = (name: string, date?: string) => (date ? `(${name}) ${date}` : `(${name})`);
