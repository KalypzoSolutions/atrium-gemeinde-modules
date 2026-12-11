/**
 * API-Vertrag des Moduls „Dienste“ (Küster- und Lektorendienste): Zod-Eingaben, DTOs, Konstanten.
 * Server und Oberfläche – keine Server-Importe.
 */
import { z } from 'zod';
import { recurrenceSchema } from './recurrence';

export const MODULE_ID = 'services';

/** Dienstplan sehen und sich für eigene Dienste eintragen */
export const PERM_VIEW = 'services.plan.view';
/** Termine, Dienste und Personen verwalten, andere eintragen */
export const PERM_MANAGE = 'services.plan.manage';
/** Rolle, die alle eingetragenen Küster*innen und Lektor*innen automatisch bekommen */
export const HELPER_ROLE = 'Küster & Lektoren';
/** Höchstens so viele Tage je Abfrage des Plans */
export const MAX_PLAN_DAYS = 400;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const dateString = z.string().regex(DATE_RE, 'Datum im Format JJJJ-MM-TT');
export const timeString = z.string().regex(TIME_RE, 'Uhrzeit im Format HH:MM');

export const idParams = z.object({ id: z.uuid() });
export const userParams = z.object({ userId: z.string().min(1).max(100) });
export const planQuery = z.object({ from: dateString, to: dateString });
export const userSearchQuery = z.object({ q: z.string().trim().max(100).default('') });

const color = z
	.string()
	.regex(/^#[0-9a-f]{6}$/, 'Farbe als #rrggbb')
	.nullable()
	.default(null);

export const dutyInput = z.object({ name: z.string().trim().min(1, 'Name fehlt').max(60), color });

export const appointmentInput = z
	.object({
		title: z.string().trim().min(1, 'Titel fehlt').max(120),
		place: z
			.string()
			.trim()
			.max(200)
			.nullable()
			.default(null)
			.transform((v) => v || null),
		note: z
			.string()
			.trim()
			.max(1000)
			.nullable()
			.default(null)
			.transform((v) => v || null),
		startsOn: dateString,
		startsAt: timeString,
		endsAt: timeString.nullable().default(null),
		recurrence: recurrenceSchema.nullable().default(null),
		until: dateString.nullable().default(null),
		duties: z
			.array(z.object({ dutyId: z.uuid(), needed: z.number().int().min(1).max(20) }))
			.min(1, 'Mindestens einen Dienst wählen')
			.max(20)
	})
	.refine((a) => !a.endsAt || a.endsAt > a.startsAt, {
		message: 'Ende muss nach dem Beginn liegen',
		path: ['endsAt']
	})
	.refine((a) => !a.until || a.until >= a.startsOn, {
		message: 'Ende der Wiederholung liegt vor dem ersten Termin',
		path: ['until']
	});
export type AppointmentInput = z.input<typeof appointmentInput>;

export const cancelInput = z.object({ date: dateString, cancelled: z.boolean() });

export const signupInput = z.object({
	appointmentId: z.uuid(),
	date: dateString,
	dutyId: z.uuid(),
	/** Nur die Verwaltung trägt andere ein; ohne Angabe die eigene Person */
	userId: z.string().min(1).max(100).nullable().default(null)
});

export const helperInput = z.object({ dutyIds: z.array(z.uuid()).max(20) });

export interface Duty {
	id: string;
	name: string;
	color: string | null;
}

export interface Appointment {
	id: string;
	title: string;
	place: string | null;
	note: string | null;
	startsOn: string;
	startsAt: string;
	endsAt: string | null;
	recurrence: z.infer<typeof recurrenceSchema> | null;
	until: string | null;
	duties: { dutyId: string; needed: number }[];
}

export interface SlotPerson {
	signupId: string;
	userId: string;
	name: string;
	/** Später eingetragen als gebraucht: springt ein, wenn jemand ausfällt */
	backup: boolean;
}

export interface PlanSlot {
	dutyId: string;
	needed: number;
	people: SlotPerson[];
}

export interface PlanRow {
	appointmentId: string;
	date: string;
	title: string;
	place: string | null;
	note: string | null;
	startsAt: string;
	endsAt: string | null;
	recurring: boolean;
	cancelled: boolean;
	slots: PlanSlot[];
}

export interface Plan {
	duties: Duty[];
	rows: PlanRow[];
	/** Dienste, für die sich die aufrufende Person eintragen darf */
	myDutyIds: string[];
	canManage: boolean;
	today: string;
}

export interface Helper {
	userId: string;
	name: string;
	dutyIds: string[];
}
