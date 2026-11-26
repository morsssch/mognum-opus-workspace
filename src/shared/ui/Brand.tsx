import { cycleAccent } from '../lib/accent';

export function Brand() {
  return (
    <button type="button" className="brand" onClick={cycleAccent}
      aria-label="Mognum Opus. Сменить акцентный цвет" title="Сменить акцентный цвет">
      <span className="brand-mark" aria-hidden="true" />
      <span>Mognum Opus</span>
    </button>
  );
}
