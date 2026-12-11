import { beforeAll, describe, expect, it } from 'bun:test';
import type { RequestContext } from '$lib/sdk/types';
import groupsModule from '$modules/groups/module';
import type { GroupInfo } from '$modules/groups/schemas';
import roomsModule from '$modules/rooms/module';
import { syncParishGroups } from '$modules/rooms/parish-groups';
import type { Group } from '$modules/rooms/schemas';
import {
	adminContext,
	apiCall,
	contextForEmail,
	createApiKey,
	disableModule,
	enableModule,
	registerCoreApi,
	registerModule,
	syncModules,
	useTestDatabase
} from '$testing';

let admin: RequestContext;
let key: string;

const ok = async <T>(method: string, path: string, json?: unknown) => {
	const r = await apiCall<T>(key, method, path, json);
	expect(r.status, JSON.stringify(r.body)).toBe(method === 'POST' ? 201 : 200);
	return r.body.data as T;
};
const roomGroups = async () => {
	await syncParishGroups(admin, true);
	return ok<Group[]>('GET', '/modules/rooms/groups');
};

beforeAll(async () => {
	await useTestDatabase();
	registerCoreApi();
	registerModule(roomsModule);
	registerModule(groupsModule);
	await syncModules();
	admin = await adminContext('admin@example.test', 'correct-horse-battery');
	await enableModule(admin, 'rooms');
	await enableModule(admin, 'groups');
	admin = await contextForEmail('admin@example.test');
	key = (
		await createApiKey(admin, {
			name: 'admin',
			scopes: [
				'rooms.booking.view',
				'rooms.room.manage',
				'groups.group.view',
				'groups.group.manage'
			]
		})
	).key;
});

describe('Raumplanung nutzt die Gruppen der Gemeinde', () => {
	let chorId: string;
	let localChorId: string;

	it('übernimmt eine eigene Gruppe gleichen Namens samt Vorrang', async () => {
		localChorId = (
			await ok<Group>('POST', '/modules/rooms/groups', { name: 'Kirchenchor', priority: 4 })
		).id;
		chorId = (
			await ok<GroupInfo>('POST', '/modules/groups/groups', {
				name: 'Kirchenchor',
				color: '#7c3aed'
			})
		).id;
		await ok<GroupInfo>('POST', '/modules/groups/groups', { name: 'Jugend', color: '#059669' });
		const list = await roomGroups();
		const chor = list.find((g) => g.name === 'Kirchenchor')!;
		expect(chor.id).toBe(chorId);
		expect(chor.color).toBe('#7c3aed');
		expect(chor.priority).toBe(4);
		expect(chor.external).toBe(true);
		expect(list.some((g) => g.id === localChorId)).toBe(false);
		expect(list.find((g) => g.name === 'Jugend')?.external).toBe(true);
	});

	it('Name und Farbe kommen aus „Gruppen“, Vorrang bleibt änderbar, Löschen nur dort', async () => {
		await ok('PUT', `/modules/groups/groups/${chorId}`, { name: 'Chor', color: '#111111' });
		await ok('PUT', `/modules/rooms/groups/${chorId}`, { name: 'Egal', color: null, priority: 2 });
		const chor = (await roomGroups()).find((g) => g.id === chorId)!;
		expect([chor.name, chor.color, chor.priority]).toEqual(['Chor', '#111111', 2]);
		expect((await apiCall(key, 'DELETE', `/modules/rooms/groups/${chorId}`)).status).toBe(409);
	});

	it('übernimmt auch Gruppen mit 80 Zeichen langem Namen', async () => {
		const name = 'L'.repeat(80);
		await ok<Group>('POST', '/modules/rooms/groups', { name, priority: 2 });
		const id = (await ok<GroupInfo>('POST', '/modules/groups/groups', { name })).id;
		const g = (await roomGroups()).find((x) => x.name === name)!;
		expect([g.id, g.external, g.priority]).toEqual([id, true, 2]);
	});

	it('gelöschte Gruppe oder Modul aus → wieder eigene Gruppe', async () => {
		await ok('DELETE', `/modules/groups/groups/${chorId}`);
		expect((await roomGroups()).find((g) => g.id === chorId)?.external).toBe(false);
		await disableModule(admin, 'groups');
		expect((await roomGroups()).every((g) => !g.external)).toBe(true);
	});
});
