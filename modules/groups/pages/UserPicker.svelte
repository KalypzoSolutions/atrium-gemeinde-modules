<script lang="ts">
	// Konten suchen (ab 2 Zeichen) und als Chips auswählen. `search` liefert Treffer vom Modul-Endpunkt.
	import X from '@lucide/svelte/icons/x';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';

	type Person = { id: string; name: string };

	let {
		value = $bindable([]),
		search,
		id,
		placeholder = 'Name eingeben …'
	}: {
		value: Person[];
		search: (q: string) => Promise<Person[]>;
		id: string;
		placeholder?: string;
	} = $props();

	let query = $state('');
	let hits = $state<Person[]>([]);
	let timer: ReturnType<typeof setTimeout> | undefined;

	function oninput() {
		clearTimeout(timer);
		const q = query.trim();
		if (q.length < 2) {
			hits = [];
			return;
		}
		timer = setTimeout(async () => {
			const found = await search(q).catch(() => []);
			hits = found.filter((p) => !value.some((v) => v.id === p.id));
		}, 200);
	}

	function add(p: Person) {
		value = [...value, p];
		query = '';
		hits = [];
	}
</script>

<div class="space-y-2">
	{#if value.length}
		<ul class="flex flex-wrap gap-1.5" aria-label="Ausgewählt">
			{#each value as p (p.id)}
				<li
					class="flex items-center gap-1 rounded-full border bg-muted/50 py-0.5 pr-1 pl-3 text-sm"
				>
					{p.name}
					<Button
						variant="ghost"
						size="icon"
						class="size-6 rounded-full"
						aria-label="{p.name} entfernen"
						onclick={() => (value = value.filter((v) => v.id !== p.id))}
					>
						<X class="size-3.5" aria-hidden="true" />
					</Button>
				</li>
			{/each}
		</ul>
	{/if}
	<Input {id} bind:value={query} {oninput} {placeholder} autocomplete="off" />
	{#if hits.length}
		<ul class="max-h-48 overflow-auto rounded-md border">
			{#each hits as p (p.id)}
				<li>
					<button
						type="button"
						class="w-full px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted"
						onclick={() => add(p)}
						>{p.name}</button
					>
				</li>
			{/each}
		</ul>
	{/if}
</div>
