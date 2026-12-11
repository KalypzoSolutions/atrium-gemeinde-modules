import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { setTodayForTests } from '$lib/sdk/dates';
import type { RequestContext } from '$lib/sdk/types';
import servicesModule from '$modules/services/module';
import type { Appointment, Duty, Helper, Plan } from '$modules/services/schemas';
import {
	adminContext,
	apiCall,
	contextForEmail,
	createApiKey,
	createRole,
	createUser,
	deleteUser,
	enableModule,
	registerCoreApi,
	registerModule,
	syncModules,
	useTestDatabase
} from '$testing';

const B = '/modules/services';
// Mittwoch; der erste Sonntag im Januar 2027 ist der 3.
const TODAY = '2026-12-09';
const keys: Record<string, string> = {};
const ids: Record<string, string> = {};
let admin: RequestContext;
let küster: Duty;
let lektor: Duty;
let sundayId: string;

const call = <T>(who: string, method: string, path: string, json?: unknown) =>
	apiCall<T>(keys[who]!, method, `${B}${path}`, json);

async function ok<T>(who: string, method: string, path: string, json?: unknown) {
	const r = await call<T>(who, method, path, json);
	expect(r.status, JSON.stringify(r.body)).toBe(method === 'POST' ? 201 : 200);
	return r.body.data as T;
}

/** Konto ohne Modulrechte, nur API-Keys anlegen; Rechte kommen über die Rolle „Küster & Lektoren“ */
async function person(name: string): Promise<void> {
	const role = await createRole(admin, { name: `Konto ${name}`, permissions: ['core.api.manage'] });
	ids[name] = await createUser(admin, {
		name,
		email: `${name}@example.test`,
		password: 'correct-horse-battery',
		roleIds: [role]
	});
}

async function keyFor(name: string) {
	keys[name] = (
		await createApiKey(await contextForEmail(`${name}@example.test`), {
			name,
			scopes: ['services.plan.view']
		})
	).key;
}

const plan = (from = '2026-12-13', to = '2026-12-13') =>
	ok<Plan>('admin', 'GET', `/plan?from=${from}&to=${to}`);

beforeAll(async () => {
	setTodayForTests(TODAY);
	await useTestDatabase();
	registerCoreApi();
	registerModule(servicesModule);
	await syncModules();
	admin = await adminContext('admin@example.test', 'correct-horse-battery');
	await enableModule(admin, 'services');
	admin = await contextForEmail('admin@example.test');
	keys.admin = (
		await createApiKey(admin, {
			name: 'admin',
			scopes: ['services.plan.view', 'services.plan.manage']
		})
	).key;
	for (const n of ['anna', 'bernd', 'clara']) await person(n);
});

afterAll(() => setTodayForTests(null));

describe('Dienstplan', () => {
	it('bringt Küster und Lektor mit', async () => {
		const p = await plan();
		[küster, lektor] = p.duties as [Duty, Duty];
		expect(p.duties.map((d) => d.name)).toEqual(['Küster', 'Lektor']);
	});

	it('Personen eintragen vergibt die Rolle und damit den Zugang', async () => {
		// ohne Rolle fehlt das Recht: nicht einmal ein API-Key mit diesem Scope lässt sich anlegen
		await expect(keyFor('anna')).rejects.toThrow();
		await ok<Helper>('admin', 'PUT', `/helpers/${ids.anna}`, { dutyIds: [küster.id, lektor.id] });
		await ok<Helper>('admin', 'PUT', `/helpers/${ids.bernd}`, { dutyIds: [lektor.id] });
		await ok<Helper>('admin', 'PUT', `/helpers/${ids.clara}`, { dutyIds: [lektor.id] });
		for (const n of ['anna', 'bernd', 'clara']) await keyFor(n);
		const p = await ok<Plan>('anna', 'GET', '/plan?from=2026-12-13&to=2026-12-13');
		expect(p.myDutyIds.sort()).toEqual([küster.id, lektor.id].sort());
		expect(p.canManage).toBe(false);
		const helpers = await ok<Helper[]>('admin', 'GET', '/helpers');
		expect(helpers.map((h) => h.name)).toEqual(['anna', 'bernd', 'clara']);
	});

	it('legt wöchentliche und monatliche Termine an', async () => {
		const sunday = await ok<Appointment>('admin', 'POST', '/appointments', {
			title: 'Gottesdienst',
			place: 'Kirche',
			startsOn: '2026-12-06',
			startsAt: '10:00',
			endsAt: '11:00',
			recurrence: { kind: 'weekly', interval: 1 },
			duties: [
				{ dutyId: küster.id, needed: 1 },
				{ dutyId: lektor.id, needed: 1 }
			]
		});
		sundayId = sunday.id;
		await ok<Appointment>('admin', 'POST', '/appointments', {
			title: 'Familiengottesdienst',
			startsOn: '2027-01-03',
			startsAt: '11:00',
			recurrence: { kind: 'monthly-weekday', nth: 1, weekday: 6 },
			duties: [{ dutyId: lektor.id, needed: 2 }]
		});
		const p = await plan('2026-12-01', '2027-01-31');
		const titles = p.rows.map((r) => `${r.date} ${r.title}`);
		expect(titles).toContain('2027-01-03 Familiengottesdienst');
		expect(titles.filter((t) => t.endsWith(' Gottesdienst'))).toHaveLength(9);
		const bad = await call('admin', 'POST', '/appointments', {
			title: 'X',
			startsOn: '2026-12-06',
			startsAt: '10:00',
			endsAt: '09:00',
			duties: [{ dutyId: lektor.id, needed: 1 }]
		});
		expect(bad.status).toBe(422);
	});

	it('mehrere tragen sich ein: zweite Person ist Ersatz und rückt nach', async () => {
		const slot = { appointmentId: sundayId, date: '2026-12-13', dutyId: lektor.id };
		const first = await ok<{ id: string }>('bernd', 'POST', '/signups', slot);
		await ok('clara', 'POST', '/signups', slot);
		expect((await call('clara', 'POST', '/signups', slot)).status).toBe(409);

		let s = (await plan()).rows[0]!.slots.find((x) => x.dutyId === lektor.id)!;
		expect(s.people.map((p) => [p.name, p.backup])).toEqual([
			['bernd', false],
			['clara', true]
		]);

		// fremde Eintragung: nicht sichtbar zu löschen
		expect((await call('clara', 'DELETE', `/signups/${first.id}`)).status).toBe(404);
		await ok('bernd', 'DELETE', `/signups/${first.id}`);
		s = (await plan()).rows[0]!.slots.find((x) => x.dutyId === lektor.id)!;
		expect(s.people.map((p) => [p.name, p.backup])).toEqual([['clara', false]]);
	});

	it('nur für eigene Dienste, nur eigene Person, keine Vergangenheit', async () => {
		const küsterSlot = { appointmentId: sundayId, date: '2026-12-13', dutyId: küster.id };
		expect((await call('bernd', 'POST', '/signups', küsterSlot)).status).toBe(403);
		expect(
			(await call('bernd', 'POST', '/signups', { ...küsterSlot, userId: ids.anna })).status
		).toBe(403);
		expect(
			(
				await call('anna', 'POST', '/signups', {
					...küsterSlot,
					date: '2026-12-06'
				})
			).status
		).toBe(409);
		// kein Termin an diesem Tag
		expect(
			(await call('anna', 'POST', '/signups', { ...küsterSlot, date: '2026-12-14' })).status
		).toBe(404);
		// Verwaltung trägt andere ein
		await ok('admin', 'POST', '/signups', { ...küsterSlot, userId: ids.anna });
	});

	it('abgesagter Termin nimmt keine Eintragungen an', async () => {
		await ok('admin', 'POST', `/appointments/${sundayId}/cancel`, {
			date: '2026-12-20',
			cancelled: true
		});
		const r = await call('bernd', 'POST', '/signups', {
			appointmentId: sundayId,
			date: '2026-12-20',
			dutyId: lektor.id
		});
		expect(r.status).toBe(409);
		expect((await plan('2026-12-20', '2026-12-20')).rows[0]?.cancelled).toBe(true);
	});

	it('Termin ändern entfernt Eintragungen an entfallenen Diensten', async () => {
		const r = await ok<{ removedSignups: number }>('admin', 'PUT', `/appointments/${sundayId}`, {
			title: 'Gottesdienst',
			startsOn: '2026-12-06',
			startsAt: '10:00',
			recurrence: { kind: 'weekly', interval: 1 },
			duties: [{ dutyId: lektor.id, needed: 1 }]
		});
		expect(r.removedSignups).toBe(1);
	});

	it('Verwaltung bleibt der Verwaltung', async () => {
		expect((await call('anna', 'GET', '/appointments')).status).toBe(403);
		expect((await call('anna', 'PUT', `/helpers/${ids.anna}`, { dutyIds: [] })).status).toBe(403);
	});

	it('Dienst entziehen gibt künftige Eintragungen frei, Ersatz rückt nach', async () => {
		const slot = { appointmentId: sundayId, date: '2026-12-27', dutyId: lektor.id };
		await ok('bernd', 'POST', '/signups', slot);
		await ok('clara', 'POST', '/signups', slot);
		await ok('admin', 'PUT', `/helpers/${ids.bernd}`, { dutyIds: [küster.id] });
		const s = (await plan('2026-12-27', '2026-12-27')).rows[0]!.slots.find(
			(x) => x.dutyId === lektor.id
		)!;
		expect(s.people.map((p) => [p.name, p.backup])).toEqual([['clara', false]]);
		await ok('admin', 'PUT', `/helpers/${ids.bernd}`, { dutyIds: [lektor.id] });
	});

	it('deaktiviertes Konto lässt sich austragen', async () => {
		await person('dora');
		await ok('admin', 'PUT', `/helpers/${ids.dora}`, { dutyIds: [küster.id] });
		const users = (
			await createApiKey(admin, {
				name: 'users',
				scopes: ['core.users.view', 'core.users.edit', 'core.api.manage', 'services.plan.view']
			})
		).key;
		const r = await apiCall(users, 'PATCH', `/users/${ids.dora}`, { active: false });
		expect(r.status, JSON.stringify(r.body)).toBe(200);
		expect(
			(await call('admin', 'PUT', `/helpers/${ids.dora}`, { dutyIds: [küster.id] })).status
		).toBe(404);
		await ok('admin', 'PUT', `/helpers/${ids.dora}`, { dutyIds: [] });
		expect(
			(await ok<Helper[]>('admin', 'GET', '/helpers')).some((h) => h.userId === ids.dora)
		).toBe(false);
	});

	it('Austragen nimmt die Rolle wieder weg, Konto löschen räumt auf', async () => {
		await ok('admin', 'PUT', `/helpers/${ids.anna}`, { dutyIds: [] });
		expect((await call('anna', 'GET', '/plan?from=2026-12-13&to=2026-12-13')).status).toBe(403);
		await deleteUser(admin, ids.clara!);
		const s = (await plan()).rows[0]!.slots.find((x) => x.dutyId === lektor.id)!;
		expect(s.people).toEqual([]);
		const helpers = await ok<Helper[]>('admin', 'GET', '/helpers');
		expect(helpers.map((h) => h.name)).toEqual(['bernd']);
	});
});
