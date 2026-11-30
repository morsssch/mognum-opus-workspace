const counter = document.querySelector('#countdown');
const pad = value => String(value).padStart(2, '0');

async function start() {
  const response = await fetch('/release.json', {cache:'no-store'});
  if (!response.ok) throw new Error('release date unavailable');
  const {releaseAt} = await response.json();
  const target = Date.parse(releaseAt);
  if (!Number.isFinite(target)) throw new Error('invalid release date');
  function tick() {
    const s = Math.max(0, Math.ceil((target - Date.now()) / 1000));
    counter.textContent = [pad(Math.floor(s / 86400))+'d', pad(Math.floor(s / 3600) % 24)+'h',
      pad(Math.floor(s / 60) % 60)+'m', pad(s % 60)+'s'].join(' ');
    if (s === 0) clearInterval(timer);
  }
  const timer = setInterval(tick, 1000);
  tick();
  window.addEventListener('pageshow',tick);
  document.addEventListener('visibilitychange',tick);
}
start().catch(() => { counter.textContent = 'Дата уточняется'; });
