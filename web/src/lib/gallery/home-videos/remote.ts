// Geometry follows the responsive grid, including a partially filled last row.
export function moveFocus(event: KeyboardEvent, root: HTMLElement) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    return;
  }
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !root.contains(active)) {
    return;
  }
  const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
  if (active instanceof HTMLSelectElement || (!vertical && active instanceof HTMLInputElement)) {
    return;
  }
  const direction = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1;
  const origin = active.getBoundingClientRect();
  let best: HTMLElement | undefined;
  let cost = Infinity;
  for (const candidate of root.querySelectorAll<HTMLElement>(
    'button:enabled, input:enabled, select:enabled, a[href]',
  )) {
    const rect = candidate.getBoundingClientRect();
    if (!rect.width || !rect.height || candidate === active) {
      continue;
    }
    const dx = rect.left + rect.width / 2 - origin.left - origin.width / 2;
    const dy = rect.top + rect.height / 2 - origin.top - origin.height / 2;
    const distance = direction * (vertical ? dy : dx);
    const cross = Math.abs(vertical ? dx : dy);
    if (distance <= 4 || distance + 3 * cross >= cost) {
      continue;
    }
    cost = distance + 3 * cross;
    best = candidate;
  }
  if (best) {
    event.preventDefault();
    best.focus();
  }
}
