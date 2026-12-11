/**
 * Datenschutz und Wartung:
 * - `onUserDeleted`: Dienst-Zuordnungen und eigene Eintragungen der Person werden gelöscht (persönliche Angaben „ich habe
 *   Zeit“); Termine bleiben, `created_by` wird `NULL`. Die Rollen-Verleihung entfällt mit dem Konto.
 * - `resetAreas`/`resetUsers`: Admin-Reset.
 * - `subjectExport`: Dienste und Eintragungen der Person.
 */
import { sql } from 'drizzle-orm';
import {
	type DataSubject,
	type ModuleDefinition,
	type ModuleSubjectExport,
	moduleDb,
	type ResetArea,
	rowsOf
} from '$lib/sdk/server';
import { MODULE_ID } from './schemas';

export const onUserDeleted: ModuleDefinition['onUserDeleted'] = async (tx, { userId }) => {
	await tx.execute(sql`DELETE FROM helpers WHERE user_id = ${userId}`);
	await tx.execute(sql`DELETE FROM signups WHERE user_id = ${userId}`);
	await tx.execute(sql`UPDATE signups SET created_by = NULL WHERE created_by = ${userId}`);
	await tx.execute(sql`UPDATE appointments SET created_by = NULL WHERE created_by = ${userId}`);
};

export const resetAreas: ResetArea[] = [
	{
		id: 'signups',
		label: 'Eintragungen im Dienstplan',
		description: 'Löscht alle Eintragungen. Termine, Dienste und Personen bleiben.',
		tables: ['signups']
	},
	{
		id: 'all',
		label: 'Dienstplan',
		description: 'Löscht Termine, Dienste, Personen und Eintragungen.',
		tables: ['signups', 'cancellations', 'appointment_duties', 'appointments', 'helpers', 'duties'],
		implies: [{ area: 'services:signups', reason: 'Eintragungen gehören zu Terminen' }],
		rebuild: true
	}
];

export const resetUsers: ModuleDefinition['resetUsers'] = async (tx, keepUserId) => {
	await tx.execute(sql`DELETE FROM helpers WHERE user_id <> ${keepUserId}`);
	await tx.execute(sql`DELETE FROM signups WHERE user_id <> ${keepUserId}`);
	await tx.execute(
		sql`UPDATE appointments SET created_by = ${keepUserId}
			WHERE created_by IS NOT NULL AND created_by <> ${keepUserId}`
	);
	await tx.execute(
		sql`UPDATE signups SET created_by = ${keepUserId}
			WHERE created_by IS NOT NULL AND created_by <> ${keepUserId}`
	);
};

async function run({ userId }: DataSubject): Promise<Record<string, unknown> | null> {
	if (!userId) return null;
	const data = await moduleDb(MODULE_ID).transaction(async (tx) => ({
		duties: await rowsOf(
			tx,
			sql`SELECT d.name FROM helpers h JOIN duties d ON d.id = h.duty_id WHERE h.user_id = ${userId}`
		),
		signups: await rowsOf(
			tx,
			sql`SELECT a.title, to_char(s.date, 'YYYY-MM-DD') AS date, d.name AS duty, s.created_at
				FROM signups s JOIN appointments a ON a.id = s.appointment_id JOIN duties d ON d.id = s.duty_id
				WHERE s.user_id = ${userId} ORDER BY s.date`
		)
	}));
	if (!data.duties.length && !data.signups.length) return null;
	return {
		duties: data.duties.map((r) => String(r.name)),
		signups: data.signups.map((r) => ({
			title: String(r.title),
			date: String(r.date),
			duty: String(r.duty)
		}))
	};
}

export const subjectExport: ModuleSubjectExport = { run };
