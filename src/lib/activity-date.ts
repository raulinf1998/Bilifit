/** Valida una fecha de calendario sin depender de la zona horaria del servidor. */
function parseCalendarDate(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? { year, month, day } : null;
}

/** Fecha local para el input de calendario del navegador. */
export function activityLocalDate(value: string | Date): string {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '';
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Cambia sólo el día local y conserva la hora local, segundos y milisegundos. */
export function replaceActivityLocalDate(original: string | Date, day: string): string | null {
  const parsed = parseCalendarDate(day);
  const date = new Date(original);
  if (!parsed || !Number.isFinite(date.getTime())) return null;
  if (activityLocalDate(date) === day) return date.toISOString();
  date.setFullYear(parsed.year, parsed.month - 1, parsed.day);
  if (activityLocalDate(date) !== day) return null;
  return date.toISOString();
}

/** Acepta una fecha ISO explícita (compatible con clientes anteriores) o instante con zona. */
export function normalizeActivityTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2}))?$/.exec(value);
  if (!m || !parseCalendarDate(m[1])) return null;
  if (m[2] && (Number(m[2]) > 23 || Number(m[3]) > 59 || Number(m[4] ?? 0) > 59)) return null;
  if (m[6] && m[6] !== 'Z') {
    const [hours, minutes] = m[6].slice(1).split(':').map(Number);
    if (hours > 23 || minutes > 59) return null;
  }
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
