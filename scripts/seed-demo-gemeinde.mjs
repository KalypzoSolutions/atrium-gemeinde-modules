// Demo-Daten für die Module `groups` (Gruppen) und `services` (Dienstplan) über die echte API, idempotent.
// Voraussetzung: Demo-Server läuft (`bun run demo`, http://127.0.0.1:4300).
// Legt Beispielkonten an, Gruppen mit Leitung und Mitgliederliste, Küster*innen/Lektor*innen und einen
// wöchentlichen Gottesdienst sowie einen Familiengottesdienst am 1. Sonntag im Monat mit einigen Eintragungen.

const BASE = 'http://127.0.0.1:4300';
const ORIGIN = 'http://localhost:4300';
const EMAIL = process.env.DEMO_EMAIL ?? 'admin@demo.test';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Admin-2026!';

let cookie = '';
async function call(method, path, body, base = '/api/v1') {
	const res = await fetch(BASE + base + path, {
		method,
		headers: { 'content-type': 'application/json', origin: ORIGIN, ...(cookie ? { cookie } : {}) },
		body: body ? JSON.stringify(body) : undefined
	});
	const set = res.headers.getSetCookie?.() ?? [];
	if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
	const json = await res.json().catch(() => null);
	if (res.status >= 400 && res.status !== 409) {
		console.warn(`${method} ${path} -> ${res.status}`, JSON.stringify(json?.error ?? json));
	}
	return { status: res.status, data: json?.data };
}

async function login() {
	cookie = '';
	const r = await call('POST', '/sign-in/email', { email: EMAIL, password: PASSWORD }, '/api/auth');
	if (!cookie || r.status >= 400) throw new Error(`Login als ${EMAIL} fehlgeschlagen`);
}

await login();
for (const id of ['groups', 'services']) {
	console.log(`Modul ${id} aktivieren:`, (await call('POST', `/modules/${id}/enable`)).status);
}
await login();

// --- Konten ------------------------------------------------------------------------------------
const PEOPLE = ['Helga Küster', 'Jonas Lektor', 'Miriam Becker', 'Paul Schröder', 'Ruth Neumann'];
const users = new Map();
for (const name of PEOPLE) {
	const email = `${name.split(' ')[0].toLowerCase()}@demo.test`;
	await call('POST', '/users', { name, email, password: 'Demo-Person-2026!' });
}
for (const name of PEOPLE) {
	const hit = (await call('GET', `/modules/services/users?q=${encodeURIComponent(name)}`))
		.data?.[0];
	if (hit) users.set(name, hit.id);
}

// --- Gruppen -----------------------------------------------------------------------------------
const GROUPS = [
	['Kirchenchor', 'Musik', '#7c3aed', 'donnerstags 19:30–21:00', 'Gemeindesaal', 'Miriam Becker'],
	[
		'Konfirmanden',
		'Kinder & Jugend',
		'#059669',
		'dienstags 16:30–18:00',
		'Jugendraum',
		'Paul Schröder'
	],
	[
		'Seniorenkreis',
		'Senioren',
		'#d97706',
		'jeden 2. Mittwoch 15:00',
		'Gemeindesaal',
		'Ruth Neumann'
	],
	['Besuchsdienst', 'Diakonie', '#db2777', 'nach Absprache', null, 'Ruth Neumann']
];
const existing = new Map(
	((await call('GET', '/modules/groups/groups')).data?.groups ?? []).map((g) => [g.name, g.id])
);
for (const [name, category, color, meeting, place, leader] of GROUPS) {
	let id = existing.get(name);
	if (!id) {
		id = (
			await call('POST', '/modules/groups/groups', {
				name,
				category,
				color,
				meeting,
				place,
				description: `${name} der Gemeinde – neue Gesichter sind herzlich willkommen.`
			})
		).data?.id;
		if (!id) continue;
		for (const m of ['Anna Albers', 'Bernd Brinkmann', 'Clara Cordes']) {
			await call('POST', `/modules/groups/groups/${id}/members`, { name: m, phone: '0421 123456' });
		}
	}
	if (users.has(leader)) {
		await call('PUT', `/modules/groups/groups/${id}/leaders`, { userIds: [users.get(leader)] });
	}
}

// --- Dienstplan --------------------------------------------------------------------------------
const today = new Date().toISOString().slice(0, 10);
const plan = (await call('GET', `/modules/services/plan?from=${today}&to=${today}`)).data;
const duty = new Map(plan.duties.map((d) => [d.name, d.id]));
const HELPERS = {
	'Helga Küster': ['Küster'],
	'Jonas Lektor': ['Lektor'],
	'Miriam Becker': ['Lektor'],
	'Paul Schröder': ['Küster', 'Lektor']
};
for (const [name, duties] of Object.entries(HELPERS)) {
	if (!users.has(name)) continue;
	await call('PUT', `/modules/services/helpers/${users.get(name)}`, {
		dutyIds: duties.map((d) => duty.get(d))
	});
}
await call(
	'PUT',
	`/modules/services/helpers/${(await call('GET', '/modules/services/users?q=admin')).data?.[0]?.id}`,
	{
		dutyIds: [duty.get('Lektor')]
	}
);

// nächster Sonntag
const d = new Date(`${today}T12:00:00Z`);
d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7 || 7));
const sunday = d.toISOString().slice(0, 10);
const appointments = (await call('GET', '/modules/services/appointments')).data ?? [];
if (!appointments.length) {
	const weekly = (
		await call('POST', '/modules/services/appointments', {
			title: 'Gottesdienst',
			place: 'Kirche',
			startsOn: sunday,
			startsAt: '10:00',
			endsAt: '11:00',
			recurrence: { kind: 'weekly', interval: 1 },
			duties: [
				{ dutyId: duty.get('Küster'), needed: 1 },
				{ dutyId: duty.get('Lektor'), needed: 1 }
			]
		})
	).data;
	await call('POST', '/modules/services/appointments', {
		title: 'Familiengottesdienst',
		place: 'Kirche',
		note: 'mit Kita',
		startsOn: `${sunday.slice(0, 8)}01`,
		startsAt: '11:30',
		recurrence: { kind: 'monthly-weekday', nth: 1, weekday: 6 },
		duties: [{ dutyId: duty.get('Lektor'), needed: 2 }]
	});
	await call('POST', '/modules/services/appointments', {
		title: 'Abendandacht',
		place: 'Kapelle',
		startsOn: sunday,
		startsAt: '18:00',
		recurrence: { kind: 'weekly', interval: 2 },
		duties: [{ dutyId: duty.get('Küster'), needed: 1 }]
	});
	const sign = (date, name, dutyName) =>
		call('POST', '/modules/services/signups', {
			appointmentId: weekly.id,
			date,
			dutyId: duty.get(dutyName),
			userId: users.get(name)
		});
	await sign(sunday, 'Helga Küster', 'Küster');
	await sign(sunday, 'Jonas Lektor', 'Lektor');
	await sign(sunday, 'Miriam Becker', 'Lektor');
	const next = new Date(`${sunday}T12:00:00Z`);
	next.setUTCDate(next.getUTCDate() + 7);
	await sign(next.toISOString().slice(0, 10), 'Paul Schröder', 'Küster');
}
console.log('Fertig: Gruppen und Dienstplan angelegt.');
