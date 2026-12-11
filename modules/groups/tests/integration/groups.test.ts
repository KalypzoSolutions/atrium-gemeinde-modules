import { beforeAll, describe, expect, it } from 'bun:test';
import type { RequestContext } from '$lib/sdk/types';
import type { GroupsService } from '$modules/groups/contract';
import groupsModule from '$modules/groups/module';
import type { GroupInfo, GroupMember, GroupsList } from '$modules/groups/schemas';
import {
	adminContext,
	apiCall,
	contextForEmail,
	createApiKey,
	createRole,
	createUser,
	deleteUser,
	disableModule,
	enableModule,
	registerCoreApi,
	registerModule,
	syncModules,
	useTestDatabase
} from '$testing';

const B = '/modules/groups';
const keys: Record<string, string> = {};
let admin: RequestContext;
let leaderId: string;
let groupId: string;

const call = <T>(who: string, method: string, path: string, json?: unknown) =>
	apiCall<T>(keys[who]!, method, `${B}${path}`, json);

async function ok<T>(who: string, method: string, path: string, json?: unknown) {
	const r = await call<T>(who, method, path, json);
	expect(r.status, JSON.stringify(r.body)).toBe(method === 'POST' ? 201 : 200);
	return r.body.data as T;
}

async function userWithKey(name: string, permissions: string[]): Promise<string> {
	const role = await createRole(admin, {
		name: `Rolle ${name}`,
		permissions: [...permissions, 'core.api.manage']
	});
	const email = `${name}@example.test`;
	const id = await createUser(admin, {
		name,
		email,
		password: 'correct-horse-battery',
		roleIds: [role]
	});
	keys[name] = (
		await createApiKey(await contextForEmail(email), { name, scopes: permissions })
	).key;
	return id;
}

beforeAll(async () => {
	await useTestDatabase();
	registerCoreApi();
	registerModule(groupsModule);
	await syncModules();
	admin = await adminContext('admin@example.test', 'correct-horse-battery');
	await enableModule(admin, 'groups');
	admin = await contextForEmail('admin@example.test');
	keys.admin = (
		await createApiKey(admin, {
			name: 'admin',
			scopes: ['groups.group.view', 'groups.group.manage']
		})
	).key;
	leaderId = await userWithKey('leiterin', ['groups.group.view']);
	await userWithKey('gast', ['groups.group.view']);
});

describe('Gruppen', () => {
	it('legt eine Gruppe an und bestimmt die Leitung', async () => {
		const g = await ok<GroupInfo>('admin', 'POST', '/groups', {
			name: 'Kirchenchor',
			color: '#2563eb',
			meeting: 'donnerstags 19:30',
			contactEmail: ''
		});
		groupId = g.id;
		expect(g.contactEmail).toBeNull();
		const withLeader = await ok<GroupInfo>('admin', 'PUT', `/groups/${groupId}/leaders`, {
			userIds: [leaderId]
		});
		expect(withLeader.leaders.map((l) => l.name)).toEqual(['leiterin']);
		const dup = await call('admin', 'POST', '/groups', { name: 'kirchenchor' });
		expect(dup.status).toBe(409);
	});

	it('Leitung pflegt Mitgliederliste, andere sehen sie nicht', async () => {
		const m = await ok<GroupMember>('leiterin', 'POST', `/groups/${groupId}/members`, {
			name: 'Anna Alt',
			phone: '0421 123'
		});
		expect(m.email).toBeNull();
		const list = await ok<GroupMember[]>('leiterin', 'GET', `/groups/${groupId}/members`);
		expect(list.map((x) => x.name)).toEqual(['Anna Alt']);

		expect((await call('gast', 'GET', `/groups/${groupId}/members`)).status).toBe(403);
		expect((await call('gast', 'PUT', `/groups/${groupId}`, { name: 'X' })).status).toBe(403);
		expect((await call('leiterin', 'DELETE', `/groups/${groupId}`)).status).toBe(403);
		expect(
			(await call('leiterin', 'PUT', `/groups/${groupId}/leaders`, { userIds: [] })).status
		).toBe(403);

		const gastView = await ok<GroupsList>('gast', 'GET', '/groups');
		expect(gastView.canManage).toBe(false);
		expect(gastView.groups[0]?.canEdit).toBe(false);
		expect(gastView.groups[0]?.memberCount).toBe(1);
	});

	it('Leitung ändert die Texte ihrer Gruppe', async () => {
		const g = await ok<GroupInfo>('leiterin', 'PUT', `/groups/${groupId}`, {
			name: 'Kirchenchor',
			color: '#2563eb',
			meeting: 'donnerstags 20:00'
		});
		expect(g.meeting).toBe('donnerstags 20:00');
	});

	it('Dienst für die Raumplanung liefert Name und Farbe', async () => {
		const list = await (groupsModule.provides as GroupsService).listGroups(admin);
		expect(list).toEqual([{ id: groupId, name: 'Kirchenchor', color: '#2563eb', active: true }]);
	});

	it('gelöschtes Konto verliert die Leitung', async () => {
		await deleteUser(admin, leaderId);
		const view = await ok<GroupsList>('admin', 'GET', '/groups');
		expect(view.groups[0]?.leaders).toEqual([]);
	});

	it('Modul aus → 404', async () => {
		await disableModule(admin, 'groups');
		expect((await call('admin', 'GET', '/groups')).status).toBe(404);
		await enableModule(admin, 'groups');
	});
});
