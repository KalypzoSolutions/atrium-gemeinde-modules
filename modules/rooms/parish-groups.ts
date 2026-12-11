/**
 * Gruppen aus dem Modul „Gruppen“ (`groups`, optional). Ist es aktiv, übernimmt die Raumplanung dessen Gruppen in
 * ihre Tabelle `groups` (gleiche ID, `external = true`): Name und Farbe kommen von dort, der Vorrang bleibt hier
 * einstellbar. Eine eigene Gruppe gleichen Namens wird dabei mit ihren Buchungen übernommen. Gruppen, die es dort nicht
 * mehr gibt, werden wieder zu eigenen Gruppen (Buchungen behalten ihre Gruppe).
 *
 * Abgleich bei Bedarf (Gruppenliste, Belegungsplan), höchstens alle `SYNC_MS`; außerhalb jeder Transaktion aufrufen.
 */
import { sql } from 'drizzle-orm';
import { bestEffort, core, moduleDb, num, rowsOf } from '$lib/sdk/server';
import type { RequestContext } from '$lib/sdk/types';
import { MODULE_ID } from './schemas';

/** Spiegel von `GroupsService` aus `modules/groups/contract.ts` (nur strukturell) */
interface GroupsService {
	listGroups(
		ctx: RequestContext
	): Promise<{ id: string; name: string; color: string | null; active: boolean }[]>;
}

const SYNC_MS = 30_000;
let lastSync = 0;

/** Für Tests: nächsten Aufruf sofort abgleichen */
export function resetParishGroupSyncForTests(): void {
	lastSync = 0;
}

export async function syncParishGroups(ctx: RequestContext, force = false): Promise<void> {
	if (!force && Date.now() - lastSync < SYNC_MS) return;
	lastSync = Date.now();
	// ein fehlgeschlagener Abgleich darf Belegungsplan und Gruppenliste nicht blockieren
	await bestEffort('rooms: Gruppen aus „Gruppen“ übernehmen', () => syncNow(ctx));
}

async function syncNow(ctx: RequestContext): Promise<void> {
	const service = await core.modules.useOptional<GroupsService>('groups', MODULE_ID);
	const list = service ? await service.listGroups(ctx) : [];
	await moduleDb(MODULE_ID).transaction(async (tx) => {
		await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('rooms:groups'))`);
		const ids = list.map((g) => g.id);
		// nicht mehr vorhanden (oder Modul aus) → wieder eigene Gruppe
		const orphans = await rowsOf(tx, sql`SELECT id FROM groups WHERE external`);
		for (const o of orphans) {
			if (!ids.includes(String(o.id))) {
				await tx.execute(sql`UPDATE groups SET external = false WHERE id = ${String(o.id)}`);
			}
		}
		for (const g of list) {
			const [clash] = await rowsOf(
				tx,
				sql`SELECT id, external FROM groups WHERE lower(name) = lower(${g.name}) AND id <> ${g.id}`
			);
			if (clash?.external) continue; // Namenstausch zweier Gruppen: beim nächsten Abgleich
			const [own] = await rowsOf(tx, sql`SELECT id FROM groups WHERE id = ${g.id}`);
			if (clash) {
				// eigene Gruppe gleichen Namens übernehmen: Buchungen umhängen, Vorrang behalten
				const cid = String(clash.id);
				if (own) {
					await tx.execute(sql`UPDATE bookings SET group_id = ${g.id} WHERE group_id = ${cid}`);
					await tx.execute(sql`DELETE FROM groups WHERE id = ${cid}`);
				} else {
					// vorläufiger Name (≤ 80 Zeichen, eindeutig) umgeht den eindeutigen Namen, das UPDATE unten setzt den echten
					await tx.execute(
						sql`INSERT INTO groups (id, name, color, priority, position, external)
							SELECT ${g.id}, ${`~${g.id}`}, color, priority, position, true FROM groups WHERE id = ${cid}`
					);
					await tx.execute(sql`UPDATE bookings SET group_id = ${g.id} WHERE group_id = ${cid}`);
					await tx.execute(sql`DELETE FROM groups WHERE id = ${cid}`);
				}
			} else if (!own) {
				const [p] = await rowsOf(tx, sql`SELECT COALESCE(MAX(position), -1) + 1 AS p FROM groups`);
				await tx.execute(
					sql`INSERT INTO groups (id, name, color, position, external)
						VALUES (${g.id}, ${g.name}, ${g.color}, ${num(p?.p)}, true)`
				);
				continue;
			}
			await tx.execute(
				sql`UPDATE groups SET name = ${g.name}, color = COALESCE(${g.color}, color), external = true
					WHERE id = ${g.id}`
			);
		}
	});
}
