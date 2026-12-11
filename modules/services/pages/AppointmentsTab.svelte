<script lang="ts">
	// Termine des Dienstplans verwalten: einmalig oder wiederkehrend (wöchentlich, alle 2–4 Wochen, monatlich am Tag
	// oder am n-ten/letzten Wochentag), mit den gebrauchten Diensten und ihrer Anzahl.
	import Pencil from '@lucide/svelte/icons/pencil';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { toast } from 'svelte-sonner';
	import {
		ConfirmDialog,
		EmptyState,
		ErrorState,
		FormField,
		LoadingState,
		NumberStepper
	} from '$lib/components/layout';
	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { SelectField } from '$lib/components/ui/select-field';
	import { ApiClientError, apiFetch, formatDateDe } from '$lib/sdk/client';
	import { describeRecurrence, nthOfMonth, type Recurrence, weekdayOf } from '../recurrence';
	import type { Appointment, Duty } from '../schemas';

	let { duties, onchanged }: { duties: Duty[]; onchanged: () => void } = $props();

	const B = '/modules/services';
	let list = $state<Appointment[] | null>(null);
	let loadError = $state('');
	const message = (e: unknown, fallback: string) =>
		e instanceof ApiClientError ? e.message : fallback;

	async function load() {
		try {
			list = await apiFetch<Appointment[]>(`${B}/appointments`);
		} catch (e) {
			loadError = message(e, 'Termine konnten nicht geladen werden.');
		}
	}
	void load();

	const dutyName = (id: string) => duties.find((d) => d.id === id)?.name ?? 'Dienst';

	// --- Formular -----------------------------------------------------------------------------
	let open = $state(false);
	let editing = $state<Appointment | null>(null);
	let title = $state('');
	let place = $state('');
	let note = $state('');
	let startsOn = $state('');
	let startsAt = $state('10:00');
	let endsAt = $state('');
	let repeat = $state('none');
	let until = $state('');
	let needed = $state<Record<string, number>>({});
	let error = $state('');
	let busy = $state(false);

	const WD = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

	/** Auswahl passend zum gewählten Datum: „jeden 1. Sonntag im Monat“, „jeden Monat am 6.“ … */
	const repeatOptions = $derived.by(() => {
		const opts = [{ value: 'none', label: 'Einmalig' }];
		if (!startsOn) return opts;
		const wd = WD[weekdayOf(startsOn)];
		const { nth, last } = nthOfMonth(startsOn);
		opts.push(
			{ value: 'w1', label: `Jede Woche am ${wd}` },
			{ value: 'w2', label: `Alle 2 Wochen am ${wd}` },
			{ value: 'w3', label: `Alle 3 Wochen am ${wd}` },
			{ value: 'w4', label: `Alle 4 Wochen am ${wd}` },
			{ value: 'md', label: `Jeden Monat am ${Number(startsOn.slice(8))}.` },
			{ value: 'mn', label: `Jeden ${nth}. ${wd} im Monat` }
		);
		if (last) opts.push({ value: 'ml', label: `Jeden letzten ${wd} im Monat` });
		return opts;
	});

	function toRule(): Recurrence | null {
		if (repeat.startsWith('w')) return { kind: 'weekly', interval: Number(repeat.slice(1)) };
		if (repeat === 'md') return { kind: 'monthly-day', day: Number(startsOn.slice(8)) };
		if (repeat === 'mn' || repeat === 'ml') {
			return {
				kind: 'monthly-weekday',
				nth: repeat === 'ml' ? -1 : nthOfMonth(startsOn).nth,
				weekday: weekdayOf(startsOn)
			};
		}
		return null;
	}

	function fromRule(r: Recurrence | null): string {
		if (!r) return 'none';
		if (r.kind === 'weekly') return `w${r.interval}`;
		if (r.kind === 'monthly-day') return 'md';
		return r.nth === -1 ? 'ml' : 'mn';
	}

	function edit(a: Appointment | null) {
		editing = a;
		title = a?.title ?? 'Gottesdienst';
		place = a?.place ?? '';
		note = a?.note ?? '';
		startsOn = a?.startsOn ?? new Date().toISOString().slice(0, 10);
		startsAt = a?.startsAt ?? '10:00';
		endsAt = a?.endsAt ?? '';
		repeat = fromRule(a?.recurrence ?? null);
		until = a?.until ?? '';
		needed = Object.fromEntries(
			a ? a.duties.map((d) => [d.dutyId, d.needed]) : duties.map((d) => [d.id, 1])
		);
		error = '';
		open = true;
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		error = '';
		try {
			const body = {
				title,
				place,
				note,
				startsOn,
				startsAt,
				endsAt: endsAt || null,
				recurrence: toRule(),
				until: repeat !== 'none' && until ? until : null,
				duties: Object.entries(needed).map(([dutyId, n]) => ({ dutyId, needed: n }))
			};
			const r = await apiFetch<{ removedSignups?: number }>(
				editing ? `${B}/appointments/${editing.id}` : `${B}/appointments`,
				{ method: editing ? 'PUT' : 'POST', body: JSON.stringify(body) }
			);
			open = false;
			toast.success(
				r.removedSignups
					? `Gespeichert – ${r.removedSignups} Eintragungen an entfallenen Terminen entfernt`
					: `Gespeichert: ${title}`
			);
			onchanged();
			await load();
		} catch (err) {
			error = message(err, 'Speichern fehlgeschlagen.');
		} finally {
			busy = false;
		}
	}

	let deleting = $state<Appointment | null>(null);
	let confirmOpen = $state(false);
	async function remove() {
		if (!deleting) return;
		try {
			await apiFetch(`${B}/appointments/${deleting.id}`, { method: 'DELETE' });
			toast.success(`Gelöscht: ${deleting.title}`);
			onchanged();
			await load();
		} catch (err) {
			toast.error(message(err, 'Löschen fehlgeschlagen.'));
		}
	}

	function toggleDuty(id: string, on: boolean) {
		const next = { ...needed };
		if (on) next[id] = 1;
		else delete next[id];
		needed = next;
	}
</script>

<div class="mb-3 flex justify-end">
	<Button onclick={() => edit(null)}
		><Plus class="size-4" aria-hidden="true" /> Termin anlegen</Button
	>
</div>

{#if loadError}
	<ErrorState message={loadError} onretry={load} />
{:else if !list}
	<LoadingState />
{:else if !list.length}
	<EmptyState
		title="Noch keine Termine"
		description="Lege zum Beispiel den Sonntagsgottesdienst an – wöchentlich, mit Küster und Lektor."
	/>
{:else}
	<ul class="divide-y rounded-lg border">
		{#each list as a (a.id)}
			<li class="flex flex-wrap items-center gap-3 px-4 py-3">
				<div class="min-w-0 flex-1">
					<p class="font-medium">{a.title}</p>
					<p class="text-sm text-muted-foreground">
						{a.recurrence
							? `${describeRecurrence(a.startsOn, a.recurrence)} ab ${formatDateDe(a.startsOn)}${a.until ? ` bis ${formatDateDe(a.until)}` : ''}`
							: formatDateDe(a.startsOn)},
						{a.startsAt}{a.endsAt ? `–${a.endsAt}` : ''} Uhr{a.place ? ` · ${a.place}` : ''}
					</p>
					<p class="text-sm text-muted-foreground">
						{a.duties
							.map((d) =>
								d.needed > 1 ? `${d.needed}× ${dutyName(d.dutyId)}` : dutyName(d.dutyId)
							)
							.join(', ')}
					</p>
				</div>
				<Button
					variant="ghost"
					size="icon"
					aria-label="{a.title} bearbeiten"
					onclick={() => edit(a)}
				>
					<Pencil class="size-4" aria-hidden="true" />
				</Button>
				<Button
					variant="ghost"
					size="icon"
					aria-label="{a.title} löschen"
					onclick={() => {
						deleting = a;
						confirmOpen = true;
					}}
				>
					<Trash class="size-4" aria-hidden="true" />
				</Button>
			</li>
		{/each}
	</ul>
{/if}

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-xl">
		<Dialog.Header>
			<Dialog.Title>{editing ? 'Termin bearbeiten' : 'Termin anlegen'}</Dialog.Title>
		</Dialog.Header>
		<form id="appt-form" class="grid gap-3 sm:grid-cols-2" onsubmit={save}>
			<div class="sm:col-span-2">
				<FormField label="Titel" id="a-title" required>
					<Input id="a-title" bind:value={title} maxlength={120} required />
				</FormField>
			</div>
			<FormField label="Datum (erster Termin)" id="a-date" required>
				<Input id="a-date" type="date" bind:value={startsOn} required />
			</FormField>
			<FormField label="Ort" id="a-place">
				<Input id="a-place" bind:value={place} maxlength={200} />
			</FormField>
			<FormField label="Beginn" id="a-start" required>
				<Input id="a-start" type="time" bind:value={startsAt} required />
			</FormField>
			<FormField label="Ende" id="a-end">
				<Input id="a-end" type="time" bind:value={endsAt} />
			</FormField>
			<FormField label="Wiederholung" id="a-repeat">
				<SelectField
					id="a-repeat"
					label="Wiederholung"
					options={repeatOptions}
					value={repeat}
					onchange={(v) => (repeat = v ?? 'none')}
				/>
			</FormField>
			{#if repeat !== 'none'}
				<FormField label="Wiederholen bis" id="a-until" hint="Leer = ohne Ende">
					<Input id="a-until" type="date" bind:value={until} min={startsOn} />
				</FormField>
			{/if}
			<fieldset class="space-y-2 sm:col-span-2">
				<legend class="mb-1 text-sm font-medium">Gebrauchte Dienste</legend>
				{#each duties as d (d.id)}
					<div class="flex flex-wrap items-center justify-between gap-2">
						<label class="flex items-center gap-2 text-sm">
							<Checkbox
								checked={d.id in needed}
								onCheckedChange={(v) => toggleDuty(d.id, v === true)}
							/>
							{d.name}
						</label>
						{#if d.id in needed}
							<NumberStepper
								label="Anzahl {d.name}"
								min={1}
								max={20}
								value={needed[d.id]}
								onchange={(v) => (needed = { ...needed, [d.id]: v })}
							/>
						{/if}
					</div>
				{/each}
			</fieldset>
			<div class="sm:col-span-2">
				<FormField label="Hinweis" id="a-note" hint="z. B. „mit Abendmahl“, „Taufe“">
					<Input id="a-note" bind:value={note} maxlength={1000} />
				</FormField>
			</div>
			{#if error}
				<p class="text-sm text-destructive sm:col-span-2" role="alert">{error}</p>
			{/if}
		</form>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => (open = false)}>Abbrechen</Button>
			<Button type="submit" form="appt-form" disabled={busy || !Object.keys(needed).length}
				>Speichern</Button
			>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>

<ConfirmDialog
	bind:open={confirmOpen}
	title="Termin „{deleting?.title}“ löschen?"
	description="Alle Termine dieser Reihe und ihre Eintragungen werden gelöscht. Einzelne Termine sagst du im Dienstplan ab."
	confirmLabel="Löschen"
	destructive
	onconfirm={remove}
/>
