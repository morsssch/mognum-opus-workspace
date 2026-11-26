const storageKey = 'mognum-opus.accent';
const accents = ['violet', 'red', 'blue', 'green', 'pink', 'orange', 'yellow', 'mint', 'cyan', 'lavender'] as const;
type Accent = typeof accents[number];

function isAccent(value: string | null | undefined): value is Accent {
  return accents.some((accent) => accent === value);
}

export function restoreAccent() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (isAccent(saved)) document.documentElement.dataset.accent = saved;
  } catch {
    // The default accent works when browser storage is unavailable.
  }
}

export function cycleAccent() {
  const root = document.documentElement;
  const current = root.dataset.accent;
  const position = isAccent(current) ? accents.indexOf(current) : 0;
  const next = accents[position + 1] ?? accents[0];
  root.dataset.accent = next;
  try {
    localStorage.setItem(storageKey, next);
  } catch {
    // The color can still change for the current page.
  }
}
