/**
 * Dienstplan für Küster- und Lektorendienste.
 * - Alle mit `services.plan.view` sehen den Plan. Eintragen dürfen sich nur Personen, die für den Dienst eingetragen sind
 *   (Tabelle `helpers`) – auch wenn schon jemand eingetragen ist: Wer später kommt, ist Ersatz.
 * - Die Verwaltung (`services.plan.manage`) pflegt Termine (einmalig oder wiederkehrend), Dienste und Personen und
 *   trägt andere ein. Personen bekommen automatisch die Rolle „Küster & Lektoren“ (`syncGrants`).
 */
import { sql } from 'drizzle-orm';
import {
	type AnyApiEndpoint,
	core,
	daysBetween,
	defineEndpoint,
	errors,
	isUniqueViolation,
	num,
	rowsOf,
	type Tx,
	todayBerlin,
	userLabel
} from '$lib/sdk/server';
import type { RequestContext } from '$lib/sdk/types';
import {
	buildPlan,
	db,
	helperDutyIds,
	isOccurrence,
	loadAppointments,
	loadDuties,
	syncGrants
} from './data';
import {
	type Appointment,
	appointmentInput,
	cancelInput,
	dutyInput,
	HELPER_ROLE,
	type Helper,
	helperInput,
	idParams,
	MAX_PLAN_DAYS,
	PERM_MANAGE,
	PERM_VIEW,
	type Plan,
	planQuery,
	signupInput,
	userParams,
	userSearchQuery
} from './schemas';

const tags = ['Modul: services'];
const canManage = (ctx: RequestContext) => ctx.permissions.has(PERM_MANAGE);

async function oneAppointment(tx: Tx, id: string): Promise<Appointment> {
	const [a] = await loadAppointments(tx, id);
	if (!a) throw errors.notFound('Termin nicht gefunden');
	return a;
}

async function writeAppointment(
	tx: Tx,
	id: string,
	body: ReturnType<typeof appointmentInput.parse>
): Promise<void> {
	const known = new Set((await loadDuties(tx)).map((d) => d.id));
	if (body.duties.some((d) => !known.has(d.dutyId))) {
		throw errors.validation({ duties: 'unbekannt' }, 'Unbekannter Dienst');
	}
	await tx.execute(sql`DELETE FROM appointment_duties WHERE appointment_id = ${id}`);
	for (const d of body.duties) {
		await tx.execute(
			sql`INSERT INTO appointment_duties (appointment_id, duty_id, needed)
				VALUES (${id}, ${d.dutyId}, ${d.needed}) ON CONFLICT DO NOTHING`
		);
	}
}

const duplicate = (msg: string) => (e: unknown) => {
	if (isUniqueViolation(e)) throw errors.conflict(msg);
	throw e;
};

export const serviceEndpoints: AnyApiEndpoint[] = [
	// --- Plan und Eintragen --------------------------------------------------------------------
	defineEndpoint({
		method: 'GET',
		path: '/plan',
		summary: 'Dienstplan im Zeitraum (Termine × Dienste mit Eintragungen)',
		tags,
		permission: PERM_VIEW,
		query: planQuery,
		handler: async ({ ctx, query }): Promise<Plan> => {
			if (query.to < query.from || daysBetween(query.from, query.to) > MAX_PLAN_DAYS) {
				throw errors.validation({ to: 'range' }, `Zeitraum höchstens ${MAX_PLAN_DAYS} Tage`);
			}
			const plan = await buildPlan(ctx, query.from, query.to);
			return { ...plan, canManage: canManage(ctx), today: todayBerlin() };
		}
	}),
	defineEndpoint({
		method: 'POST',
		path: '/signups',
		summary: 'Für einen Dienst eintragen („ich habe Zeit“), auch als Ersatz',
		tags,
		permission: PERM_VIEW,
		body: signupInput,
		handler: async ({ ctx, body }) => {
			const userId = body.userId ?? ctx.userId;
			if (!userId) throw errors.forbidden('Nur mit Benutzerkonto');
			const manage = canManage(ctx);
			if (userId !== ctx.userId && !manage) {
				throw errors.forbidden('Andere Personen trägt nur die Verwaltung ein');
			}
			if (!manage && body.date < todayBerlin()) {
				throw errors.conflict('Vergangene Termine lassen sich nicht mehr ändern');
			}
			const id = crypto.randomUUID();
			await db()
				.transaction(async (tx) => {
					const a = await oneAppointment(tx, body.appointmentId);
					if (!isOccurrence(a, body.date)) throw errors.notFound('Termin nicht gefunden');
					if (!a.duties.some((d) => d.dutyId === body.dutyId)) {
						throw errors.validation({ dutyId: 'fehlt' }, 'Dieser Dienst wird hier nicht gebraucht');
					}
					const cancelled = await rowsOf(
						tx,
						sql`SELECT 1 FROM cancellations WHERE appointment_id = ${a.id} AND date = ${body.date}::date`
					);
					if (cancelled.length) throw errors.conflict('Der Termin fällt aus');
					if (!(await helperDutyIds(tx, userId)).includes(body.dutyId)) {
						throw errors.forbidden(
							userId === ctx.userId
								? 'Für diesen Dienst bist du nicht eingetragen'
								: 'Die Person ist für diesen Dienst nicht eingetragen'
						);
					}
					await tx.execute(
						sql`INSERT INTO signups (id, appointment_id, date, duty_id, user_id, created_by)
							VALUES (${id}, ${a.id}, ${body.date}::date, ${body.dutyId}, ${userId}, ${ctx.userId})`
					);
				})
				.catch(duplicate('Schon eingetragen'));
			await core.audit.logFromContext(ctx, 'services.signup.created', {
				target: body.appointmentId,
				metadata: { date: body.date, forOther: userId !== ctx.userId }
			});
			return { id };
		}
	}),
	defineEndpoint({
		method: 'DELETE',
		path: '/signups/:id',
		summary: 'Eintragung zurücknehmen (der nächste Ersatz rückt nach)',
		tags,
		permission: PERM_VIEW,
		params: idParams,
		handler: async ({ ctx, params }) => {
			const manage = canManage(ctx);
			const row = await db().transaction(async (tx) => {
				const [s] = await rowsOf(
					tx,
					sql`SELECT appointment_id, user_id, to_char(date, 'YYYY-MM-DD') AS date FROM signups
						WHERE id = ${params.id}`
				);
				if (!s || (!manage && s.user_id !== ctx.userId)) {
					throw errors.notFound('Eintragung nicht gefunden');
				}
				if (!manage && String(s.date) < todayBerlin()) {
					throw errors.conflict('Vergangene Termine lassen sich nicht mehr ändern');
				}
				await tx.execute(sql`DELETE FROM signups WHERE id = ${params.id}`);
				return s;
			});
			await core.audit.logFromContext(ctx, 'services.signup.deleted', {
				target: String(row.appointment_id),
				metadata: { date: String(row.date) }
			});
			return { id: params.id, deleted: true };
		}
	}),

	// --- Termine -------------------------------------------------------------------------------
	defineEndpoint({
		method: 'GET',
		path: '/appointments',
		summary: 'Alle Termine mit Wiederholung und gebrauchten Diensten',
		tags,
		permission: PERM_MANAGE,
		handler: async () => db().transaction((tx) => loadAppointments(tx))
	}),
	defineEndpoint({
		method: 'POST',
		path: '/appointments',
		summary: 'Termin anlegen (einmalig oder wiederkehrend)',
		tags,
		permission: PERM_MANAGE,
		body: appointmentInput,
		handler: async ({ ctx, body }) => {
			const id = crypto.randomUUID();
			const a = await db().transaction(async (tx) => {
				await tx.execute(
					sql`INSERT INTO appointments (id, title, place, note, starts_on, starts_at, ends_at, recurrence, until, created_by)
						VALUES (${id}, ${body.title}, ${body.place}, ${body.note}, ${body.startsOn}::date, ${body.startsAt},
							${body.endsAt}, ${body.recurrence ? JSON.stringify(body.recurrence) : null}::jsonb,
							${body.until}::date, ${ctx.userId})`
				);
				await writeAppointment(tx, id, body);
				return oneAppointment(tx, id);
			});
			await core.audit.logFromContext(ctx, 'services.appointment.created', { target: id });
			return a;
		}
	}),
	defineEndpoint({
		method: 'PUT',
		path: '/appointments/:id',
		summary: 'Termin ändern (Eintragungen an entfallenen Daten oder Diensten werden gelöscht)',
		tags,
		permission: PERM_MANAGE,
		params: idParams,
		body: appointmentInput,
		handler: async ({ ctx, params, body }) => {
			const result = await db().transaction(async (tx) => {
				await oneAppointment(tx, params.id);
				await tx.execute(
					sql`UPDATE appointments SET title = ${body.title}, place = ${body.place}, note = ${body.note},
							starts_on = ${body.startsOn}::date, starts_at = ${body.startsAt}, ends_at = ${body.endsAt},
							recurrence = ${body.recurrence ? JSON.stringify(body.recurrence) : null}::jsonb,
							until = ${body.until}::date, updated_at = now()
						WHERE id = ${params.id}`
				);
				await writeAppointment(tx, params.id, body);
				const a = await oneAppointment(tx, params.id);
				// Eintragungen, deren Datum oder Dienst es nicht mehr gibt, entfallen
				const signups = await rowsOf(
					tx,
					sql`SELECT id, duty_id, to_char(date, 'YYYY-MM-DD') AS date FROM signups
						WHERE appointment_id = ${params.id}`
				);
				const duties = new Set(a.duties.map((d) => d.dutyId));
				const stale = signups
					.filter((s) => !duties.has(String(s.duty_id)) || !isOccurrence(a, String(s.date)))
					.map((s) => String(s.id));
				for (const sid of stale) await tx.execute(sql`DELETE FROM signups WHERE id = ${sid}`);
				return { appointment: a, removedSignups: stale.length };
			});
			await core.audit.logFromContext(ctx, 'services.appointment.updated', {
				target: params.id,
				metadata: { removedSignups: result.removedSignups }
			});
			return result;
		}
	}),
	defineEndpoint({
		method: 'DELETE',
		path: '/appointments/:id',
		summary: 'Termin samt Eintragungen löschen',
		tags,
		permission: PERM_MANAGE,
		params: idParams,
		handler: async ({ ctx, params }) => {
			const rows = await db().transaction((tx) =>
				rowsOf(tx, sql`DELETE FROM appointments WHERE id = ${params.id} RETURNING id`)
			);
			if (!rows.length) throw errors.notFound('Termin nicht gefunden');
			await core.audit.logFromContext(ctx, 'services.appointment.deleted', { target: params.id });
			return { id: params.id, deleted: true };
		}
	}),
	defineEndpoint({
		method: 'POST',
		path: '/appointments/:id/cancel',
		summary: 'Einzelnen Termin absagen oder wieder einplanen',
		tags,
		permission: PERM_MANAGE,
		params: idParams,
		body: cancelInput,
		handler: async ({ ctx, params, body }) => {
			await db().transaction(async (tx) => {
				const a = await oneAppointment(tx, params.id);
				if (!isOccurrence(a, body.date)) throw errors.notFound('Termin nicht gefunden');
				await tx.execute(
					body.cancelled
						? sql`INSERT INTO cancellations (appointment_id, date) VALUES (${params.id}, ${body.date}::date)
								ON CONFLICT DO NOTHING`
						: sql`DELETE FROM cancellations WHERE appointment_id = ${params.id} AND date = ${body.date}::date`
				);
			});
			await core.audit.logFromContext(
				ctx,
				body.cancelled ? 'services.appointment.cancelled' : 'services.appointment.restored',
				{ target: params.id, metadata: { date: body.date } }
			);
			return { id: params.id, date: body.date, cancelled: body.cancelled };
		}
	}),

	// --- Dienste -------------------------------------------------------------------------------
	defineEndpoint({
		method: 'POST',
		path: '/duties',
		summary: 'Dienst anlegen (z. B. Küster, Lektor, Organist)',
		tags,
		permission: PERM_MANAGE,
		body: dutyInput,
		handler: async ({ ctx, body }) => {
			const id = crypto.randomUUID();
			await db()
				.transaction(async (tx) => {
					const [p] = await rowsOf(
						tx,
						sql`SELECT COALESCE(MAX(position), -1) + 1 AS p FROM duties`
					);
					await tx.execute(
						sql`INSERT INTO duties (id, name, color, position)
							VALUES (${id}, ${body.name}, ${body.color}, ${num(p?.p)})`
					);
				})
				.catch(duplicate('Diesen Dienst gibt es schon'));
			await core.audit.logFromContext(ctx, 'services.duty.created', { target: id });
			return { id, name: body.name, color: body.color };
		}
	}),
	defineEndpoint({
		method: 'PUT',
		path: '/duties/:id',
		summary: 'Dienst umbenennen oder umfärben',
		tags,
		permission: PERM_MANAGE,
		params: idParams,
		body: dutyInput,
		handler: async ({ ctx, params, body }) => {
			const rows = await db()
				.transaction((tx) =>
					rowsOf(
						tx,
						sql`UPDATE duties SET name = ${body.name}, color = ${body.color} WHERE id = ${params.id} RETURNING id`
					)
				)
				.catch(duplicate('Diesen Dienst gibt es schon'));
			if (!rows.length) throw errors.notFound('Dienst nicht gefunden');
			await core.audit.logFromContext(ctx, 'services.duty.updated', { target: params.id });
			return { id: params.id, name: body.name, color: body.color };
		}
	}),
	defineEndpoint({
		method: 'DELETE',
		path: '/duties/:id',
		summary: 'Dienst löschen (samt Zuordnungen und Eintragungen)',
		tags,
		permission: PERM_MANAGE,
		params: idParams,
		handler: async ({ ctx, params }) => {
			const rows = await db().transaction((tx) =>
				rowsOf(tx, sql`DELETE FROM duties WHERE id = ${params.id} RETURNING id`)
			);
			if (!rows.length) throw errors.notFound('Dienst nicht gefunden');
			await syncGrants();
			await core.audit.logFromContext(ctx, 'services.duty.deleted', { target: params.id });
			return { id: params.id, deleted: true };
		}
	}),

	// --- Personen ------------------------------------------------------------------------------
	defineEndpoint({
		method: 'GET',
		path: '/helpers',
		summary: 'Personen mit ihren Diensten',
		tags,
		permission: PERM_VIEW,
		handler: async ({ ctx }): Promise<Helper[]> => {
			const rows = await db().transaction((tx) =>
				rowsOf(tx, sql`SELECT user_id, duty_id FROM helpers`)
			);
			const map = new Map<string, string[]>();
			for (const r of rows) {
				map.set(String(r.user_id), [...(map.get(String(r.user_id)) ?? []), String(r.duty_id)]);
			}
			const users = await core.users.byIds(ctx, map.keys());
			return [...map]
				.map(([userId, dutyIds]) => ({ userId, name: userLabel(users, userId), dutyIds }))
				.sort((a, b) => a.name.localeCompare(b.name, 'de'));
		}
	}),
	defineEndpoint({
		method: 'PUT',
		path: '/helpers/:userId',
		summary:
			'Dienste einer Person festlegen (leer = austragen); vergibt die Rolle „Küster & Lektoren“',
		tags,
		permission: PERM_MANAGE,
		params: userParams,
		body: helperInput,
		handler: async ({ ctx, params, body }) => {
			const users = await core.users.byIds(ctx, [params.userId]);
			// Austragen geht auch bei deaktivierten Konten (die das Verzeichnis nicht mehr liefert)
			if (body.dutyIds.length && !users.has(params.userId)) {
				throw errors.notFound('Konto nicht gefunden');
			}
			const roleId = await core.roles.defaultRoleId(HELPER_ROLE);
			if (roleId) await core.roles.assertCanGrant(ctx, [roleId]);
			await db().transaction(async (tx) => {
				const known = new Set((await loadDuties(tx)).map((d) => d.id));
				if (body.dutyIds.some((d) => !known.has(d))) {
					throw errors.validation({ dutyIds: 'unbekannt' }, 'Unbekannter Dienst');
				}
				await tx.execute(sql`DELETE FROM helpers WHERE user_id = ${params.userId}`);
				// künftige Eintragungen für entzogene Dienste freigeben, damit Ersatz nachrückt
				const keep = [...new Set(body.dutyIds)];
				await tx.execute(
					sql`DELETE FROM signups WHERE user_id = ${params.userId} AND date >= ${todayBerlin()}
						${
							keep.length
								? sql`AND duty_id NOT IN (${sql.join(
										keep.map((d) => sql`${d}`),
										sql`, `
									)})`
								: sql``
						}`
				);
				for (const d of new Set(body.dutyIds)) {
					await tx.execute(
						sql`INSERT INTO helpers (user_id, duty_id) VALUES (${params.userId}, ${d})`
					);
				}
			});
			await syncGrants();
			await core.audit.logFromContext(ctx, 'services.helper.changed', {
				target: params.userId,
				metadata: { duties: body.dutyIds.length }
			});
			return {
				userId: params.userId,
				name: userLabel(users, params.userId),
				dutyIds: body.dutyIds
			};
		}
	}),
	defineEndpoint({
		method: 'GET',
		path: '/users',
		summary: 'Konten suchen, um sie als Küster*in oder Lektor*in einzutragen (ab 2 Zeichen)',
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
