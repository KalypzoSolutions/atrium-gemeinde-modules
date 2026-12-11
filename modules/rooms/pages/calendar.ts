/** Reine Kalender-Hilfen der Belegung (Woche/Monat): Spalten für überlappende Termine, Ladefenster. */
import { addDays } from '$lib/sdk/dates';
import { mondayOf, toMinutes } from './helpers';

export interface Placed {
	/** Spalte 0 … cols-1 innerhalb der Überlappungsgruppe */
	col: number;
	/** Anzahl Spalten der Gruppe (Breite = 1 / cols) */
	cols: number;
}

/**
 * Verteilt Termine eines Tages auf Spalten wie in Outlook/Google: überlappende Termine stehen nebeneinander,
 * jede Gruppe zusammenhängender Überlappungen bekommt so viele Spalten, wie gleichzeitig nötig sind.
 * Ein Termin, der endet, wenn der nächste beginnt, überlappt nicht.
 */
export function layoutDay<T extends { key: string; startsAt: string; endsAt: string }>(
	items: readonly T[]
): Map<string, Placed> {
	const sorted = [...items]
		.map((i) => ({ key: i.key, start: toMinutes(i.startsAt), end: toMinutes(i.endsAt) }))
		.sort((a, b) => a.start - b.start || b.end - a.end);
	const out = new Map<string, Placed>();
	let group: { key: string; col: number }[] = [];
	let colEnds: number[] = [];
	let groupEnd = -1;
	const flush = () => {
		for (const g of group) out.set(g.key, { col: g.col, cols: colEnds.length });
		group = [];
		colEnds = [];
	};
	for (const it of sorted) {
		if (it.start >= groupEnd) flush();
		let col = colEnds.findIndex((end) => end <= it.start);
		if (col < 0) col = colEnds.push(it.end) - 1;
		else colEnds[col] = it.end;
		group.push({ key: it.key, col });
		groupEnd = Math.max(groupEnd, it.end);
	}
	flush();
	return out;
}

/**
 * Ladefenster für ein Datum: das Monatsraster (Montag vor dem Ersten, 6 Wochen). Es enthält jede Woche, die einen
 * Tag des Monats berührt – Woche, Tag und Monat eines Monats teilen sich so eine Anfrage.
 */
export function monthWindow(date: string): { key: string; from: string; to: string } {
	const month = date.slice(0, 7);
	const from = mondayOf(`${month}-01`);
	return { key: month, from, to: addDays(from, 41) };
}

/** Nachbarmonat `YYYY-MM` (delta ±n) als erster Tag `YYYY-MM-01` */
export function shiftMonthStart(date: string, delta: number): string {
	const y = Number(date.slice(0, 4));
	const m = Number(date.slice(5, 7)) - 1 + delta;
	const yy = y + Math.floor(m / 12);
	const mm = ((m % 12) + 12) % 12;
	return `${String(yy).padStart(4, '0')}-${String(mm + 1).padStart(2, '0')}-01`;
}

const berlinTime = new Intl.DateTimeFormat('de-DE', {
	timeZone: 'Europe/Berlin',
	hour: '2-digit',
	minute: '2-digit',
	hourCycle: 'h23'
});

/** Minuten seit Mitternacht in Europe/Berlin (für die Jetzt-Linie) */
export const nowMinutesBerlin = (now = new Date()) => toMinutes(berlinTime.format(now));
