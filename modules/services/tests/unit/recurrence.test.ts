import { describe, expect, it } from 'bun:test';
import { describeRecurrence, nthOfMonth, occurrences } from '$modules/services/recurrence';

// 2026-12-06 ist ein Sonntag
describe('occurrences', () => {
	it('einmalig nur im Zeitraum', () => {
		expect(occurrences('2026-12-06', null, null, '2026-12-01', '2026-12-31')).toEqual([
			'2026-12-06'
		]);
		expect(occurrences('2026-12-06', null, null, '2027-01-01', '2027-01-31')).toEqual([]);
	});

	it('wöchentlich, alle 2 und 3 Wochen – auch mitten im Zeitraum begonnen', () => {
		const w = { kind: 'weekly', interval: 1 } as const;
		expect(occurrences('2026-12-06', w, null, '2026-12-01', '2026-12-31')).toEqual([
			'2026-12-06',
			'2026-12-13',
			'2026-12-20',
			'2026-12-27'
		]);
		const two = { kind: 'weekly', interval: 2 } as const;
		// Zeitraum beginnt zwischen zwei Terminen: Rhythmus bleibt am Start ausgerichtet
		expect(occurrences('2026-12-06', two, null, '2026-12-14', '2027-01-10')).toEqual([
			'2026-12-20',
			'2027-01-03'
		]);
		const three = { kind: 'weekly', interval: 3 } as const;
		expect(occurrences('2026-12-06', three, '2027-01-17', '2026-12-01', '2027-03-01')).toEqual([
			'2026-12-06',
			'2026-12-27',
			'2027-01-17'
		]);
	});

	it('monatlich am Tag – fehlende Tage entfallen', () => {
		const r = { kind: 'monthly-day', day: 31 } as const;
		expect(occurrences('2027-01-31', r, null, '2027-01-01', '2027-05-31')).toEqual([
			'2027-01-31',
			'2027-03-31',
			'2027-05-31'
		]);
		const first = { kind: 'monthly-day', day: 1 } as const;
		expect(occurrences('2026-12-01', first, null, '2026-12-15', '2027-02-15')).toEqual([
			'2027-01-01',
			'2027-02-01'
		]);
	});

	it('monatlich am n-ten bzw. letzten Wochentag', () => {
		const firstSunday = { kind: 'monthly-weekday', nth: 1, weekday: 6 } as const;
		expect(occurrences('2026-12-06', firstSunday, null, '2026-12-01', '2027-03-31')).toEqual([
			'2026-12-06',
			'2027-01-03',
			'2027-02-07',
			'2027-03-07'
		]);
		const lastFriday = { kind: 'monthly-weekday', nth: -1, weekday: 4 } as const;
		expect(occurrences('2026-12-01', lastFriday, null, '2026-12-01', '2027-02-28')).toEqual([
			'2026-12-25',
			'2027-01-29',
			'2027-02-26'
		]);
		const fifthSunday = { kind: 'monthly-weekday', nth: 5, weekday: 6 } as const;
		// Nur Monate mit fünf Sonntagen
		expect(occurrences('2027-01-01', fifthSunday, null, '2027-01-01', '2027-03-31')).toEqual([
			'2027-01-31'
		]);
	});

	it('Grenze max', () => {
		const w = { kind: 'weekly', interval: 1 } as const;
		expect(occurrences('2026-01-04', w, null, '2026-01-01', '2030-01-01', 5)).toHaveLength(5);
	});
});

describe('Hilfen', () => {
	it('nthOfMonth', () => {
		expect(nthOfMonth('2026-12-06')).toEqual({ nth: 1, last: false });
		expect(nthOfMonth('2026-12-27')).toEqual({ nth: 4, last: true });
	});
	it('describeRecurrence', () => {
		expect(describeRecurrence('2026-12-06', { kind: 'weekly', interval: 2 })).toBe(
			'alle 2 Wochen am Sonntag'
		);
		expect(describeRecurrence('2026-12-06', { kind: 'monthly-weekday', nth: 1, weekday: 6 })).toBe(
			'jeden 1. Sonntag im Monat'
		);
		expect(describeRecurrence('2026-12-01', { kind: 'monthly-day', day: 1 })).toBe(
			'jeden Monat am 1.'
		);
	});
});
