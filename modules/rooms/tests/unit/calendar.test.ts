import { describe, expect, it } from 'bun:test';
import {
	layoutDay,
	monthWindow,
	nowMinutesBerlin,
	shiftMonthStart
} from '$modules/rooms/pages/calendar';

const occ = (key: string, startsAt: string, endsAt: string) => ({ key, startsAt, endsAt });

describe('Kalender: Spalten für überlappende Termine', () => {
	it('ohne Überlappung volle Breite', () => {
		const m = layoutDay([occ('a', '09:00', '10:00'), occ('b', '10:00', '11:00')]);
		expect(m.get('a')).toEqual({ col: 0, cols: 1 });
		expect(m.get('b')).toEqual({ col: 0, cols: 1 });
	});

	it('zwei gleichzeitige Termine nebeneinander', () => {
		const m = layoutDay([occ('a', '09:00', '11:00'), occ('b', '10:00', '12:00')]);
		expect(m.get('a')).toEqual({ col: 0, cols: 2 });
		expect(m.get('b')).toEqual({ col: 1, cols: 2 });
	});

	it('freie Spalte wird wiederverwendet, Gruppe behält ihre Breite', () => {
		// a 9–12 läuft lang; b 9–10 und c 10–11 teilen sich Spalte 1 → 2 Spalten
		const m = layoutDay([
			occ('c', '10:00', '11:00'),
			occ('a', '09:00', '12:00'),
			occ('b', '09:00', '10:00')
		]);
		expect(m.get('a')).toEqual({ col: 0, cols: 2 });
		expect(m.get('b')).toEqual({ col: 1, cols: 2 });
		expect(m.get('c')).toEqual({ col: 1, cols: 2 });
	});

	it('drei gleichzeitig, danach neue Gruppe', () => {
		const m = layoutDay([
			occ('a', '18:00', '20:00'),
			occ('b', '18:30', '19:30'),
			occ('c', '19:00', '21:00'),
			occ('d', '21:00', '22:00')
		]);
		expect([m.get('a'), m.get('b'), m.get('c')].map((p) => p?.cols)).toEqual([3, 3, 3]);
		expect(new Set([m.get('a')?.col, m.get('b')?.col, m.get('c')?.col]).size).toBe(3);
		expect(m.get('d')).toEqual({ col: 0, cols: 1 });
	});

	it('leere Liste', () => {
		expect(layoutDay([]).size).toBe(0);
	});
});

describe('Kalender: Ladefenster', () => {
	it('Monatsraster ab Montag vor dem Ersten, 6 Wochen', () => {
		// 1.12.2026 ist ein Dienstag → ab Mo 30.11., bis So 10.01.2027
		expect(monthWindow('2026-12-16')).toEqual({
			key: '2026-12',
			from: '2026-11-30',
			to: '2027-01-10'
		});
	});

	it('enthält jede Woche mit einem Tag des Monats', () => {
		// Woche 28.12.–3.1. gehört zum Dezember-Raster
		const w = monthWindow('2026-12-31');
		expect(w.from <= '2026-12-28' && w.to >= '2027-01-03').toBe(true);
	});

	it('Nachbarmonate über den Jahreswechsel', () => {
		expect(shiftMonthStart('2026-12-16', 1)).toBe('2027-01-01');
		expect(shiftMonthStart('2026-01-05', -1)).toBe('2025-12-01');
		expect(shiftMonthStart('2026-05-31', 0)).toBe('2026-05-01');
	});

	it('Jetzt in Berlin (Winterzeit UTC+1)', () => {
		expect(nowMinutesBerlin(new Date('2026-12-11T17:30:00Z'))).toBe(18 * 60 + 30);
	});
});
