/**
 * API-Vertrag des Moduls „Gruppen“: Zod-Eingaben, DTO-Typen und Konstanten (Server und Oberfläche, keine Server-Importe).
 */
import { z } from 'zod';

export const MODULE_ID = 'groups';

/** Gruppen ansehen (ohne Mitgliederliste) */
export const PERM_VIEW = 'groups.group.view';
/** Alle Gruppen anlegen, ändern, löschen und Leitungen bestimmen */
export const PERM_MANAGE = 'groups.group.manage';

export const idParams = z.object({ id: z.uuid() });
export const memberParams = z.object({ id: z.uuid(), memberId: z.uuid() });

const optText = (max: number) =>
	z
		.string()
		.trim()
		.max(max)
		.nullable()
		.default(null)
		.transform((v) => (v ? v : null));

export const groupInput = z.object({
	name: z.string().trim().min(1, 'Name fehlt').max(80),
	description: z.string().trim().max(4000).default(''),
	category: optText(60),
	color: z
		.string()
		.regex(/^#[0-9a-f]{6}$/, 'Farbe als #rrggbb')
		.nullable()
		.default(null),
	meeting: optText(200),
	place: optText(200),
	contactEmail: z
		.union([z.email('Ungültige E-Mail-Adresse'), z.literal('')])
		.nullable()
		.default(null)
		.transform((v) => v || null),
	contactPhone: optText(60),
	active: z.boolean().default(true)
});
export type GroupInput = z.input<typeof groupInput>;

export const leadersInput = z.object({ userIds: z.array(z.string().min(1).max(100)).max(20) });

export const memberInput = z.object({
	name: z.string().trim().min(1, 'Name fehlt').max(120),
	email: z
		.union([z.email('Ungültige E-Mail-Adresse'), z.literal('')])
		.nullable()
		.default(null)
		.transform((v) => v || null),
	phone: optText(60),
	note: optText(500)
});
export type MemberInput = z.input<typeof memberInput>;

export const userSearchQuery = z.object({ q: z.string().trim().max(100).default('') });

export interface Leader {
	id: string;
	name: string;
}

export interface GroupInfo {
	id: string;
	name: string;
	description: string;
	category: string | null;
	color: string | null;
	meeting: string | null;
	place: string | null;
	contactEmail: string | null;
	contactPhone: string | null;
	active: boolean;
	leaders: Leader[];
	memberCount: number;
	/** Aufrufer darf Texte und Mitgliederliste bearbeiten (Verwaltung oder Leitung) */
	canEdit: boolean;
}

export interface GroupMember {
	id: string;
	name: string;
	email: string | null;
	phone: string | null;
	note: string | null;
}

export interface GroupsList {
	groups: GroupInfo[];
	canManage: boolean;
}
