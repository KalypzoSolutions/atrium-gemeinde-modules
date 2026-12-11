import { defineModule, type ModuleJob, manifestFromPackage } from '$lib/sdk/server';
import pkg from './atrium-module.json';
import { servicesDashboard } from './dashboard';
import { syncGrants } from './data';
import m0001 from './migrations/0001_init.sql?raw';
import { onUserDeleted, resetAreas, resetUsers, subjectExport } from './privacy';
import { HELPER_ROLE, PERM_MANAGE, PERM_VIEW } from './schemas';
import { serviceEndpoints } from './services.endpoints';

const syncGrantsJob: ModuleJob = {
	id: 'sync-grants',
	summary: 'Rolle „Küster & Lektoren“ an alle eingetragenen Personen verleihen',
	schedule: 'hourly',
	run: async () => `${await syncGrants()} Personen`
};

export default defineModule({
	package: pkg,
	manifest: {
		...manifestFromPackage(pkg),
		permissions: [PERM_VIEW, PERM_MANAGE],
		permissionDescriptions: {
			[PERM_VIEW]: 'Dienstplan ansehen und sich für die eigenen Dienste eintragen',
			[PERM_MANAGE]: 'Termine, Dienste und Personen des Dienstplans verwalten, andere eintragen'
		},
		// Personen im Dienstplan bekommen diese Rolle automatisch (Modul-Verleihung, `syncGrants`)
		defaultRoleGrants: { [HELPER_ROLE]: [PERM_VIEW] },
		navigation: [
			{
				label: 'Dienstplan',
				icon: 'calendar',
				path: '/modules/services',
				permission: PERM_VIEW,
				order: 16
			}
		]
	},
	migrations: [{ name: '0001_init', sql: m0001 }],
	dashboard: servicesDashboard,
	jobs: [syncGrantsJob],
	backup: {
		adminOnlyRestore: 'Personen im Dienstplan bekommen die Rolle „Küster & Lektoren“',
		afterRestoreJobs: ['sync-grants']
	},
	onEnable: async () => {
		await syncGrants();
	},
	resetAreas,
	resetUsers,
	onUserDeleted,
	subjectExport,
	endpoints: serviceEndpoints
});
