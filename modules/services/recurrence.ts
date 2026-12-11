/**
 * Wiederholungen der Dienst-Termine (rein, Server und Oberfläche):
 * - `weekly` mit `interval` 1–4: jede, jede zweite, dritte, vierte Woche am Wochentag des ersten Termins
 * - `monthly-day`: jeden Monat am Tag `day` (1–31; fehlt der Tag im Monat, entfällt der Termin)
 * - `monthly-weekday`: jeden Monat am `nth` (1–5, -1 = letzter) Wochentag `weekday` (0 = Montag … 6 = Sonntag)
 */
import { z } from 'zod';

export const recurrenceSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('weekly'), interval: z.number().int().min(1).max(4) }),
	z.object({ kind: z.literal('monthly-day'), day: z.number().int().min(1).max(31) }),
	z.object({
		kind: z.literal('monthly-weekday'),
		nth: z.union([z.literal(-1), z.number().int().min(1).max(5)]),
		weekday: z.number().int().min(0).max(6)
	})
]);
export type Recurrence = z.infer<typeof recurrenceSchema>;

const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const NTH: Record<string, string> = {
	'1': '1.',
	'2': '2.',
	'3': '3.',
	'4': '4.',
	'5': '5.',
	'-1': 'letzten'
};

const parse = (iso: string) => {
	const [y, m, d] = iso.split('-').map(Number);
	return new Date(Date.UTC(y!, m! - 1, d!));
};
const fmt = (d: Date) => d.toISOString().slice(0, 10);
/** 0 = Montag … 6 = Sonntag */
export const weekdayOf = (iso: string) => (parse(iso).getUTCDay() + 6) % 7;
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** Welcher Wochentag im Monat (1–5) ein Datum ist, und ob es der letzte ist */
export function nthOfMonth(iso: string): { nth: number; last: boolean } {
	const d = parse(iso);
	const day = d.getUTCDate();
	return {
		nth: Math.ceil(day / 7),
		last: day + 7 > daysInMonth(d.getUTCFullYear(), d.getUTCMonth())
	};
}

/** Datum des `nth` Wochentags im Monat oder `null` (z. B. kein 5. Sonntag) */
function nthWeekday(y: number, m: number, nth: number, weekday: number): string | null {
	const dim = daysInMonth(y, m);
	if (nth === -1) {
		const lastWd = (new Date(Date.UTC(y, m, dim)).getUTCDay() + 6) % 7;
		return fmt(new Date(Date.UTC(y, m, dim - ((lastWd - weekday + 7) % 7))));
	}
	const firstWd = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7;
	const day = 1 + ((weekday - firstWd + 7) % 7) + (nth - 1) * 7;
	return day <= dim ? fmt(new Date(Date.UTC(y, m, day))) : null;
}

/**
 * Alle Termine zwischen `from` und `to` (inklusive), ab `start` und höchstens bis `until`. Ohne Regel nur `start`.
 * Begrenzt auf `max` Termine (Schutz bei großen Zeiträumen).
 */
export function occurrences(
	start: string,
	rule: Recurrence | null,
	until: string | null,
	from: string,
	to: string,
	max = 1000
): string[] {
	const end = until && until < to ? until : to;
	const lo = start > from ? start : from;
	if (lo > end) return [];
	if (!rule) return start >= from && start <= end ? [start] : [];
	const out: string[] = [];
	if (rule.kind === 'weekly') {
		const step = 7 * rule.interval;
		const s = parse(start).getTime();
		const offset = Math.ceil((parse(lo).getTime() - s) / 86_400_000 / step);
		for (let i = Math.max(0, offset); out.length < max; i++) {
			const d = fmt(new Date(s + i * step * 86_400_000));
			if (d > end) break;
			out.push(d);
		}
		return out;
	}
	const s = parse(lo);
	for (let y = s.getUTCFullYear(), m = s.getUTCMonth(); out.length < max; m++) {
		if (m > 11) {
			m = 0;
			y++;
		}
		if (`${y}-${String(m + 1).padStart(2, '0')}-01` > end) break;
		const d =
			rule.kind === 'monthly-day'
				? rule.day <= daysInMonth(y, m)
					? fmt(new Date(Date.UTC(y, m, rule.day)))
					: null
				: nthWeekday(y, m, rule.nth, rule.weekday);
		if (d && d >= lo && d <= end) out.push(d);
	}
	return out;
}

/** „alle 2 Wochen am Sonntag“, „jeden Monat am 1.“, „jeden 1. Sonntag im Monat“ */
export function describeRecurrence(start: string, rule: Recurrence | null): string {
	if (!rule) return 'einmalig';
	if (rule.kind === 'weekly') {
		const wd = WEEKDAYS[weekdayOf(start)];
		return rule.interval === 1 ? `jeden ${wd}` : `alle ${rule.interval} Wochen am ${wd}`;
	}
	if (rule.kind === 'monthly-day') return `jeden Monat am ${rule.day}.`;
	return `jeden ${NTH[String(rule.nth)]} ${WEEKDAYS[rule.weekday]} im Monat`;
}
