/**
 * Datenschutz und Wartung:
 * - `onUserDeleted`: Leitung des gelöschten Kontos entfällt (Gruppen und Mitgliederlisten sind Gemeindedaten und bleiben).
 * - `resetAreas`/`resetUsers`: Admin-Reset; Leitungen verweisen auf Konten und werden beim Benutzer-Reset entfernt.
 * - `subjectExport`: Gruppen, die die Person leitet. Einträge der Mitgliederliste haben keinen Kontobezug.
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
	await tx.execute(sql`DELETE FROM group_leaders WHERE user_id = ${userId}`);
};

export const resetAreas: ResetArea[] = [
	{
		id: 'all',
		label: 'Gruppen',
		description:
			'Löscht alle Gruppen samt Leitung und Mitgliederlisten. Die Raumplanung behält ihre Kopien der Gruppen.',
		tables: ['group_members', 'group_leaders', 'groups'],
		rebuild: true
	}
];

export const resetUsers: ModuleDefinition['resetUsers'] = async (tx, keepUserId) => {
	await tx.execute(sql`DELETE FROM group_leaders WHERE user_id <> ${keepUserId}`);
};

async function run({ userId }: DataSubject): Promise<Record<string, unknown> | null> {
	if (!userId) return null;
	const rows = await moduleDb(MODULE_ID).transaction((tx) =>
		rowsOf(
			tx,
			sql`SELECT g.id, g.name FROM group_leaders l JOIN groups g ON g.id = l.group_id
				WHERE l.user_id = ${userId} ORDER BY lower(g.name)`
		)
	);
	if (!rows.length) return null;
	return { leads: rows.map((r) => ({ id: String(r.id), name: String(r.name) })) };
}

export const subjectExport: ModuleSubjectExport = { run };
