import { parseOffsetMinutes } from './appointmentInstant.js';

const IST_TIMEZONE = 'Asia/Kolkata';
const UTC_OFFSET = () => process.env.APPOINTMENT_UTC_OFFSET || '+05:30';

/** UTC instant → ISO string with hospital offset, e.g. 2025-06-18T15:00:00+05:30 */
export function toIstIsoString(date) {
    if (date == null) return null;
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return null;

    const offset = UTC_OFFSET();
    const offsetMin = parseOffsetMinutes(offset);
    const shifted = new Date(d.getTime() + offsetMin * 60000);
    const y = shifted.getUTCFullYear();
    const mo = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const day = String(shifted.getUTCDate()).padStart(2, '0');
    const h = String(shifted.getUTCHours()).padStart(2, '0');
    const mi = String(shifted.getUTCMinutes()).padStart(2, '0');
    const s = String(shifted.getUTCSeconds()).padStart(2, '0');
    return `${y}-${mo}-${day}T${h}:${mi}:${s}${offset}`;
}

/** Human-readable time in IST for logs / scanner messages */
export function formatIstTimeDisplay(date) {
    if (date == null) return null;
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleString('en-IN', {
        timeZone: IST_TIMEZONE,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
    });
}

/** YYYY-MM-DD in IST */
export function toIstDateString(date) {
    if (date == null) return null;
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleDateString('en-CA', { timeZone: IST_TIMEZONE });
}

/** Start/end UTC bounds for a calendar day YYYY-MM-DD in hospital time */
export function getHospitalDayBoundsFromDateString(dateStr, utcOffset = UTC_OFFSET()) {
    const parts = String(dateStr).split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
    const [y, m, d] = parts;
    const offsetMin = parseOffsetMinutes(utcOffset);
    const startMs = Date.UTC(y, m - 1, d, 0, 0, 0) - offsetMin * 60000;
    return { start: new Date(startMs), end: new Date(startMs + 86400000) };
}

/** Start of today in hospital timezone (for lastScannedDate) */
export function getIstStartOfToday() {
    const now = new Date();
    const dateStr = toIstDateString(now);
    return getHospitalDayBoundsFromDateString(dateStr).start;
}

export function isSameIstCalendarDay(a, b) {
    if (!a || !b) return false;
    return toIstDateString(a) === toIstDateString(b);
}

const TIME_FIELDS = ['checkInTime', 'checkOutTime', 'lastScannedDate'];

/** Add IST ISO + display fields for admin / today-log APIs */
export function withIstTimestamps(record = {}) {
    if (!record || typeof record !== 'object') return record;
    const out = { ...record };

    for (const key of TIME_FIELDS) {
        if (out[key] == null) continue;
        const utc = new Date(out[key]);
        if (Number.isNaN(utc.getTime())) continue;
        out[`${key}Utc`] = utc.toISOString();
        out[key] = toIstIsoString(utc);
        if (key.includes('Time')) {
            out[`${key}Display`] = formatIstTimeDisplay(utc);
        }
    }

    return out;
}

export function mapWithIstTimestamps(list) {
    return Array.isArray(list) ? list.map((row) => withIstTimestamps(row)) : list;
}
