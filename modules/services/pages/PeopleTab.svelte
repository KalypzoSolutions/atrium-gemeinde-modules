<script lang="ts">
	// Wer welchen Dienst übernehmen kann. Eingetragene Personen bekommen automatisch die Rolle „Küster & Lektoren“
	// und damit Zugang zum Dienstplan. Darunter die Dienste selbst (Küster, Lektor, …); `onchanged` lädt den Plan
	// samt Diensten neu.
	import Plus from '@lucide/svelte/icons/plus';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { toast } from 'svelte-sonner';
	import { ConfirmDialog } from '$lib/components/layout';
	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { Input } from '$lib/components/ui/input';
	import { ApiClientError, apiFetch } from '$lib/sdk/client';
	import type { Duty, Helper } from '../schemas';

	let {
		duties,
		helpers = $bindable([]),
		onchanged
	}: { duties: Duty[]; helpers: Helper[]; onchanged: () => void } = $props();

	const B = '/modules/services';
	const message = (e: unknown, fallback: string) =>
		e instanceof ApiClientError ? e.message : fallback;

	async function setDuties(h: Helper, dutyIds: string[]) {
		try {
			await apiFetch(`${B}/helpers/${encodeURIComponent(h.userId)}`, {
				method: 'PUT',
				body: JSON.stringify({ dutyIds })
			});
			helpers = dutyIds.length
				? helpers.some((x) => x.userId === h.userId)
					? helpers.map((x) => (x.userId === h.userId ? { ...x, dutyIds } : x))
					: [...helpers, { ...h, dutyIds }].sort((a, b) => a.name.localeCompare(b.name, 'de'))
				: helpers.filter((x) => x.userId !== h.userId);
			if (!dutyIds.length) toast.success(`${h.name} ausgetragen – Zugang zum Dienstplan entfällt`);
			onchanged();
		} catch (e) {
			toast.error(message(e, 'Speichern fehlgeschlagen.'));
		}
	}

	const toggle = (h: Helper, dutyId: string, on: boolean) =>
		setDuties(h, on ? [...h.dutyIds, dutyId] : h.dutyIds.filter((d) => d !== dutyId));

	// --- Person hinzufügen --------------------------------------------------------------------
	let query = $state('');
	let hits = $state<{ id: string; name: string }[]>([]);
	let timer: ReturnType<typeof setTimeout> | undefined;
	function search() {
		clearTimeout(timer);
		const q = query.trim();
		if (q.length < 2) {
			hits = [];
			return;
		}
		timer = setTimeout(async () => {
			const found = await apiFetch<{ id: string; name: string }[]>(
				`${B}/users?q=${encodeURIComponent(q)}`
			).catch(() => []);
			hits = found.filter((u) => !helpers.some((h) => h.userId === u.id));
		}, 200);
	}
	async function add(u: { id: string; name: string }) {
		query = '';
		hits = [];
		await setDuties(
			{ userId: u.id, name: u.name, dutyIds: [] },
			duties.map((d) => d.id)
		);
		toast.success(`${u.name} eingetragen – hat jetzt Zugang zum Dienstplan`);
	}

	// --- Dienste ------------------------------------------------------------------------------
	let newDuty = $state('');
	async function addDuty(e: SubmitEvent) {
		e.preventDefault();
		try {
			await apiFetch<Duty>(`${B}/duties`, {
				method: 'POST',
				body: JSON.stringify({ name: newDuty })
			});
			newDuty = '';
			onchanged();
		} catch (err) {
			toast.error(message(err, 'Anlegen fehlgeschlagen.'));
		}
	}

	let deleting = $state<Duty | null>(null);
	let confirmOpen = $state(false);
	async function removeDuty() {
		if (!deleting) return;
		const d = deleting;
		try {
			await apiFetch(`${B}/duties/${d.id}`, { method: 'DELETE' });
			helpers = helpers
				.map((h) => ({ ...h, dutyIds: h.dutyIds.filter((x) => x !== d.id) }))
				.filter((h) => h.dutyIds.length);
			onchanged();
		} catch (err) {
			toast.error(message(err, 'Löschen fehlgeschlagen.'));
		}
	}
</script>

<section class="space-y-3">
	<p class="max-w-prose text-sm text-muted-foreground">
		Wer hier eingetragen ist, bekommt automatisch die Rolle „Küster &amp; Lektoren“ und kann sich im
		Dienstplan eintragen. Personen ohne Konto lädst du zuerst unter Administration → Benutzer ein.
	</p>
	<div class="relative max-w-sm">
		<Input
			bind:value={query}
			oninput={search}
			placeholder="Person suchen und hinzufügen …"
			aria-label="Person suchen und hinzufügen"
			autocomplete="off"
		/>
		{#if hits.length}
			<ul
				class="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-md border bg-popover shadow-md"
			>
				{#each hits as u (u.id)}
					<li>
						<button
							type="button"
							class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted"
							onclick={() => add(u)}
						>
							<Plus class="size-4" aria-hidden="true" />{u.name}
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	</div>

	{#if !helpers.length}
		<p class="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
			Noch niemand eingetragen.
		</p>
	{:else}
		<div class="overflow-x-auto rounded-lg border">
			<table class="w-full text-sm">
				<thead class="bg-muted/50 text-left">
					<tr>
						<th scope="col" class="px-3 py-2 font-medium">Person</th>
						{#each duties as d (d.id)}
							<th scope="col" class="px-3 py-2 text-center font-medium">{d.name}</th>
						{/each}
						<th scope="col" class="w-12 px-3 py-2"><span class="sr-only">Austragen</span></th>
					</tr>
				</thead>
				<tbody class="divide-y">
					{#each helpers as h (h.userId)}
						<tr>
							<td class="px-3 py-2">{h.name}</td>
							{#each duties as d (d.id)}
								<td class="px-3 py-2 text-center">
									<Checkbox
										aria-label="{h.name}: {d.name}"
										checked={h.dutyIds.includes(d.id)}
										onCheckedChange={(v) => toggle(h, d.id, v === true)}
									/>
								</td>
							{/each}
							<td class="px-3 py-2">
								<Button
									variant="ghost"
									size="icon"
									aria-label="{h.name} austragen"
									onclick={() => setDuties(h, [])}
								>
									<Trash class="size-4" aria-hidden="true" />
								</Button>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>

<section class="mt-8 space-y-3">
	<h2 class="text-base font-medium">Dienste</h2>
	<ul class="flex flex-wrap gap-2">
		{#each duties as d (d.id)}
			<li class="flex items-center gap-1 rounded-full border py-0.5 pr-1 pl-3 text-sm">
				<span
					class="size-2.5 rounded-full"
					style:background={d.color ?? 'var(--muted-foreground)'}
					aria-hidden="true"
				></span>
				{d.name}
				<Button
					variant="ghost"
					size="icon"
					class="size-6 rounded-full"
					aria-label="Dienst {d.name} löschen"
					onclick={() => {
						deleting = d;
						confirmOpen = true;
					}}
				>
					<Trash class="size-3.5" aria-hidden="true" />
				</Button>
			</li>
		{/each}
	</ul>
	<form class="flex max-w-sm gap-2" onsubmit={addDuty}>
		<Input
			bind:value={newDuty}
			maxlength={60}
			placeholder="z. B. Organist"
			aria-label="Neuer Dienst"
		/>
		<Button type="submit" variant="outline" disabled={!newDuty.trim()}>Hinzufügen</Button>
	</form>
</section>

<ConfirmDialog
	bind:open={confirmOpen}
	title="Dienst „{deleting?.name}“ löschen?"
	description="Der Dienst verschwindet aus allen Terminen, alle Eintragungen dafür werden gelöscht."
	confirmLabel="Löschen"
	destructive
	onconfirm={removeDuty}
/>
