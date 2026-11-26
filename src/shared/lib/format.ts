const escapes: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export const escape = (value: unknown) =>
  String(value ?? '').replace(/[&<>"']/g, (char) => escapes[char] ?? char);

const timestamp = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const calendarDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const date = (value?: string | number | null) => (value ? timestamp.format(new Date(value)) : '—');
export const syncDate = (value?: string | number | null) => {
  if (!value) return '';
  const dateValue = new Date(value);
  const now = new Date();
  const sameDay =
    dateValue.getFullYear() === now.getFullYear() &&
    dateValue.getMonth() === now.getMonth() &&
    dateValue.getDate() === now.getDate();
  const time = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(dateValue);
  if (sameDay) return time;
  const calendar = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
  }).format(dateValue);
  return `${calendar} ${time}`;
};
export const dueDate = (value?: string | null) =>
  value ? calendarDate.format(new Date(value + 'T00:00:00Z')) : '';
export const shortSha = (value?: string | null) => value?.slice(0, 8) || '—';
export const requestId = () => crypto.randomUUID();

export function httpsLink(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Произошла ошибка. Повторите действие.';
}
