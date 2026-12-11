<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Info from '@lucide/svelte/icons/info';
	import Lock from '@lucide/svelte/icons/lock';
	import Pin from '@lucide/svelte/icons/pin';
	import Plus from '@lucide/svelte/icons/plus';
	import Repeat from '@lucide/svelte/icons/repeat';
	import Settings from '@lucide/svelte/icons/settings';
	import X from '@lucide/svelte/icons/x';
	// Belegungsplan als Kalender: Woche (Tage × Uhrzeit, Standard), Monat (Core-`MonthCalendar`), Tag (Räume × Uhrzeit,
	// Drag & Drop der Raumverwaltung), „Meine Buchungen“. Raumfilter als Chips (`?room=a,b`). Auf dem Handy Listen je Tag.
	// Tempo: geladen wird je Monatsraster (eine Anfrage für Woche/Tag/Monat), zwischengespeichert, Nachbarmonate
	// vorgeladen; nach Änderungen wird der Zwischenspeicher verworfen und nur der sichtbare Monat neu geholt.
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		type CalendarItem,
		EmptyState,
		ErrorState,
		LoadingState,
		MonthCalendar,
		PageHeader,
		toastWithUndo
	} from '$lib/components/layout';
	import * as Alert from '$lib/components/ui/alert';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { SelectField } from '$lib/components/ui/select-field';
	import * as Tabs from '$lib/components/ui/tabs';
	import { apiFetch, can } from '$lib/sdk/client';
	import { addDays, formatDateDe, todayBerlin } from '$lib/sdk/dates';
	import { type DropTarget, type Occurrence, PERM_CREATE, PERM_MANAGE } from '../schemas';
	import BookingDialog from './BookingDialog.svelte';
	import { layoutDay, monthWindow, nowMinutesBerlin, shiftMonthStart } from './calendar';
	import HeatMeter from './HeatMeter.svelte';
	import {
		blockStyle,
		dayLabel,
		errorInfo,
		groupColor,
		isDate,
		mondayOf,
		type RoomsMeta,
		toMinutes,
		WEEKDAY_SHORT
	} from './helpers';
	import SwapDialog from './SwapDialog.svelte';

	const permissions = $derived((page.data.permissions ?? []) as string[]);
	const canCreate = $derived(can(permissions, PERM_CREATE));
	const canManage = $derived(can(permissions, PERM_MANAGE));

	// --- Stammdaten (parallel zur Belegung) ---------------------------------------------------
	let meta = $state<RoomsMeta | null>(null);
	let metaError = $state('');
	async function loadMeta() {
		metaError = '';
		try {
			meta = await apiFetch<RoomsMeta>('/modules/rooms/meta');
		} catch (e) {
			metaError = errorInfo(e, 'Räume konnten nicht geladen werden.').message;
		}
	}
	$effect(() => {
		void loadMeta();
	});

	// --- Zustand aus der URL -----------------------------------------------------------------
	type View = 'day' | 'week' | 'month' | 'mine';
	const VIEWS: View[] = ['day', 'week', 'month', 'mine'];
	const params = $derived(page.url.searchParams);
	const view = $derived<View>(VIEWS.find((v) => v === params.get('view')) ?? 'week');
	// „heute“ im Browser (Europe/Berlin) statt aus /meta: die Belegung muss nicht auf /meta warten
	const today = todayBerlin();
	const date = $derived(isDate(params.get('date')) ? params.get('date')! : today);
	const selRooms = $derived(new Set((params.get('room') ?? '').split(',').filter(Boolean)));
	const groupFilter = $derived(params.get('group'));

	function setParams(values: Record<string, string | null>) {
		const url = new URL(page.url);
		for (const [k, v] of Object.entries(values)) {
			if (v) url.searchParams.set(k, v);
			else url.searchParams.delete(k);
		}
		void goto(url, { keepFocus: true, noScroll: true, replaceState: true });
	}

	function toggleRoom(id: string) {
		const next = new Set(selRooms);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		const all = meta?.rooms.every((r) => next.has(r.id));
		setParams({ room: all ? null : [...next].join(',') });
	}

	// --- Belegung: je Monatsraster laden, zwischenspeichern, Nachbarn vorladen ------------------
	const FRESH_MS = 60_000;
	const cache = new Map<string, { items: Occurrence[]; at: number }>();
	const inflight = new Map<string, Promise<Occurrence[]>>();
	let generation = 0;

	const winKey = $derived(view === 'mine' ? 'mine' : date.slice(0, 7));

	function fetchWin(key: string): Promise<Occurrence[]> {
		const running = inflight.get(key);
		if (running) return running;
		const w = key === 'mine' ? { from: today, to: addDays(today, 90) } : monthWindow(`${key}-01`);
		const q = new URLSearchParams({ from: w.from, to: w.to });
		if (key === 'mine') q.set('mine', '1');
		const gen = generation;
		const p = apiFetch<Occurrence[]>(`/modules/rooms/occurrences?${q}`)
			.then((list) => {
				if (gen === generation) cache.set(key, { items: list, at: Date.now() });
				return list;
			})
			.finally(() => {
				if (inflight.get(key) === p) inflight.delete(key);
			});
		inflight.set(key, p);
		return p;
	}

	function prefetch(key: string) {
		if (key === 'mine') return;
		for (const d of [-1, 1]) {
			const k = monthWindow(shiftMonthStart(`${key}-01`, d)).key;
			if (!cache.has(k)) fetchWin(k).catch(() => {});
		}
	}

	let items = $state<Occurrence[]>([]);
	let itemsKey = $state('');
	let loadError = $state('');
	let version = $state(0);
	let seq = 0;

	function show(key: string) {
		const s = ++seq;
		const hit = cache.get(key);
		if (hit) {
			items = hit.items;
			itemsKey = key;
			if (Date.now() - hit.at < FRESH_MS) {
				prefetch(key);
				return;
			}
		}
		// nicht im Speicher oder veraltet: laden (Veraltetes bleibt bis dahin sichtbar)
		loadError = '';
		fetchWin(key)
			.then((list) => {
				if (s !== seq) return;
				items = list;
				itemsKey = key;
				prefetch(key);
			})
			.catch((e) => {
				if (s === seq) loadError = errorInfo(e, 'Belegung konnte nicht geladen werden.').message;
			});
	}

	$effect(() => {
		void version;
		show(winKey);
	});

	/** Nach Änderungen: alles verwerfen, sichtbaren Monat neu holen (bisherige Anzeige bleibt bis dahin stehen) */
	function refresh() {
		generation++;
		cache.clear();
		inflight.clear();
		version++;
	}

	const ready = $derived(itemsKey === winKey);
	const range = $derived.by(() => {
		if (view === 'week') {
			const from = mondayOf(date);
			return { from, to: addDays(from, 6) };
		}
		if (view === 'day') return { from: date, to: date };
		if (view === 'month') return monthWindow(date);
		return { from: today, to: addDays(today, 90) };
	});
	const roomOk = (o: Occurrence) => !selRooms.size || (!!o.roomId && selRooms.has(o.roomId));
	const visible = $derived(
		ready
			? items.filter(
					(o) =>
						o.date >= range.from &&
						o.date <= range.to &&
						(view === 'mine' || roomOk(o)) &&
						(!groupFilter || o.groupId === groupFilter)
				)
			: []
	);
	const visibleRooms = $derived(
		(meta?.rooms ?? []).filter((r) => !selRooms.size || selRooms.has(r.id))
	);
	/** Raumname im Block, solange mehr als ein Raum zu sehen ist */
	const showRoom = $derived(selRooms.size !== 1);
	const unassigned = $derived(visible.filter((o) => o.planned && !o.roomId));
	const autoMoved = $derived(visible.filter((o) => o.moved && o.moved.kind === 'auto'));
	const weekDays = $derived(
		view === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(range.from, i)) : []
	);
	const byDate = $derived.by(() => {
		const map = new Map<string, Occurrence[]>();
		for (const o of visible) {
			const list = map.get(o.date) ?? [];
			list.push(o);
			map.set(o.date, list);
		}
		return map;
	});
	const monthItems = $derived<CalendarItem[]>(
		view === 'month'
			? visible.map((o) => ({
					id: o.bookingId,
					key: o.key,
					title: showRoom ? `${o.title} · ${o.roomName ?? 'ohne Raum'}` : o.title,
					color: o.roomId ? o.groupColor : 'var(--color-destructive)',
					startsOn: o.date,
					startsTime: o.startsAt,
					endsTime: o.endsAt,
					recurring: o.recurring
				}))
			: []
	);

	// --- Zeitraster (Woche und Tag) --------------------------------------------------------------
	const PX_PER_MIN = 0.8; // 48 px je Stunde
	const hours = $derived.by(() => {
		let start = 7 * 60;
		let end = 22 * 60;
		for (const o of visible) {
			start = Math.min(start, Math.floor(toMinutes(o.startsAt) / 60) * 60);
			end = Math.max(end, Math.ceil(toMinutes(o.endsAt) / 60) * 60);
		}
		return {
			start,
			end,
			height: (end - start) * PX_PER_MIN,
			list: Array.from({ length: (end - start) / 60 }, (_, i) => start / 60 + i)
		};
	});
	const y = (minutes: number) => (minutes - hours.start) * PX_PER_MIN;

	let nowMin = $state(nowMinutesBerlin());
	$effect(() => {
		const t = setInterval(() => (nowMin = nowMinutesBerlin()), 60_000);
		return () => clearInterval(t);
	});
	const showNow = $derived(nowMin >= hours.start && nowMin <= hours.end);

	// --- Drag & Drop (Raumverwaltung, Tagesansicht) ----------------------------------------------
	type Drag = { occ: Occurrence; targets: Map<string, DropTarget> | null };
	let drag = $state<Drag | null>(null);
	let pending = $state<{ occ: Occurrence; roomId: string } | null>(null);
	let pendingScope = $state<'one' | 'following'>('one');
	let placeOpen = $state(false);
	let placeBusy = $state(false);
	let placeError = $state('');

	const draggable = (o: Occurrence) => canManage && o.planned && o.date >= today;

	async function startDrag(e: DragEvent, o: Occurrence) {
		if (!draggable(o)) {
			e.preventDefault();
			return;
		}
		e.dataTransfer?.setData('text/plain', o.key);
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
		drag = { occ: o, targets: null };
		try {
			const list = await apiFetch<DropTarget[]>(
				`/modules/rooms/bookings/${o.bookingId}/occurrences/${o.date}/targets`
			);
			if (drag?.occ.key === o.key) {
				drag = { occ: o, targets: new Map(list.map((t) => [t.roomId, t])) };
			}
		} catch {
			drag = null;
		}
	}

	const targetIn = (d: Drag | null, roomId: string): DropTarget | null =>
		d && d.occ.date === date ? (d.targets?.get(roomId) ?? null) : null;

	function over(e: DragEvent, roomId: string) {
		if (targetIn(drag, roomId)?.ok) {
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		}
	}

	function drop(e: DragEvent, roomId: string) {
		e.preventDefault();
		const current = drag;
		drag = null;
		if (!current || !targetIn(current, roomId)?.ok) return;
		pending = { occ: current.occ, roomId };
		pendingScope = 'one';
		placeError = '';
		if (current.occ.recurring || current.occ.mode === 'fixed') placeOpen = true;
		else void place();
	}

	const roomName = (id: string | null) => meta?.rooms.find((r) => r.id === id)?.name ?? 'Raum';

	async function place() {
		const p = pending;
		if (!p) return;
		const scope = pendingScope;
		placeBusy = true;
		placeError = '';
		const url = `/modules/rooms/bookings/${p.occ.bookingId}/occurrences/${p.occ.date}/room`;
		// sofort anzeigen, Server bestätigt danach
		const before = items;
		items = items.map((o) =>
			o.key === p.occ.key ? { ...o, roomId: p.roomId, roomName: roomName(p.roomId) } : o
		);
		try {
			await apiFetch(url, {
				method: 'PUT',
				body: JSON.stringify({ roomId: p.roomId, scope, confirmFixed: true })
			});
			placeOpen = false;
			pending = null;
			refresh();
			const from = p.occ.roomId;
			toastWithUndo({
				message: `„${p.occ.title}“ → ${roomName(p.roomId)} verschoben. Die Gruppe wird benachrichtigt.`,
				undo: async () => {
					if (from) {
						await apiFetch(url, {
							method: 'PUT',
							body: JSON.stringify({ roomId: from, scope, confirmFixed: true })
						});
					}
				},
				onundone: refresh
			});
		} catch (err) {
			items = before;
			placeError = errorInfo(err, 'Verschieben fehlgeschlagen.').message;
			placeOpen = true;
		} finally {
			placeBusy = false;
		}
	}

	// --- Dialoge ---------------------------------------------------------------------------------
	let dialogOpen = $state(false);
	let dialogBooking = $state<string | null>(null);
	let dialogDate = $state<string | null>(null);
	let dialogInitial = $state<{
		startsOn?: string;
		startsAt?: string;
		roomId?: string | null;
	} | null>(null);
	let swapOpen = $state(false);
	let swapId = $state<string | null>(null);

	function openBooking(o: Occurrence) {
		dialogBooking = o.bookingId;
		dialogDate = o.date;
		dialogInitial = null;
		dialogOpen = true;
	}

	function newBooking(
		initial: { startsOn?: string; startsAt?: string; roomId?: string | null } = {}
	) {
		dialogBooking = null;
		dialogDate = null;
		dialogInitial = { startsOn: date >= today ? date : today, ...initial };
		dialogOpen = true;
	}

	/** Klick auf eine freie Stelle im Raster: Buchung an diesem Tag zur angeklickten halben Stunde */
	function slotClick(e: MouseEvent, d: string, roomId: string | null) {
		if (!canCreate || e.target !== e.currentTarget || drag || d < today) return;
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const minutes = hours.start + Math.floor((e.clientY - rect.top) / PX_PER_MIN / 30) * 30;
		const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
		const mm = String(minutes % 60).padStart(2, '0');
		newBooking({
			startsOn: d,
			startsAt: `${hh}:${mm}`,
			roomId: roomId ?? (selRooms.size === 1 ? [...selRooms][0] : null)
		});
	}

	// Deep-Links `?booking=<id>` und `?swap=<id>` (Suche, Benachrichtigung, Dashboard)
	$effect(() => {
		const id = params.get('booking');
		const swap = params.get('swap');
		if (!meta) return;
		if (id) {
			dialogBooking = id;
			dialogDate = isDate(params.get('date')) ? params.get('date') : null;
			dialogInitial = null;
			dialogOpen = true;
			setParams({ booking: null });
		} else if (swap) {
			swapId = swap;
			swapOpen = true;
			setParams({ swap: null });
		}
	});

	function step(dir: number) {
		const next = addDays(date, view === 'week' ? 7 * dir : dir);
		setParams({ date: next === today ? null : next });
	}

	const groupOptions = $derived((meta?.groups ?? []).map((g) => ({ value: g.id, label: g.name })));
	const dayNumber = (d: string) => Number(d.slice(8, 10));
	const rangeLabel = $derived(
		view === 'week' ? `${formatDateDe(range.from)} – ${formatDateDe(range.to)}` : dayLabel(date)
	);
	const chipClass = (active: boolean) => [
		'h-8 shrink-0 rounded-full border px-3 text-sm font-medium transition-colors pointer-coarse:h-10',
		'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
		active ? 'border-link bg-link/10 text-link' : 'bg-background hover:bg-muted'
	];
	const HATCH =
		'bg-[repeating-linear-gradient(135deg,var(--color-muted)_0_6px,transparent_6px_12px)]';
	const SCOPES = [
		{ v: 'one', l: 'Nur diesen Termin', h: 'Die anderen Termine bleiben, wo sie sind.' },
		{ v: 'following', l: 'Diesen und alle folgenden', h: 'Der Raum wird zum Wunschraum der Serie.' }
	] as const;
</script>

{#snippet block(o: Occurrence, withRoom: boolean)}
	<button
		type="button"
		draggable={view === 'day' && draggable(o)}
		ondragstart={(e) => startDrag(e, o)}
		ondragend={() => (drag = null)}
		onclick={() => openBooking(o)}
		class={[
			'flex h-full w-full min-w-0 flex-col items-start overflow-hidden rounded-md border border-l-4 bg-card px-1.5 py-0.5 text-left text-xs leading-tight shadow-xs',
			'hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
			view === 'day' && draggable(o) && 'cursor-grab active:cursor-grabbing',
			o.moved && 'outline-1 -outline-offset-1 outline-warning outline-dashed',
			drag?.occ.key === o.key && 'opacity-40'
		]}
		style={blockStyle(o.roomId ? o.groupColor : 'var(--color-destructive)')}
		title="{o.title}, {o.startsAt}–{o.endsAt}, {o.roomName ??
			'ohne Raum'}, {o.persons} Personen{o.groupName ? ` · ${o.groupName}` : ''}"
	>
		<span class="flex w-full min-w-0 items-center gap-1 font-semibold">
			{#if o.recurring}
				<Repeat class="size-3 shrink-0" aria-label="Serie" />
			{/if}
			{#if o.mode === 'fixed'}
				<Lock class="size-3 shrink-0" aria-label="fest" />
			{/if}
			{#if o.pinned}
				<Pin class="size-3 shrink-0" aria-label="von Hand gesetzt" />
			{/if}
			<span class="truncate">{o.title}</span>
		</span>
		<span class="w-full truncate text-muted-foreground tabular-nums">
			{o.startsAt}–{o.endsAt}
			{#if o.moved}
				<span class="text-warning"> · verlegt</span>
			{/if}
		</span>
		{#if withRoom || !o.roomId}
			<span
				class={[
					'w-full truncate',
					o.roomId ? 'text-muted-foreground' : 'font-medium text-destructive'
				]}
			>
				{o.roomName ?? (o.planned ? 'Ohne Raum' : 'Raum folgt')}
			</span>
		{/if}
	</button>
{/snippet}

{#snippet hourLines()}
	{#each hours.list as h (h)}
		<div
			class="pointer-events-none absolute inset-x-0 border-t border-dashed border-border/60"
			style:top="{y(h * 60)}px"
		></div>
	{/each}
{/snippet}

{#snippet hourLabels()}
	<div class="relative" style:height="{hours.height}px">
		{#each hours.list as h (h)}
			<div
				class={[
					'absolute right-1.5 text-xs text-muted-foreground tabular-nums',
					h * 60 > hours.start && '-translate-y-1/2'
				]}
				style:top="{y(h * 60)}px"
			>
				{String(h).padStart(2, '0')}:00
			</div>
		{/each}
	</div>
{/snippet}

{#snippet nowLine()}
	<div
		class="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-destructive"
		style:top="{y(nowMin)}px"
		aria-hidden="true"
	>
		<span class="absolute -top-[5px] -left-1 size-2 rounded-full bg-destructive"></span>
	</div>
{/snippet}

{#snippet dropHint(t: DropTarget | null)}
	{#if t && !t.current}
		<span
			class={[
				'pointer-events-none absolute inset-x-1 bottom-1 z-10 flex items-center gap-1 rounded-md border px-1.5 py-1 text-xs leading-tight',
				t.ok
					? 'border-success-border bg-success-muted font-semibold text-success'
					: 'bg-background text-muted-foreground'
			]}
		>
			{#if t.ok}
				<Check class="size-3 shrink-0" />
			{:else}
				<X class="size-3 shrink-0" />
			{/if}
			{t.label}
		</span>
	{/if}
{/snippet}

{#snippet dayList(d: string, list: Occurrence[])}
	<section>
		<h2 class="mb-1 text-sm font-semibold">
			<button
				type="button"
				class="hover:underline"
				onclick={() => setParams({ view: 'day', date: d })}
			>
				{dayLabel(d)}
			</button>
		</h2>
		{#if list.length}
			<ul class="divide-y rounded-lg border">
				{#each list as o (o.key)}
					<li>
						<button
							type="button"
							class="grid w-full grid-cols-[3.25rem_1fr] gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted"
							onclick={() => openBooking(o)}
						>
							<span class="text-xs leading-tight text-muted-foreground tabular-nums">
								{o.startsAt}<br />{o.endsAt}
							</span>
							<span
								class="min-w-0 border-l-4 pl-2"
								style:border-left-color={groupColor(
									o.roomId ? o.groupColor : 'var(--color-destructive)'
								)}
							>
								<span class="flex items-center gap-1 font-semibold">
									{#if o.recurring}
										<Repeat class="size-3.5 shrink-0" aria-label="Serie" />
									{/if}
									<span class="truncate">{o.title}</span>
								</span>
								<span class="block text-xs text-muted-foreground">
									<span class={o.roomId ? '' : 'font-medium text-destructive'}>
										{o.roomName ?? (o.planned ? 'Ohne Raum' : 'Raum folgt')}
									</span>
									· {o.persons} Pers.{o.groupName ? ` · ${o.groupName}` : ''}
									{#if o.moved}
										<span class="text-warning"> · verlegt</span>
									{/if}
									{#if view !== 'mine'}
										· {o.ownerName}
									{/if}
								</span>
							</span>
						</button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text-sm text-muted-foreground">Keine Buchungen</p>
		{/if}
	</section>
{/snippet}

<PageHeader title="Räume" description="Belegungsplan und Raumbuchung">
	{#snippet actions()}
		{#if canManage}
			<Button variant="outline" href="/modules/rooms/admin">
				<Settings class="size-4" aria-hidden="true" /> Verwaltung
			</Button>
		{/if}
		{#if canCreate && meta}
			<Button onclick={() => newBooking()}>
				<Plus class="size-4" aria-hidden="true" /> Raum buchen
			</Button>
		{/if}
	{/snippet}
</PageHeader>

{#if metaError}
	<ErrorState message={metaError} onretry={loadMeta} />
{:else if !meta}
	<LoadingState />
{:else if !meta.rooms.length}
	<EmptyState
		title="Noch keine Räume"
		description={canManage
			? 'Lege zuerst Räume und ihre Merkmale in der Verwaltung an.'
			: 'Die Raumverwaltung hat noch keine Räume angelegt.'}
	>
		{#if canManage}
			<Button href="/modules/rooms/admin">Räume anlegen</Button>
		{/if}
	</EmptyState>
{:else}
	<div class="space-y-4 max-sm:pb-20">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<div class="flex flex-wrap items-center gap-2">
				<Tabs.Root value={view} onValueChange={(v) => setParams({ view: v === 'week' ? null : v })}>
					<Tabs.List>
						<Tabs.Trigger value="day">Tag</Tabs.Trigger>
						<Tabs.Trigger value="week">Woche</Tabs.Trigger>
						<Tabs.Trigger value="month">Monat</Tabs.Trigger>
						<Tabs.Trigger value="mine">Meine Buchungen</Tabs.Trigger>
					</Tabs.List>
				</Tabs.Root>
				{#if view === 'day' || view === 'week'}
					<div class="flex items-center gap-1">
						<Button
							variant="outline"
							disabled={date === today}
							onclick={() => setParams({ date: null })}
						>
							Heute
						</Button>
						<Button
							size="icon"
							variant="outline"
							aria-label={view === 'week' ? 'Vorige Woche' : 'Voriger Tag'}
							onclick={() => step(-1)}
						>
							<ChevronLeft class="size-4" />
						</Button>
						<Button
							size="icon"
							variant="outline"
							aria-label={view === 'week' ? 'Nächste Woche' : 'Nächster Tag'}
							onclick={() => step(1)}
						>
							<ChevronRight class="size-4" />
						</Button>
						<Input
							type="date"
							class="w-40"
							value={date}
							aria-label="Datum"
							onchange={(e) =>
								isDate(e.currentTarget.value) && setParams({ date: e.currentTarget.value })}
						/>
					</div>
					<span class="text-sm font-medium" aria-live="polite">{rangeLabel}</span>
				{/if}
			</div>
			{#if groupOptions.length}
				<SelectField
					label="Gruppe"
					options={groupOptions}
					value={groupFilter}
					onchange={(v) => setParams({ group: v })}
					emptyLabel="Alle Gruppen"
					placeholder="Alle Gruppen"
					size="sm"
					class="w-44"
				/>
			{/if}
		</div>

		{#if view !== 'mine' && meta.rooms.length > 1}
			<div
				class="-mx-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
				role="group"
				aria-label="Räume filtern"
			>
				<button
					type="button"
					class={chipClass(!selRooms.size)}
					aria-pressed={!selRooms.size}
					onclick={() => setParams({ room: null })}
				>
					Alle Räume
				</button>
				{#each meta.rooms as r (r.id)}
					<button
						type="button"
						class={chipClass(selRooms.has(r.id))}
						aria-pressed={selRooms.has(r.id)}
						onclick={() => toggleRoom(r.id)}
					>
						{r.name}
					</button>
				{/each}
			</div>
		{/if}

		{#if view !== 'mine' && (autoMoved.length || unassigned.length)}
			<Alert.Root variant="info">
				<Info aria-hidden="true" />
				<Alert.Description>
					<p>
						{#if autoMoved.length}
							<b>
								{autoMoved.length}
								{autoMoved.length === 1 ? 'Termin' : 'Termine'} automatisch verlegt
							</b>
							– {[...new Set(autoMoved.map((o) => o.title))].slice(0, 3).join(', ')}
							{autoMoved.length === 1 ? 'ist' : 'sind'} in einen anderen Raum umgezogen, weil eine
							andere Gruppe den Raum brauchte.
						{/if}
						{#if unassigned.length}
							<b class="text-destructive">{unassigned.length} ohne Raum:</b>
							{#each unassigned.slice(0, 4) as o, i (o.key)}
								{i ? ', ' : ''}<button
									type="button"
									class="underline"
									onclick={() => openBooking(o)}
									>{o.title} ({formatDateDe(o.date)})</button
								>
							{/each}
						{/if}
					</p>
				</Alert.Description>
			</Alert.Root>
		{/if}

		{#if loadError && !ready}
			<ErrorState message={loadError} onretry={refresh} />
		{:else if view === 'mine' && !ready}
			<LoadingState />
		{:else if view === 'week'}
			<!-- Desktop/Tablet: Tage × Uhrzeit -->
			<div
				class={[
					'hidden overflow-x-auto rounded-lg border bg-card transition-opacity sm:block',
					!ready && 'opacity-60'
				]}
				aria-busy={!ready}
			>
				<div class="min-w-[720px]">
					<div class="grid grid-cols-[3.5rem_repeat(7,minmax(0,1fr))] border-b bg-sidebar">
						<div></div>
						{#each weekDays as d, i (d)}
							<button
								type="button"
								class="border-l py-1.5 text-center text-xs font-medium text-muted-foreground hover:bg-muted"
								aria-label="{dayLabel(d)} als Tag anzeigen"
								onclick={() => setParams({ view: 'day', date: d })}
							>
								{WEEKDAY_SHORT[i]}
								<span
									class={[
										'mx-auto mt-0.5 grid size-7 place-items-center rounded-full text-sm font-semibold',
										d === today ? 'bg-primary text-primary-foreground' : 'text-foreground'
									]}
									>{dayNumber(d)}</span
								>
							</button>
						{/each}
					</div>
					<div class="grid grid-cols-[3.5rem_repeat(7,minmax(0,1fr))] py-2">
						{@render hourLabels()}
						{#each weekDays as d (d)}
							{@const list = byDate.get(d) ?? []}
							{@const lay = layoutDay(list)}
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
							<div
								class={[
									'relative border-l',
									d === today && 'bg-primary/[0.03]',
									d < today && 'bg-muted/40',
									canCreate && d >= today && 'cursor-copy'
								]}
								style:height="{hours.height}px"
								aria-label={dayLabel(d)}
								onclick={(e) => slotClick(e, d, null)}
							>
								{@render hourLines()}
								{#each list as o (o.key)}
									{@const p = lay.get(o.key) ?? { col: 0, cols: 1 }}
									<div
										class="absolute p-px"
										style:top="{y(toMinutes(o.startsAt))}px"
										style:height="{Math.max(
											20,
											(toMinutes(o.endsAt) - toMinutes(o.startsAt)) * PX_PER_MIN
										)}px"
										style:left="{(p.col / p.cols) * 100}%"
										style:width="{100 / p.cols}%"
									>
										{@render block(o, showRoom)}
									</div>
								{/each}
								{#if d === today && showNow}
									{@render nowLine()}
								{/if}
							</div>
						{/each}
					</div>
				</div>
			</div>
			<div class="hidden flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground sm:flex">
				{#each meta.groups as g (g.id)}
					<span class="inline-flex items-center gap-1.5">
						<span class="size-2.5 rounded-sm" style:background-color={groupColor(g.color)}></span>
						{g.name}
					</span>
				{/each}
				<span class="inline-flex items-center gap-1.5">
					<span class="size-2.5 rounded-sm bg-destructive"></span>ohne Raum
				</span>
				<span class="inline-flex items-center gap-1"><Repeat class="size-3" /> Serie</span>
				<span class="inline-flex items-center gap-1"><Lock class="size-3" /> fest</span>
				<span class="inline-flex items-center gap-1"><Pin class="size-3" /> von Hand gesetzt</span>
				<span class="text-warning">- - verlegt</span>
				{#if canCreate}
					<span
						>Klick auf eine freie Stelle bucht zu dieser Uhrzeit, Klick auf den Tag öffnet
						ihn.</span
					>
				{/if}
			</div>
			<!-- Handy: Liste je Tag -->
			<div class="space-y-4 sm:hidden">
				{#each weekDays as d (d)}
					{@render dayList(d, byDate.get(d) ?? [])}
				{/each}
			</div>
		{:else if view === 'month'}
			<MonthCalendar
				items={monthItems}
				bind:month={
					() => date.slice(0, 7),
					(m) => {
		if (m) setParams({ date: m === today.slice(0, 7) ? null : `${m}-01` });
	}
				}
				{today}
				loading={!ready}
				onselect={(it) => {
					const o = visible.find((x) => x.key === it.key);
					if (o) openBooking(o);
				}}
				onday={canCreate ? (d) => newBooking({ startsOn: d < today ? today : d }) : undefined}
			/>
		{:else if view === 'day'}
			<div
				class={[
					'hidden overflow-x-auto rounded-lg border bg-card transition-opacity sm:block',
					!ready && 'opacity-60'
				]}
				aria-busy={!ready}
			>
				<div class="flex min-w-full">
					<div class="sticky left-0 z-20 w-14 shrink-0 border-r bg-card">
						<div class="h-14 border-b bg-sidebar"></div>
						<div class="py-2">{@render hourLabels()}</div>
					</div>
					{#each visibleRooms as room (room.id)}
						{@const t = targetIn(drag, room.id)}
						<div class="min-w-44 flex-1 border-r last:border-r-0">
							<div
								class={[
									'flex h-14 flex-col justify-center gap-0.5 border-b bg-sidebar px-2',
									t?.ok && 'shadow-[inset_0_-3px_0_var(--color-success)]'
								]}
							>
								<span class="truncate text-sm font-semibold" title={room.name}>{room.name}</span>
								<span
									class="flex items-center gap-2 text-xs whitespace-nowrap text-muted-foreground"
								>
									{room.capacity} Plätze
									<HeatMeter level={room.heatingLevel} class="max-w-16" />
								</span>
							</div>
							<div
								class={[
									'py-2',
									!room.bookable && 'bg-muted/50',
									t?.ok && 'bg-success-muted',
									t && !t.ok && !t.current && HATCH
								]}
							>
								<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
								<div
									class={['relative', canCreate && room.bookable && !drag && 'cursor-copy']}
									style:height="{hours.height}px"
									aria-label="{room.name}, {dayLabel(date)}"
									onclick={(e) => room.bookable && slotClick(e, date, room.id)}
									ondragover={(e) => over(e, room.id)}
									ondrop={(e) => drop(e, room.id)}
								>
									{@render hourLines()}
									{#each (byDate.get(date) ?? []).filter((o) => o.roomId === room.id) as o (o.key)}
										<div
											class="absolute inset-x-1 p-px"
											style:top="{y(toMinutes(o.startsAt))}px"
											style:height="{Math.max(
												20,
												(toMinutes(o.endsAt) - toMinutes(o.startsAt)) * PX_PER_MIN
											)}px"
										>
											{@render block(o, false)}
										</div>
									{/each}
									{#if date === today && showNow}
										{@render nowLine()}
									{/if}
									{@render dropHint(t)}
								</div>
							</div>
						</div>
					{/each}
				</div>
			</div>
			{#if canCreate || canManage}
				<p class="hidden text-xs text-muted-foreground sm:block">
					{canCreate ? 'Klick auf eine freie Stelle bucht diesen Raum zu dieser Uhrzeit.' : ''}
					{canManage ? 'Termine lassen sich per Drag & Drop in andere Räume ziehen.' : ''}
				</p>
			{/if}
			<div class="sm:hidden">{@render dayList(date, byDate.get(date) ?? [])}</div>
		{:else}
			{@const days = [...byDate.keys()]}
			{#if !days.length}
				<EmptyState
					title="Keine eigenen Buchungen"
					description="In den nächsten 90 Tagen hast du nichts gebucht."
				/>
			{:else}
				<div class="space-y-4">
					{#each days as d (d)}
						{@render dayList(d, byDate.get(d) ?? [])}
					{/each}
				</div>
			{/if}
		{/if}
	</div>

	{#if canCreate}
		<Button
			class="fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 size-12 rounded-full shadow-lg sm:hidden"
			aria-label="Raum buchen"
			onclick={() => newBooking()}
		>
			<Plus class="size-5" />
		</Button>
	{/if}

	<BookingDialog
		bind:open={dialogOpen}
		bookingId={dialogBooking}
		date={dialogDate}
		initial={dialogInitial}
		{meta}
		onsaved={refresh}
	/>
	<SwapDialog bind:open={swapOpen} {swapId} onchanged={refresh} />

	<Dialog.Root bind:open={placeOpen}>
		<Dialog.Content class="sm:max-w-md">
			<Dialog.Header>
				<Dialog.Title>
					{pending?.occ.mode === 'fixed' ? 'Feste Buchung verschieben?' : 'Serie verschieben'}
				</Dialog.Title>
				<Dialog.Description>
					„{pending?.occ.title}“ von {pending?.occ.roomName ?? 'ohne Raum'} nach
					{roomName(pending?.roomId ?? null)} am {pending ? formatDateDe(pending.occ.date) : ''}.
					Die Gruppe wird benachrichtigt.
				</Dialog.Description>
			</Dialog.Header>
			{#if pending?.occ.recurring}
				<div class="grid gap-2" role="radiogroup" aria-label="Umfang">
					{#each SCOPES as opt (opt.v)}
						<button
							type="button"
							role="radio"
							aria-checked={pendingScope === opt.v}
							class={[
								'rounded-lg border p-3 text-left text-sm',
								pendingScope === opt.v
									? 'border-primary bg-primary/5 ring-1 ring-primary'
									: 'hover:bg-muted'
							]}
							onclick={() => (pendingScope = opt.v)}
						>
							<b class="block">{opt.l}</b><span class="text-muted-foreground">{opt.h}</span>
						</button>
					{/each}
				</div>
			{/if}
			{#if placeError}
				<p class="text-sm text-destructive" role="alert">{placeError}</p>
			{/if}
			<Dialog.Footer>
				<Button variant="outline" onclick={() => ((placeOpen = false), (pending = null))}>
					Abbrechen
				</Button>
				<Button disabled={placeBusy} onclick={place}>
					{placeBusy ? 'Verschiebt …' : 'Verschieben'}
				</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
{/if}
