<script lang="ts">
	// Gruppen der Gemeinde: Karten mit Treffzeit und Leitung; Klick öffnet die Details (Sheet) mit Mitgliederliste
	// für Leitung und Verwaltung. Bearbeiten in einem eigenen Dialog.
	import Clock from '@lucide/svelte/icons/clock';
	import Mail from '@lucide/svelte/icons/mail';
	import MapPin from '@lucide/svelte/icons/map-pin';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Phone from '@lucide/svelte/icons/phone';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Users from '@lucide/svelte/icons/users';
	import { toast } from 'svelte-sonner';
	import {
		ConfirmDialog,
		EmptyState,
		ErrorState,
		FormField,
		LoadingState,
		PageHeader
	} from '$lib/components/layout';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { ColorPicker } from '$lib/components/ui/color-picker';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import * as Sheet from '$lib/components/ui/sheet';
	import { Switch } from '$lib/components/ui/switch';
	import { Textarea } from '$lib/components/ui/textarea';
	import { ApiClientError, apiFetch } from '$lib/sdk/client';
	import type { GroupInfo, GroupMember, GroupsList, Leader } from '../schemas';
	import UserPicker from './UserPicker.svelte';

	const B = '/modules/groups';

	let data = $state<GroupsList | null>(null);
	let loadError = $state('');
	let filter = $state('');

	const message = (e: unknown, fallback: string) =>
		e instanceof ApiClientError ? e.message : fallback;

	async function load() {
		loadError = '';
		try {
			data = await apiFetch<GroupsList>(`${B}/groups`);
		} catch (e) {
			loadError = message(e, 'Gruppen konnten nicht geladen werden.');
		}
	}
	void load();

	const fold = (s: string) => s.toLocaleLowerCase('de');
	const visible = $derived(
		(data?.groups ?? []).filter((g) =>
			fold(`${g.name} ${g.category ?? ''} ${g.meeting ?? ''}`).includes(fold(filter.trim()))
		)
	);

	function replace(g: GroupInfo) {
		if (!data) return;
		const i = data.groups.findIndex((x) => x.id === g.id);
		data.groups = i < 0 ? [...data.groups, g] : data.groups.with(i, g);
	}

	// --- Details ------------------------------------------------------------------------------
	let detailOpen = $state(false);
	let selectedId = $state<string | null>(null);
	const selected = $derived(data?.groups.find((g) => g.id === selectedId) ?? null);
	let members = $state<GroupMember[] | null>(null);
	let membersError = $state('');

	async function openGroup(g: GroupInfo) {
		selectedId = g.id;
		detailOpen = true;
		members = null;
		membersError = '';
		if (!g.canEdit) return;
		try {
			members = await apiFetch<GroupMember[]>(`${B}/groups/${g.id}/members`);
		} catch (e) {
			membersError = message(e, 'Mitgliederliste konnte nicht geladen werden.');
		}
	}

	// --- Mitglied hinzufügen/ändern -----------------------------------------------------------
	let memberOpen = $state(false);
	let memberEdit = $state<GroupMember | null>(null);
	let mName = $state('');
	let mEmail = $state('');
	let mPhone = $state('');
	let mNote = $state('');
	let mError = $state('');
	let mBusy = $state(false);

	function editMember(m: GroupMember | null) {
		memberEdit = m;
		mName = m?.name ?? '';
		mEmail = m?.email ?? '';
		mPhone = m?.phone ?? '';
		mNote = m?.note ?? '';
		mError = '';
		memberOpen = true;
	}

	async function saveMember(e: SubmitEvent) {
		e.preventDefault();
		if (!selected) return;
		mBusy = true;
		mError = '';
		try {
			const body = JSON.stringify({ name: mName, email: mEmail, phone: mPhone, note: mNote });
			const saved = await apiFetch<GroupMember>(
				memberEdit
					? `${B}/groups/${selected.id}/members/${memberEdit.id}`
					: `${B}/groups/${selected.id}/members`,
				{ method: memberEdit ? 'PUT' : 'POST', body }
			);
			const list = members ?? [];
			members = memberEdit
				? list.map((m) => (m.id === saved.id ? saved : m))
				: [...list, saved].sort((a, b) => a.name.localeCompare(b.name, 'de'));
			if (!memberEdit) replace({ ...selected, memberCount: selected.memberCount + 1 });
			memberOpen = false;
		} catch (err) {
			mError = message(err, 'Speichern fehlgeschlagen.');
		} finally {
			mBusy = false;
		}
	}

	async function removeMember(m: GroupMember) {
		if (!selected) return;
		try {
			await apiFetch(`${B}/groups/${selected.id}/members/${m.id}`, { method: 'DELETE' });
			members = (members ?? []).filter((x) => x.id !== m.id);
			replace({ ...selected, memberCount: Math.max(0, selected.memberCount - 1) });
			toast.success(`Entfernt: ${m.name}`);
		} catch (err) {
			toast.error(message(err, 'Entfernen fehlgeschlagen.'));
		}
	}

	// --- Gruppe anlegen/ändern ----------------------------------------------------------------
	let editOpen = $state(false);
	let editing = $state<GroupInfo | null>(null);
	let f = $state({
		name: '',
		description: '',
		category: '',
		color: '#2563eb' as string | null,
		meeting: '',
		place: '',
		contactEmail: '',
		contactPhone: '',
		active: true
	});
	let leaders = $state<Leader[]>([]);
	let fError = $state('');
	let fBusy = $state(false);

	function editGroup(g: GroupInfo | null) {
		editing = g;
		f = {
			name: g?.name ?? '',
			description: g?.description ?? '',
			category: g?.category ?? '',
			color: g?.color ?? '#2563eb',
			meeting: g?.meeting ?? '',
			place: g?.place ?? '',
			contactEmail: g?.contactEmail ?? '',
			contactPhone: g?.contactPhone ?? '',
			active: g?.active ?? true
		};
		leaders = [...(g?.leaders ?? [])];
		fError = '';
		editOpen = true;
	}

	async function saveGroup(e: SubmitEvent) {
		e.preventDefault();
		fBusy = true;
		fError = '';
		try {
			let saved = await apiFetch<GroupInfo>(editing ? `${B}/groups/${editing.id}` : `${B}/groups`, {
				method: editing ? 'PUT' : 'POST',
				body: JSON.stringify(f)
			});
			const before = (editing?.leaders ?? []).map((l) => l.id).join();
			if (data?.canManage && before !== leaders.map((l) => l.id).join()) {
				saved = await apiFetch<GroupInfo>(`${B}/groups/${saved.id}/leaders`, {
					method: 'PUT',
					body: JSON.stringify({ userIds: leaders.map((l) => l.id) })
				});
			}
			replace(saved);
			editOpen = false;
			toast.success(editing ? `Gespeichert: ${saved.name}` : `Angelegt: ${saved.name}`);
		} catch (err) {
			fError = message(err, 'Speichern fehlgeschlagen.');
		} finally {
			fBusy = false;
		}
	}

	let confirmDelete = $state(false);
	async function deleteGroup() {
		if (!selected || !data) return;
		const g = selected;
		try {
			await apiFetch(`${B}/groups/${g.id}`, { method: 'DELETE' });
			data.groups = data.groups.filter((x) => x.id !== g.id);
			detailOpen = false;
			toast.success(`Gelöscht: ${g.name}`);
		} catch (err) {
			toast.error(message(err, 'Löschen fehlgeschlagen.'));
		}
	}

	const searchUsers = (q: string) => apiFetch<Leader[]>(`${B}/users?q=${encodeURIComponent(q)}`);
</script>

<PageHeader title="Gruppen" description="Gruppen und Kreise der Gemeinde">
	{#snippet actions()}
		{#if data?.canManage}
			<Button onclick={() => editGroup(null)}>
				<Plus class="size-4" aria-hidden="true" /> Gruppe anlegen
			</Button>
		{/if}
	{/snippet}
</PageHeader>

{#if loadError}
	<ErrorState message={loadError} onretry={load} />
{:else if !data}
	<LoadingState />
{:else if !data.groups.length}
	<EmptyState
		title="Noch keine Gruppen"
		description="Zum Beispiel Kirchenchor, Konfirmanden, Seniorenkreis, Jugendgruppe, Besuchsdienst."
	/>
{:else}
	<div class="mb-4 max-w-sm">
		<Input
			type="search"
			bind:value={filter}
			placeholder="Gruppe suchen …"
			aria-label="Gruppe suchen"
		/>
	</div>
	<ul class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
		{#each visible as g (g.id)}
			<li>
				<button
					type="button"
					class="flex h-full w-full flex-col gap-2 rounded-lg border border-l-4 bg-card p-4 text-left transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
					style:border-left-color={g.color ?? 'var(--border)'}
					onclick={() => openGroup(g)}
				>
					<span class="flex items-start justify-between gap-2">
						<span class="font-medium">{g.name}</span>
						{#if !g.active}
							<Badge variant="secondary">Pausiert</Badge>
						{/if}
					</span>
					{#if g.category}
						<span class="text-xs text-muted-foreground">{g.category}</span>
					{/if}
					{#if g.meeting}
						<span class="flex items-center gap-1.5 text-sm text-muted-foreground">
							<Clock class="size-3.5 shrink-0" aria-hidden="true" />
							{g.meeting}
						</span>
					{/if}
					<span class="mt-auto flex items-center gap-1.5 text-sm text-muted-foreground">
						<Users class="size-3.5 shrink-0" aria-hidden="true" />
						{g.leaders.length
							? `Leitung: ${g.leaders.map((l) => l.name).join(', ')}`
							: 'Ohne Leitung'}
						{#if g.canEdit}
							· {g.memberCount} in der Liste
						{/if}
					</span>
				</button>
			</li>
		{:else}
			<li class="text-sm text-muted-foreground">Keine Gruppe passt zur Suche.</li>
		{/each}
	</ul>
{/if}

<Sheet.Root bind:open={detailOpen}>
	<Sheet.Content class="w-full overflow-y-auto sm:max-w-lg">
		{#if selected}
			<Sheet.Header>
				<Sheet.Title class="flex items-center gap-2">
					<span
						class="size-3 shrink-0 rounded-full"
						style:background={selected.color ?? 'var(--muted-foreground)'}
						aria-hidden="true"
					></span>
					{selected.name}
				</Sheet.Title>
				{#if selected.category}
					<Sheet.Description>{selected.category}</Sheet.Description>
				{/if}
			</Sheet.Header>
			<div class="space-y-5 px-4 pb-6 text-sm">
				{#if selected.description}
					<p class="whitespace-pre-line">{selected.description}</p>
				{/if}
				<dl class="grid gap-2">
					{#if selected.meeting}
						<div class="flex gap-2">
							<dt><Clock class="size-4 text-muted-foreground" aria-label="Treffen" /></dt>
							<dd>{selected.meeting}</dd>
						</div>
					{/if}
					{#if selected.place}
						<div class="flex gap-2">
							<dt><MapPin class="size-4 text-muted-foreground" aria-label="Ort" /></dt>
							<dd>{selected.place}</dd>
						</div>
					{/if}
					{#if selected.contactEmail}
						<div class="flex gap-2">
							<dt><Mail class="size-4 text-muted-foreground" aria-label="E-Mail" /></dt>
							<dd>
								<a class="underline" href="mailto:{selected.contactEmail}"
									>{selected.contactEmail}</a
								>
							</dd>
						</div>
					{/if}
					{#if selected.contactPhone}
						<div class="flex gap-2">
							<dt><Phone class="size-4 text-muted-foreground" aria-label="Telefon" /></dt>
							<dd
								><a class="underline" href="tel:{selected.contactPhone}"
									>{selected.contactPhone}</a
								></dd
							>
						</div>
					{/if}
					<div class="flex gap-2">
						<dt><Users class="size-4 text-muted-foreground" aria-label="Leitung" /></dt>
						<dd>
							{selected.leaders.length
								? selected.leaders.map((l) => l.name).join(', ')
								: 'Noch keine Leitung'}
						</dd>
					</div>
				</dl>

				{#if selected.canEdit}
					<div class="flex flex-wrap gap-2">
						<Button variant="outline" onclick={() => editGroup(selected)}>
							<Pencil class="size-4" aria-hidden="true" /> Bearbeiten
						</Button>
						{#if data?.canManage}
							<Button
								variant="outline"
								class="text-destructive"
								onclick={() => (confirmDelete = true)}
							>
								<Trash class="size-4" aria-hidden="true" /> Löschen
							</Button>
						{/if}
					</div>

					<section class="space-y-2">
						<div class="flex items-center justify-between gap-2">
							<h3 class="font-medium">Mitgliederliste</h3>
							<Button size="sm" variant="outline" onclick={() => editMember(null)}>
								<Plus class="size-4" aria-hidden="true" /> Person
							</Button>
						</div>
						{#if membersError}
							<ErrorState message={membersError} compact />
						{:else if !members}
							<LoadingState />
						{:else if !members.length}
							<p class="text-muted-foreground">Noch niemand eingetragen.</p>
						{:else}
							<ul class="divide-y rounded-md border">
								{#each members as m (m.id)}
									<li class="flex items-center gap-2 px-3 py-2">
										<button
											type="button"
											class="min-w-0 flex-1 text-left"
											onclick={() => editMember(m)}
										>
											<span class="block truncate font-medium">{m.name}</span>
											<span class="block truncate text-xs text-muted-foreground">
												{[m.email, m.phone, m.note].filter(Boolean).join(' · ')}
											</span>
										</button>
										<Button
											variant="ghost"
											size="icon"
											aria-label="{m.name} entfernen"
											onclick={() => removeMember(m)}
										>
											<Trash class="size-4" aria-hidden="true" />
										</Button>
									</li>
								{/each}
							</ul>
						{/if}
					</section>
				{/if}
			</div>
		{/if}
	</Sheet.Content>
</Sheet.Root>

<Dialog.Root bind:open={editOpen}>
	<Dialog.Content class="sm:max-w-xl">
		<Dialog.Header>
			<Dialog.Title>{editing ? `${editing.name} bearbeiten` : 'Gruppe anlegen'}</Dialog.Title>
		</Dialog.Header>
		<form id="group-form" class="grid gap-3 sm:grid-cols-2" onsubmit={saveGroup}>
			<div class="sm:col-span-2">
				<FormField label="Name" id="g-name" required>
					<Input id="g-name" bind:value={f.name} maxlength={80} required />
				</FormField>
			</div>
			<FormField label="Art" id="g-cat" hint="z. B. Musik, Kinder & Jugend, Senioren">
				<Input id="g-cat" bind:value={f.category} maxlength={60} />
			</FormField>
			<FormField label="Farbe" id="g-color" hint="Für Raumplanung und Übersicht">
				<ColorPicker id="g-color" label="Farbe" bind:value={f.color} />
			</FormField>
			<div class="sm:col-span-2">
				<FormField label="Beschreibung" id="g-desc">
					<Textarea id="g-desc" bind:value={f.description} rows={3} maxlength={4000} />
				</FormField>
			</div>
			<FormField label="Treffen" id="g-meeting" hint="z. B. dienstags 19:30–21:00">
				<Input id="g-meeting" bind:value={f.meeting} maxlength={200} />
			</FormField>
			<FormField label="Ort" id="g-place">
				<Input id="g-place" bind:value={f.place} maxlength={200} />
			</FormField>
			<FormField label="Kontakt E-Mail" id="g-mail">
				<Input id="g-mail" type="email" bind:value={f.contactEmail} />
			</FormField>
			<FormField label="Kontakt Telefon" id="g-phone">
				<Input id="g-phone" type="tel" bind:value={f.contactPhone} maxlength={60} />
			</FormField>
			{#if data?.canManage}
				<div class="sm:col-span-2">
					<FormField
						label="Leitung"
						id="g-leaders"
						hint="Konten der Leitung: Sie pflegen die Gruppe und ihre Mitgliederliste."
					>
						<UserPicker id="g-leaders" bind:value={leaders} search={searchUsers} />
					</FormField>
				</div>
			{/if}
			<label class="flex items-center gap-2 text-sm sm:col-span-2">
				<Switch bind:checked={f.active} /> Gruppe trifft sich zurzeit
			</label>
			{#if fError}
				<p class="text-sm text-destructive sm:col-span-2" role="alert">{fError}</p>
			{/if}
		</form>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => (editOpen = false)}>Abbrechen</Button>
			<Button type="submit" form="group-form" disabled={fBusy}>Speichern</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={memberOpen}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>{memberEdit ? 'Eintrag ändern' : 'Person eintragen'}</Dialog.Title>
		</Dialog.Header>
		<form id="member-form" class="grid gap-3" onsubmit={saveMember}>
			<FormField label="Name" id="m-name" required>
				<Input id="m-name" bind:value={mName} maxlength={120} required />
			</FormField>
			<FormField label="E-Mail" id="m-mail">
				<Input id="m-mail" type="email" bind:value={mEmail} />
			</FormField>
			<FormField label="Telefon" id="m-phone">
				<Input id="m-phone" type="tel" bind:value={mPhone} maxlength={60} />
			</FormField>
			<FormField label="Notiz" id="m-note">
				<Input id="m-note" bind:value={mNote} maxlength={500} />
			</FormField>
			{#if mError}
				<p class="text-sm text-destructive" role="alert">{mError}</p>
			{/if}
		</form>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => (memberOpen = false)}>Abbrechen</Button>
			<Button type="submit" form="member-form" disabled={mBusy}>Speichern</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>

<ConfirmDialog
	bind:open={confirmDelete}
	title="Gruppe „{selected?.name}“ löschen?"
	description="Die Mitgliederliste wird mit gelöscht. In der Raumplanung bleibt die Gruppe an bestehenden Buchungen erhalten."
	confirmLabel="Löschen"
	destructive
	onconfirm={deleteGroup}
/>
