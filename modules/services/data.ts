/** Datenzugriff des Dienstplans (nur Server; Core-Dienste nie innerhalb der Transaktionen hier). */
import { sql } from 'drizzle-orm';
import { core, moduleDb, num, type Row, rowsOf, type Tx, userLabel } from '$lib/sdk/server';
import type { RequestContext } from '$lib/sdk/types';
import { occurrences, type Recurrence } from './recurrence';
import { type Appointment, type Duty, HELPER_ROLE, MODULE_ID, type PlanRow } from './schemas';

export const db = () => moduleDb(MODULE_ID);
const text = (v: unknown) => (v == null ? null : String(v));
const day = (v: unknown) => String(v).slice(0, 10);

export async function loadDuties(tx: Tx): Promise<Duty[]> {
	const rows = await rowsOf(
		tx,
		sql`SELECT id, name, color FROM duties ORDER BY position, lower(name), id`
	);
	return rows.map((r) => ({ id: String(r.id), name: String(r.name), color: text(r.color) }));
}

function toAppointment(r: Row, duties: Row[]): Appointment {
	const rec = r.recurrence;
	return {
		id: String(r.id),
		title: String(r.title),
		place: text(r.place),
		note: text(r.note),
		startsOn: day(r.starts_on),
		startsAt: String(r.starts_at),
		endsAt: text(r.ends_at),
		recurrence: (typeof rec === 'string' ? JSON.parse(rec) : (rec ?? null)) as Recurrence | null,
		until: r.until == null ? null : day(r.until),
		duties: duties
			.filter((d) => d.appointment_id === r.id)
			.map((d) => ({ dutyId: String(d.duty_id), needed: num(d.needed) }))
	};
}

export async function loadAppointments(tx: Tx, id?: string): Promise<Appointment[]> {
	const rows = await rowsOf(
		tx,
		sql`SELECT * FROM appointments ${id ? sql`WHERE id = ${id}` : sql``}
			ORDER BY starts_on, starts_at, lower(title), id`
	);
	const duties = await rowsOf(
		tx,
		sql`SELECT ad.* FROM appointment_duties ad JOIN duties d ON d.id = ad.duty_id
			${id ? sql`WHERE ad.appointment_id = ${id}` : sql``} ORDER BY d.position, lower(d.name)`
	);
	return rows.map((r) => toAppointment(r, duties));
}

export const isOccurrence = (a: Appointment, date: string) =>
	occurrences(a.startsOn, a.recurrence, a.until, date, date).length === 1;

export async function helperDutyIds(tx: Tx, userId: string | null): Promise<string[]> {
	if (!userId) return [];
	const rows = await rowsOf(tx, sql`SELECT duty_id FROM helpers WHERE user_id = ${userId}`);
	return rows.map((r) => String(r.duty_id));
}

interface RawSignup {
	id: string;
	appointmentId: string;
	date: string;
	dutyId: string;
	userId: string;
}

/** Dienstplan im Zeitraum; Namen werden nach der Transaktion aufgelöst */
export async function buildPlan(ctx: RequestContext, from: string, to: string) {
	const raw = await db().transaction(async (tx) => {
		const appointments = await loadAppointments(tx);
		const cancelled = await rowsOf(
			tx,
			sql`SELECT appointment_id, date FROM cancellations WHERE date BETWEEN ${from}::date AND ${to}::date`
		);
		const signups = await rowsOf(
			tx,
			sql`SELECT id, appointment_id, date, duty_id, user_id FROM signups
				WHERE date BETWEEN ${from}::date AND ${to}::date ORDER BY created_at, id`
		);
		return {
			duties: await loadDuties(tx),
			appointments,
			myDutyIds: await helperDutyIds(tx, ctx.userId),
			cancelled: new Set(cancelled.map((c) => `${c.appointment_id}|${day(c.date)}`)),
			signups: signups.map(
				(s): RawSignup => ({
					id: String(s.id),
					appointmentId: String(s.appointment_id),
					date: day(s.date),
					dutyId: String(s.duty_id),
					userId: String(s.user_id)
				})
			)
		};
	});
	const users = await core.users.byIds(
		ctx,
		raw.signups.map((s) => s.userId)
	);
	const bySlot = new Map<string, RawSignup[]>();
	for (const s of raw.signups) {
		const key = `${s.appointmentId}|${s.date}|${s.dutyId}`;
		bySlot.set(key, [...(bySlot.get(key) ?? []), s]);
	}
	const rows: PlanRow[] = [];
	for (const a of raw.appointments) {
		for (const date of occurrences(a.startsOn, a.recurrence, a.until, from, to)) {
			rows.push({
				appointmentId: a.id,
				date,
				title: a.title,
				place: a.place,
				note: a.note,
				startsAt: a.startsAt,
				endsAt: a.endsAt,
				recurring: a.recurrence !== null,
				cancelled: raw.cancelled.has(`${a.id}|${date}`),
				slots: a.duties.map((d) => ({
					dutyId: d.dutyId,
					needed: d.needed,
					people: (bySlot.get(`${a.id}|${date}|${d.dutyId}`) ?? []).map((s, i) => ({
						signupId: s.id,
						userId: s.userId,
						name: userLabel(users, s.userId),
						backup: i >= d.needed
					}))
				}))
			});
		}
	}
	rows.sort((x, y) => x.date.localeCompare(y.date) || x.startsAt.localeCompare(y.startsAt));
	return { duties: raw.duties, rows, myDutyIds: raw.myDutyIds };
}

/**
 * Alle eingetragenen Personen bekommen die Rolle „Küster & Lektoren“ (Modul-Verleihung, wirkt nur bei aktivem
 * Modul). Außerhalb jeder Transaktion aufrufen.
 */
export async function syncGrants(): Promise<number> {
	const roleId = await core.roles.defaultRoleId(HELPER_ROLE);
	if (!roleId) return 0;
	const rows = await db().transaction((tx) =>
		rowsOf(tx, sql`SELECT DISTINCT user_id FROM helpers ORDER BY user_id`)
	);
	await core.roles.replaceModuleGrants(
		MODULE_ID,
		rows.map((r) => ({ userId: String(r.user_id), roleIds: [roleId] }))
	);
	return rows.length;
}
