<script lang="ts">
	// Dienstplan: Tabelle Termine × Dienste für einen Monat. Wer für einen Dienst eingetragen ist, trägt sich mit
	// „Ich habe Zeit“ ein – auch wenn dort schon jemand steht (dann als Ersatz). Die Verwaltung pflegt zusätzlich
	// Termine und Personen in eigenen Reitern.
	import Ban from '@lucide/svelte/icons/ban';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Plus from '@lucide/svelte/icons/plus';
	import Repeat from '@lucide/svelte/icons/repeat';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import X from '@lucide/svelte/icons/x';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { ErrorState, LoadingState, PageHeader } from '$lib/components/layout';
	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import * as Tabs from '$lib/components/ui/tabs';
	import { ApiClientError, apiFetch, formatDateDe } from '$lib/sdk/client';
	import type { Helper, Plan, PlanRow, PlanSlot } from '../schemas';
	import AppointmentsTab from './AppointmentsTab.svelte';
	import PeopleTab from './PeopleTab.svelte';

	const B = '/modules/services';
	const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
	const MONTHS = [
		'Januar',
		'Februar',
		'März',
		'April',
		'Mai',
		'Juni',
		'Juli',
		'August',
		'September',
		'Oktober',
		'November',
		'Dezember'
	];

	const tab = $derived(page.url.searchParams.get('tab') ?? 'plan');
	/** Erster Tag des angezeigten Monats */
	const month = $derived.by(() => {
		const d = page.url.searchParams.get('date');
		const base = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : new Date().toISOString().slice(0, 10);
		return `${base.slice(0, 7)}-01`;
	});
	const monthEnd = $derived.by(() => {
		const [y, m] = month.split('-').map(Number);
		return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
	});
	const monthLabel = $derived(`${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`);

	function setParams(p: Record<string, string | null>) {
		const url = new URL(page.url);
		for (const [k, v] of Object.entries(p)) {
			if (v === null) url.searchParams.delete(k);
			else url.searchParams.set(k, v);
		}
		void goto(url, { replaceState: true, keepFocus: true, noScroll: true });
	}

	function shiftMonth(delta: number) {
		const [y, m] = month.split('-').map(Number);
		setParams({ date: new Date(Date.UTC(y!, m! - 1 + delta, 1)).toISOString().slice(0, 10) });
	}

	let plan = $state<Plan | null>(null);
	let error = $state('');
	let onlyMine = $state(false);
	let helpers = $state<Helper[]>([]);
	/** Zwischenspeicher je Monat: Monatswechsel zeigen sofort Bekanntes, frische Daten folgen */
	const cache = new Map<string, Plan>();

	const message = (e: unknown, fallback: string) =>
		e instanceof ApiClientError ? e.message : fallback;

	async function load(from = month, to = monthEnd) {
		error = '';
		const cached = cache.get(from);
		if (cached) plan = cached;
		try {
			const fresh = await apiFetch<Plan>(`${B}/plan?from=${from}&to=${to}`);
			cache.set(from, fresh);
			if (from === month) plan = fresh;
		} catch (e) {
			error = message(e, 'Dienstplan konnte nicht geladen werden.');
		}
	}

	$effect(() => {
		void load(month, monthEnd);
	});

	let helpersLoaded = false;
	$effect(() => {
		if (plan?.canManage && !helpersLoaded) {
			helpersLoaded = true;
			apiFetch<Helper[]>(`${B}/helpers`)
				.then((h) => (helpers = h))
				.catch(() => (helpersLoaded = false));
		}
	});

	const me = $derived((page.data.user as { id?: string } | null | undefined)?.id ?? null);
	const dutyName = (id: string) => plan?.duties.find((d) => d.id === id)?.name ?? 'Dienst';
	const rows = $derived(
		(plan?.rows ?? []).filter(
			(r) => !onlyMine || r.slots.some((s) => s.people.some((p) => p.userId === me))
		)
	);
	const past = (r: PlanRow) => !!plan && r.date < plan.today;
	const canSign = (r: PlanRow, s: PlanSlot) =>
		!r.cancelled &&
		!past(r) &&
		!!plan?.myDutyIds.includes(s.dutyId) &&
		!s.people.some((p) => p.userId === me);

	const weekday = (date: string) => WD[new Date(`${date}T12:00:00Z`).getUTCDay()];
	let busy = $state(false);

	async function act(fn: () => Promise<unknown>, done: string) {
		busy = true;
		try {
			await fn();
			cache.clear();
			await load();
			toast.success(done);
		} catch (e) {
			toast.error(message(e, 'Das hat nicht geklappt.'));
		} finally {
			busy = false;
		}
	}

	const signUp = (r: PlanRow, s: PlanSlot, userId: string | null = null, name?: string) =>
		act(
			() =>
				apiFetch(`${B}/signups`, {
					method: 'POST',
					body: JSON.stringify({
						appointmentId: r.appointmentId,
						date: r.date,
						dutyId: s.dutyId,
						userId
					})
				}),
			`${name ?? 'Du bist'} eingetragen: ${dutyName(s.dutyId)}, ${formatDateDe(r.date)}${
				s.people.length >= s.needed ? ' (als Ersatz)' : ''
			}`
		);

	const withdraw = (signupId: string, label: string) =>
		act(() => apiFetch(`${B}/signups/${signupId}`, { method: 'DELETE' }), `Ausgetragen: ${label}`);

	const setCancelled = (r: PlanRow, cancelled: boolean) =>
		act(
			() =>
				apiFetch(`${B}/appointments/${r.appointmentId}/cancel`, {
					method: 'POST',
					body: JSON.stringify({ date: r.date, cancelled })
				}),
			cancelled ? `Abgesagt: ${r.title} am ${formatDateDe(r.date)}` : 'Wieder eingeplant'
		);

	const candidates = (r: PlanRow, s: PlanSlot) =>
		helpers.filter(
			(h) => h.dutyIds.includes(s.dutyId) && !s.people.some((p) => p.userId === h.userId)
		);
</script>

<PageHeader title="Dienstplan" description="Küster- und Lektorendienste">
	{#snippet actions()}
		{#if tab === 'plan'}
			<div class="flex items-center gap-1">
				<Button
					variant="outline"
					size="icon"
					aria-label="Vorheriger Monat"
					onclick={() => shiftMonth(-1)}
				>
					<ChevronLeft class="size-4" aria-hidden="true" />
				</Button>
				<span class="min-w-36 text-center font-medium" aria-live="polite">{monthLabel}</span>
				<Button
					variant="outline"
					size="icon"
					aria-label="Nächster Monat"
					onclick={() => shiftMonth(1)}
				>
					<ChevronRight class="size-4" aria-hidden="true" />
				</Button>
				<Button variant="ghost" onclick={() => setParams({ date: null })}>Heute</Button>
			</div>
		{/if}
	{/snippet}
</PageHeader>

{#if plan?.canManage}
	<Tabs.Root
		value={tab}
		onValueChange={(v) => setParams({ tab: v === 'plan' ? null : v })}
		class="mb-4"
	>
		<Tabs.List variant="line">
			<Tabs.Trigger value="plan">Dienstplan</Tabs.Trigger>
			<Tabs.Trigger value="appointments">Termine</Tabs.Trigger>
			<Tabs.Trigger value="people">Personen</Tabs.Trigger>
		</Tabs.List>
	</Tabs.Root>
{/if}

{#if tab === 'appointments' && plan?.canManage}
	<AppointmentsTab
		duties={plan.duties}
		onchanged={() => {
			cache.clear();
			void load();
		}}
	/>
{:else if tab === 'people' && plan?.canManage}
	<PeopleTab
		duties={plan.duties}
		bind:helpers
		onchanged={() => {
			cache.clear();
			void load();
		}}
	/>
{:else if error && !plan}
	<ErrorState message={error} onretry={() => load()} />
{:else if !plan}
	<LoadingState />
{:else}
	<div class="mb-3 flex flex-wrap items-center justify-between gap-3">
		<label class="flex items-center gap-2 text-sm">
			<Checkbox bind:checked={onlyMine} /> Nur Termine, an denen ich eingetragen bin
		</label>
		{#if !plan.myDutyIds.length && !plan.canManage}
			<p class="text-sm text-muted-foreground">
				Du bist für keinen Dienst eingetragen – frag die Verwaltung.
			</p>
		{/if}
	</div>

	{#snippet slotCell(r: PlanRow, s: PlanSlot)}
		<div class="flex flex-col items-start gap-1">
			{#each s.people as p (p.signupId)}
				<span
					class={[
						'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-sm',
						p.backup ? 'text-muted-foreground' : 'bg-muted font-medium',
						p.userId === me && 'ring-1 ring-primary'
					]}
				>
					{p.name}{#if p.backup}
						<span class="text-xs">(Ersatz)</span>
					{/if}
					{#if (p.userId === me && !past(r)) || plan?.canManage}
						<button
							type="button"
							class="rounded p-0.5 hover:bg-background"
							aria-label="{p.name} austragen"
							disabled={busy}
							onclick={() => withdraw(p.signupId, p.userId === me ? dutyName(s.dutyId) : p.name)}
						>
							<X class="size-3.5" aria-hidden="true" />
						</button>
					{/if}
				</span>
			{/each}
			{#if s.people.length < s.needed && !r.cancelled}
				<span class="rounded-sm border border-warning-border bg-warning-muted px-1.5 text-xs">
					{s.needed - s.people.length === 1
						? 'noch frei'
						: `noch ${s.needed - s.people.length} frei`}
				</span>
			{/if}
			<div class="flex flex-wrap gap-1">
				{#if canSign(r, s)}
					<Button
						size="sm"
						variant={s.people.length < s.needed ? 'default' : 'outline'}
						disabled={busy}
						onclick={() => signUp(r, s)}
					>
						{s.people.length < s.needed ? 'Ich habe Zeit' : 'Als Ersatz'}
					</Button>
				{/if}
				{#if plan?.canManage && !r.cancelled && candidates(r, s).length}
					<DropdownMenu.Root>
						<DropdownMenu.Trigger>
							{#snippet child({ props })}
								<Button
									{...props}
									size="sm"
									variant="ghost"
									aria-label="Person für {dutyName(s.dutyId)} eintragen"
								>
									<Plus class="size-4" aria-hidden="true" />
								</Button>
							{/snippet}
						</DropdownMenu.Trigger>
						<DropdownMenu.Content align="start">
							{#each candidates(r, s) as h (h.userId)}
								<DropdownMenu.Item onclick={() => signUp(r, s, h.userId, h.name)}
									>{h.name}</DropdownMenu.Item
								>
							{/each}
						</DropdownMenu.Content>
					</DropdownMenu.Root>
				{/if}
			</div>
		</div>
	{/snippet}

	{#snippet rowTitle(r: PlanRow)}
		<span class={['font-medium', r.cancelled && 'line-through']}>{r.title}</span>
		{#if r.recurring}
			<Repeat class="inline size-3.5 text-muted-foreground" aria-label="wiederkehrend" />
		{/if}
		<span class="block text-xs text-muted-foreground">
			{r.startsAt}{r.endsAt ? `–${r.endsAt}` : ''} Uhr{r.place ? ` · ${r.place}` : ''}
			{#if r.cancelled}
				· <b>fällt aus</b>
			{/if}
		</span>
		{#if r.note}
			<span class="block text-xs text-muted-foreground">{r.note}</span>
		{/if}
		{#if plan?.canManage}
			<Button
				size="sm"
				variant="link"
				class="h-auto px-0 text-xs"
				disabled={busy}
				onclick={() => setCancelled(r, !r.cancelled)}
			>
				{#if r.cancelled}
					<RotateCcw class="size-3" aria-hidden="true" /> Wieder einplanen
				{:else}
					<Ban class="size-3" aria-hidden="true" /> Absagen
				{/if}
			</Button>
		{/if}
	{/snippet}

	{#if !rows.length}
		<p class="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
			{onlyMine
				? 'In diesem Monat bist du nirgends eingetragen.'
				: 'In diesem Monat gibt es keine Termine.'}
		</p>
	{:else}
		<!-- Desktop/Tablet: Tabelle -->
		<div class="hidden overflow-x-auto rounded-lg border md:block">
			<table class="w-full text-sm">
				<thead class="bg-muted/50 text-left">
					<tr>
						<th scope="col" class="w-28 px-3 py-2 font-medium">Datum</th>
						<th scope="col" class="px-3 py-2 font-medium">Termin</th>
						{#each plan.duties as d (d.id)}
							<th scope="col" class="px-3 py-2 font-medium">
								<span class="inline-flex items-center gap-1.5">
									<span
										class="size-2.5 rounded-full"
										style:background={d.color ?? 'var(--muted-foreground)'}
										aria-hidden="true"
									></span>
									{d.name}
								</span>
							</th>
						{/each}
					</tr>
				</thead>
				<tbody class="divide-y">
					{#each rows as r (`${r.appointmentId}|${r.date}`)}
						<tr
							class={[
								past(r) && 'opacity-60',
								r.cancelled && 'bg-muted/30',
								r.date === plan.today && 'bg-primary/5'
							]}
						>
							<td class="px-3 py-2 align-top whitespace-nowrap">
								<span class="text-muted-foreground">{weekday(r.date)}</span>
								{formatDateDe(r.date)}
							</td>
							<td class="px-3 py-2 align-top">{@render rowTitle(r)}</td>
							{#each plan.duties as d (d.id)}
								{@const s = r.slots.find((x) => x.dutyId === d.id)}
								<td class="px-3 py-2 align-top">
									{#if s}
										{@render slotCell(r, s)}
									{:else}
										<span class="text-muted-foreground" aria-label="nicht gebraucht">–</span>
									{/if}
								</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		<!-- Handy: Karten -->
		<ul class="space-y-3 md:hidden">
			{#each rows as r (`${r.appointmentId}|${r.date}`)}
				<li
					class={['rounded-lg border p-3', past(r) && 'opacity-60', r.cancelled && 'bg-muted/30']}
				>
					<p class="mb-1 text-sm text-muted-foreground"
						>{weekday(r.date)}, {formatDateDe(r.date)}</p
					>
					{@render rowTitle(r)}
					<dl class="mt-2 grid gap-2">
						{#each r.slots as s (s.dutyId)}
							<div>
								<dt class="text-xs font-medium text-muted-foreground">{dutyName(s.dutyId)}</dt>
								<dd>{@render slotCell(r, s)}</dd>
							</div>
						{/each}
					</dl>
				</li>
			{/each}
		</ul>
	{/if}
{/if}
