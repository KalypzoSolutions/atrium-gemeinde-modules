/**
 * Gruppen der Gemeinde. Alle mit `groups.group.view` sehen Gruppen, Treffzeit, Kontakt und Leitung; die
 * Mitgliederliste sehen und pflegen nur die Verwaltung (`groups.group.manage`) und die Leitung der Gruppe.
 * Leitungen dürfen außerdem die Texte ihrer Gruppe ändern, aber keine Leitungen bestimmen oder Gruppen löschen.
 */
import { sql } from 'drizzle-orm';
import {
	type AnyApiEndpoint,
	core,
	defineEndpoint,
	errors,
	isUniqueViolation,
	moduleDb,
	num,
	type Row,
	rowsOf,
	type Tx,
	userLabel
} from '$lib/sdk/server';
import type { RequestContext } from '$lib/sdk/types';
import {
	type GroupInfo,
	type GroupMember,
	type GroupsList,
	groupInput,
	idParams,
	leadersInput,
	MODULE_ID,
	memberInput,
	memberParams,
	PERM_MANAGE,
	PERM_VIEW,
	userSearchQuery
} from './schemas';

const tags = ['Modul: groups'];
const db = () => moduleDb(MODULE_ID);
const text = (v: unknown) => (v == null ? null : String(v));

const canManage = (ctx: RequestContext) => ctx.permissions.has(PERM_MANAGE);

async function isLeader(tx: Tx, groupId: string, userId: string | null): Promise<boolean> {
	if (!userId) return false;
	const rows = await rowsOf(
		tx,
		sql`SELECT 1 FROM group_leaders WHERE group_id = ${groupId} AND user_id = ${userId}`
	);
	return rows.length > 0;
}

/** Verwaltung oder Leitung der Gruppe, sonst 404 (unbekannte Gruppe) bzw. 403 */
async function requireEdit(tx: Tx, ctx: RequestContext, groupId: string): Promise<void> {
	const exists = await rowsOf(tx, sql`SELECT 1 FROM groups WHERE id = ${groupId}`);
	if (!exists.length) throw errors.notFound('Gruppe nicht gefunden');
	if (canManage(ctx) || (await isLeader(tx, groupId, ctx.userId))) return;
	throw errors.forbidden('Nur die Leitung der Gruppe oder die Verwaltung darf das ändern');
}

interface RawGroups {
	rows: Row[];
	leaders: Map<string, string[]>;
}

async function loadRaw(tx: Tx, id?: string): Promise<RawGroups> {
	const rows = await rowsOf(
		tx,
		sql`SELECT g.*, (SELECT count(*) FROM group_members m WHERE m.group_id = g.id) AS member_count
			FROM groups g ${id ? sql`WHERE g.id = ${id}` : sql``}
			ORDER BY g.active DESC, lower(g.name), g.id`
	);
	const leaderRows = await rowsOf(
		tx,
		sql`SELECT group_id, user_id FROM group_leaders ${id ? sql`WHERE group_id = ${id}` : sql``}`
	);
	const leaders = new Map<string, string[]>();
	for (const r of leaderRows) {
		const list = leaders.get(String(r.group_id)) ?? [];
		list.push(String(r.user_id));
		leaders.set(String(r.group_id), list);
	}
	return { rows, leaders };
}

/** Namen der Leitungen außerhalb der Transaktion auflösen */
async function toInfos(ctx: RequestContext, raw: RawGroups): Promise<GroupInfo[]> {
	const ids = [...new Set([...raw.leaders.values()].flat())];
	const users = ids.length ? await core.users.byIds(ctx, ids) : new Map();
	return raw.rows.map((r) => {
		const leaderIds = raw.leaders.get(String(r.id)) ?? [];
		return {
			id: String(r.id),
			name: String(r.name),
			description: String(r.description ?? ''),
			category: text(r.category),
			color: text(r.color),
			meeting: text(r.meeting),
			place: text(r.place),
			contactEmail: text(r.contact_email),
			contactPhone: text(r.contact_phone),
			active: r.active === true,
			leaders: leaderIds
				.map((uid) => ({ id: uid, name: userLabel(users, uid) }))
				.sort((a, b) => a.name.localeCompare(b.name, 'de')),
			memberCount: num(r.member_count),
			canEdit: canManage(ctx) || (!!ctx.userId && leaderIds.includes(ctx.userId))
		};
	});
}

async function oneGroup(ctx: RequestContext, id: string): Promise<GroupInfo> {
	const raw = await db().transaction((tx) => loadRaw(tx, id));
	const [info] = await toInfos(ctx, raw);
	if (!info) throw errors.notFound('Gruppe nicht gefunden');
	return info;
}

function toMember(r: Row): GroupMember {
	return {
		id: String(r.id),
		name: String(r.name),
		email: text(r.email),
		phone: text(r.phone),
		note: text(r.note)
	};
}

const uniqueName = (e: unknown) => {
	if (isUniqueViolation(e)) throw errors.conflict('Eine Gruppe mit diesem Namen gibt es schon');
	throw e;
};

export const groupEndpoints: AnyApiEndpoint[] = [
	defineEndpoint({
		method: 'GET',
		path: '/groups',
		summary: 'Gruppen mit Treffzeit, Kontakt und Leitung',
		tags,
		permission: PERM_VIEW,
		handler: async ({ ctx }): Promise<GroupsList> => {
			const raw = await db().transaction((tx) => loadRaw(tx));
			return { groups: await toInfos(ctx, raw), canManage: canManage(ctx) };
		}
	}),
	defineEndpoint({
		method: 'POST',
		path: '/groups',
		summary: 'Gruppe anlegen',
		tags,
		permission: PERM_MANAGE,
		body: groupInput,
		handler: async ({ ctx, body }) => {
			const id = crypto.randomUUID();
			await db()
				.transaction((tx) =>
					tx.execute(
						sql`INSERT INTO groups (id, name, description, category, color, meeting, place,
								contact_email, contact_phone, active)
							VALUES (${id}, ${body.name}, ${body.description}, ${body.category}, ${body.color},
								${body.meeting}, ${body.place}, ${body.contactEmail}, ${body.contactPhone}, ${body.active})`
					)
				)
				.catch(uniqueName);
			await core.audit.logFromContext(ctx, 'groups.group.created', { target: id });
			return oneGroup(ctx, id);
		}
	}),
	defineEndpoint({
		method: 'PUT',
		path: '/groups/:id',
		summary: 'Gruppe ändern (Verwaltung oder Leitung)',
		tags,
		permission: PERM_VIEW,
		params: idParams,
		body: groupInput,
		handler: async ({ ctx, params, body }) => {
			await db()
				.transaction(async (tx) => {
					await requireEdit(tx, ctx, params.id);
					await tx.execute(
						sql`UPDATE groups SET name = ${body.name}, description = ${body.description},
								category = ${body.category}, color = ${body.color}, meeting = ${body.meeting},
								place = ${body.place}, contact_email = ${body.contactEmail},
								contact_phone = ${body.contactPhone}, active = ${body.active}, updated_at = now()
							WHERE id = ${params.id}`
					);
				})
				.catch(uniqueName);
			await core.audit.logFromContext(ctx, 'groups.group.updated', { target: params.id });
			return oneGroup(ctx, params.id);
		}
	}),
	defineEndpoint({
		method: 'DELETE',
		path: '/groups/:id',
		summary: 'Gruppe löschen (samt Mitgliederliste)',
		tags,
		permission: PERM_MANAGE,
		params: idParams,
		handler: async ({ ctx, params }) => {
			const rows = await db().transaction((tx) =>
				rowsOf(tx, sql`DELETE FROM groups WHERE id = ${params.id} RETURNING id`)
			);
			if (!rows.length) throw errors.notFound('Gruppe nicht gefunden');
			await core.audit.logFromContext(ctx, 'groups.group.deleted', { target: params.id });
			return { id: params.id, deleted: true };
		}
	}),
	defineEndpoint({
		method: 'PUT',
		path: '/groups/:id/leaders',
		summary: 'Leitung der Gruppe festlegen (Konten)',
		tags,
		permission: PERM_MANAGE,
		params: idParams,
		body: leadersInput,
		handler: async ({ ctx, params, body }) => {
			const ids = [...new Set(body.userIds)];
			// nur bestehende, aktive Konten (vor der Transaktion)
			const known = ids.length ? await core.users.byIds(ctx, ids) : new Map();
			const unknown = ids.filter((id) => !known.has(id));
			if (unknown.length) {
				throw errors.validation({ userIds: unknown }, 'Unbekanntes Konto in der Leitung');
			}
			await db().transaction(async (tx) => {
				const exists = await rowsOf(tx, sql`SELECT 1 FROM groups WHERE id = ${params.id}`);
				if (!exists.length) throw errors.notFound('Gruppe nicht gefunden');
				await tx.execute(sql`DELETE FROM group_leaders WHERE group_id = ${params.id}`);
				for (const uid of ids) {
					await tx.execute(
						sql`INSERT INTO group_leaders (group_id, user_id) VALUES (${params.id}, ${uid})`
					);
				}
			});
			await core.audit.logFromContext(ctx, 'groups.group.leaders-changed', {
				target: params.id,
				metadata: { count: ids.length }
			});
			return oneGroup(ctx, params.id);
		}
	}),
	defineEndpoint({
		method: 'GET',
		path: '/groups/:id/members',
		summary: 'Mitgliederliste (Verwaltung oder Leitung)',
		tags,
		permission: PERM_VIEW,
		params: idParams,
		handler: async ({ ctx, params }) =>
			db().transaction(async (tx) => {
				await requireEdit(tx, ctx, params.id);
				const rows = await rowsOf(
					tx,
					sql`SELECT * FROM group_members WHERE group_id = ${params.id} ORDER BY lower(name), id`
				);
				return rows.map(toMember);
			})
	}),
	defineEndpoint({
		method: 'POST',
		path: '/groups/:id/members',
		summary: 'Person in die Mitgliederliste aufnehmen',
		tags,
		permission: PERM_VIEW,
		params: idParams,
		body: memberInput,
		handler: async ({ ctx, params, body }) => {
			const id = crypto.randomUUID();
			const member = await db().transaction(async (tx) => {
				await requireEdit(tx, ctx, params.id);
				const [row] = await rowsOf(
					tx,
					sql`INSERT INTO group_members (id, group_id, name, email, phone, note)
						VALUES (${id}, ${params.id}, ${body.name}, ${body.email}, ${body.phone}, ${body.note})
						RETURNING *`
				);
				return toMember(row!);
			});
			await core.audit.logFromContext(ctx, 'groups.member.added', { target: params.id });
			return member;
		}
	}),
	defineEndpoint({
		method: 'PUT',
		path: '/groups/:id/members/:memberId',
		summary: 'Eintrag der Mitgliederliste ändern',
		tags,
		permission: PERM_VIEW,
		params: memberParams,
		body: memberInput,
		handler: async ({ ctx, params, body }) =>
			db().transaction(async (tx) => {
				await requireEdit(tx, ctx, params.id);
				const [row] = await rowsOf(
					tx,
					sql`UPDATE group_members SET name = ${body.name}, email = ${body.email},
							phone = ${body.phone}, note = ${body.note}
						WHERE id = ${params.memberId} AND group_id = ${params.id} RETURNING *`
				);
				if (!row) throw errors.notFound('Eintrag nicht gefunden');
				return toMember(row);
			})
	}),
	defineEndpoint({
		method: 'DELETE',
		path: '/groups/:id/members/:memberId',
		summary: 'Person aus der Mitgliederliste entfernen',
		tags,
		permission: PERM_VIEW,
		params: memberParams,
		handler: async ({ ctx, params }) => {
			await db().transaction(async (tx) => {
				await requireEdit(tx, ctx, params.id);
				const rows = await rowsOf(
					tx,
					sql`DELETE FROM group_members WHERE id = ${params.memberId} AND group_id = ${params.id}
						RETURNING id`
				);
				if (!rows.length) throw errors.notFound('Eintrag nicht gefunden');
			});
			await core.audit.logFromContext(ctx, 'groups.member.removed', { target: params.id });
			return { id: params.memberId, deleted: true };
		}
	}),
	defineEndpoint({
		method: 'GET',
		path: '/users',
		summary: 'Konten für die Leitung suchen (ab 2 Zeichen)',
		tags,
		permission: PERM_MANAGE,
		query: userSearchQuery,
		handler: async ({ ctx, query }) =>
			(await core.users.directory(ctx, { search: query.q, limit: 20 })).map((u) => ({
				id: u.id,
				name: u.name
			}))
	})
];
