/**
 * Übersicht: eigene Dienste in „Diese Woche“ (Art `service`) und offene Dienste der nächsten zwei Wochen, für die
 * man sich eintragen kann, in „Zu erledigen“.
 */
import { addDays, formatDateDe, type ModuleDashboardSources } from '$lib/sdk/server';
import type { DashboardAgendaItem, DashboardTodo } from '$lib/sdk/types/dashboard';
import { buildPlan } from './data';
import { PERM_VIEW } from './schemas';

const href = (date: string) => `/modules/services?date=${date}`;

export const servicesDashboard: ModuleDashboardSources = {
	agendaKinds: [{ key: 'service', label: 'Dienst', style: 'tinted' }],
	agenda: {
		permission: PERM_VIEW,
		async run(ctx, { from, to }) {
			if (!ctx.userId) return [];
			const plan = await buildPlan(ctx, from, to);
			const names = new Map(plan.duties.map((d) => [d.id, d.name]));
			return plan.rows.flatMap((r) =>
				r.cancelled
					? []
					: r.slots.flatMap((s) =>
							s.people
								.filter((p) => p.userId === ctx.userId)
								.map(
									(p): DashboardAgendaItem => ({
										id: `services:${r.appointmentId}:${r.date}:${s.dutyId}`,
										kind: 'service',
										title: `${names.get(s.dutyId) ?? 'Dienst'}: ${r.title}`,
										date: r.date,
										endDate: null,
										startTime: r.startsAt,
										endTime: r.endsAt,
										detail: p.backup ? 'als Ersatz' : (r.place ?? undefined),
										href: href(r.date)
									})
								)
						)
			);
		}
	},
	todos: {
		permission: PERM_VIEW,
		async run(ctx, { today, limit }) {
			if (!ctx.userId) return [];
			const plan = await buildPlan(ctx, today, addDays(today, 14));
			const mine = new Set(plan.myDutyIds);
			const names = new Map(plan.duties.map((d) => [d.id, d.name]));
			const todos: DashboardTodo[] = [];
			for (const r of plan.rows) {
				if (r.cancelled) continue;
				for (const s of r.slots) {
					if (!mine.has(s.dutyId) || s.people.length >= s.needed) continue;
					if (s.people.some((p) => p.userId === ctx.userId)) continue;
					todos.push({
						id: `services:${r.appointmentId}:${r.date}:${s.dutyId}`,
						title: `${names.get(s.dutyId) ?? 'Dienst'} gesucht: ${r.title}`,
						detail: `${formatDateDe(r.date)}, ${r.startsAt} Uhr`,
						due: r.date,
						severity: r.date <= addDays(today, 3) ? 'due' : 'info',
						action: { label: 'Eintragen', href: href(r.date) }
					});
				}
			}
			return todos.slice(0, limit);
		}
	}
};
