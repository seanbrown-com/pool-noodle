import { videoRequest } from '#lib/gallery/home-videos/request.ts';
import { Route } from '#lib/route.ts';
import { createUrl } from '#lib/utils.ts';

export type Term = { label: string; count: number; id?: string };
type Box = { x: number; y: number; w: number; h: number };
export type CloudItem = Term & Box & { rotate: boolean; font: number; href: string };
export type CloudLayout = { width: number; height: number; items: CloudItem[] };

async function loadTerms(kind: 'words' | 'tags', signal: AbortSignal): Promise<Term[]> {
  const response = await fetch(createUrl(`/home-videos/${kind}`), videoRequest(signal));
  if (!response.ok) {
    throw new Error('Home video index unavailable');
  }
  return response.json();
}

export const loadWords = (signal: AbortSignal) => loadTerms('words', signal);
export const loadTags = (signal: AbortSignal) => loadTerms('tags', signal);

// Split intersected spaces in four. Overlapping empty spaces let later, smaller words fill narrow gaps.
function split(spaces: Box[], used: Box) {
  const next: Box[] = [];
  const right = used.x + used.w;
  const bottom = used.y + used.h;
  for (const box of spaces) {
    const x2 = box.x + box.w;
    const y2 = box.y + box.h;
    if (box.x >= right || box.y >= bottom || x2 <= used.x || y2 <= used.y) {
      next.push(box);
      continue;
    }
    if (box.x < used.x) next.push({ ...box, w: used.x - box.x });
    if (box.y < used.y) next.push({ ...box, h: used.y - box.y });
    if (x2 > right) next.push({ ...box, x: right, w: x2 - right });
    if (y2 > bottom) next.push({ ...box, y: bottom, h: y2 - bottom });
  }
  return next.filter((a, index) =>
    next.every((b, j) => {
      if (j === index) return true;
      const contains = b.x <= a.x && b.y <= a.y && b.x + b.w >= a.x + a.w && b.y + b.h >= a.y + a.h;
      // For equal rectangles, keep the first copy.
      return !contains || (j > index && b.w <= a.w && b.h <= a.h);
    }),
  );
}

// Run while Home videos loads, independently of which cloud is open. Geometry is in scalable CSS units.
export function packCloud(terms: Term[], compact: boolean): CloudLayout {
  const width = compact ? 600 : 1100;
  const height = compact ? 790 : 470;
  const ctx = document.createElement('canvas').getContext('2d')!;
  // As in ocr-utils, use the canvas font property to measure text at a known size.
  // eslint-disable-next-line tscompat/tscompat
  ctx.font = '900 100px Arial, sans-serif';
  const frequent = terms
    .filter((t) => t.count > 0 && t.label.trim())
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, 75);
  const words = frequent.map((term) => {
    const unit = Math.max(0.4, ctx.measureText(term.label).width / 100);
    const weight = 0.25 + 0.75 * Math.sqrt(term.count / frequent[0].count);
    const params = new URLSearchParams(term.id ? { tag: term.label } : { word: term.label });
    return { term, unit, weight, href: Route.homeVideos() + '#' + params.toString() };
  });
  const area = words.reduce((n, word) => n + word.unit * word.weight ** 2, 0);
  let scale = Math.min(115, Math.sqrt((width * height * 0.72) / Math.max(1, area)));
  for (;;) {
    const items: CloudItem[] = [];
    let spaces = [{ x: 0, y: 0, w: width, h: height }];
    for (const [index, { term, unit, weight, href }] of words.entries()) {
      const font = Math.min(weight * scale, (Math.min(width, height) * 0.92) / unit);
      const short = font * 1.04 + 2;
      const long = unit * font + 5;
      let best: CloudItem | undefined;
      let score = Infinity;
      for (const box of spaces) {
        for (const rotate of [false, true]) {
          const w = rotate ? short : long;
          const h = rotate ? long : short;
          if (w > box.w || h > box.h) continue;
          const x = Math.max(box.x, Math.min((width - w) / 2, box.x + box.w - w));
          const y = Math.max(box.y, Math.min((height - h) / 2, box.y + box.h - h));
          const cost =
            Math.hypot((2 * x + w - width) / width, (2 * y + h - height) / height) +
            (rotate === (index % 4 === 1) ? 0 : 0.16);
          if (cost >= score) continue;
          score = cost;
          best = { ...term, href, rotate, font, x, y, w, h };
        }
      }
      if (!best) break;
      items.push(best);
      spaces = split(spaces, best);
    }
    if (items.length === words.length || scale < 5) {
      return { width, height, items };
    }
    scale *= 0.9;
  }
}
