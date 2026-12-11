import { sql } from 'drizzle-orm';
import { defineModule, manifestFromPackage, moduleDb, rowsOf } from '$lib/sdk/server';
import pkg from './atrium-module.json';
import type { GroupsService } from './contract';
import { groupEndpoints } from './groups.endpoints';
import m0001 from './migrations/0001_init.sql?raw';
import { onUserDeleted, resetAreas, resetUsers, subjectExport } from './privacy';
import { MODULE_ID, PERM_MANAGE, PERM_VIEW } from './schemas';

const groupsService = {
	listGroups: async () =>
		moduleDb(MODULE_ID).transaction(async (tx) =>
			(await rowsOf(tx, sql`SELECT id, name, color, active FROM groups ORDER BY lower(name)`)).map(
				(r) => ({
					id: String(r.id),
					name: String(r.name),
					color: r.color == null ? null : String(r.color),
					active: r.active === true
				})
			)
		)
};

export default defineModule({
	package: pkg,
	manifest: {
		...manifestFromPackage(pkg),
		permissions: [PERM_VIEW, PERM_MANAGE],
		permissionDescriptions: {
			[PERM_VIEW]:
				'Gruppen mit Treffzeit, Kontakt und Leitung ansehen; Leitungen pflegen zusätzlich ihre Gruppe',
			[PERM_MANAGE]: 'Alle Gruppen anlegen, ändern und löschen, Leitungen bestimmen'
		},
		defaultRoleGrants: { Mitglied: [PERM_VIEW] },
		navigation: [
			{ label: 'Gruppen', icon: 'users', path: '/modules/groups', permission: PERM_VIEW, order: 60 }
		]
	},
	migrations: [{ name: '0001_init', sql: m0001 }],
	resetAreas,
	resetUsers,
	onUserDeleted,
	subjectExport,
	provides: groupsService satisfies GroupsService,
	endpoints: groupEndpoints
});
