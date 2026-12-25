<script lang="ts">
	import { MAP_KEYS, type Chart, type Client, type Game, type Song } from '@watari/convert';
	import MapOptions, { type Emptied } from './MapOptions.svelte';
	import PictureField from './PictureField.svelte';
	import Preview from './Preview.svelte';
	import { twoScripts, type SongEdit } from './edits.svelte.ts';
	import { games } from './games.ts';

	interface Props {
		song: Song;
		edit: SongEdit;
		target: Game | undefined;
		client: Client;
		/** Not there while the song is one of several, which have these together. */
		settings: Emptied | undefined;
		onchange: () => void;
	}

	let { song, edit, target, client, settings = $bindable(), onchange }: Props = $props();

	/** The last one asked for. `shown` follows when its notes are there. */
	let wanted: Chart | undefined;
	let shown = $state<Chart>();
	let notes = $state.raw<Int32Array>();

	const has = (keys: number) => !target || MAP_KEYS[target].includes(keys);
	const picked = $derived(edit.picked.filter((row) => has(row.chart.keys)).map((row) => row.chart));
	const creators = $derived(new Set(song.charts.map((chart) => chart.creator)));
	const titles = $derived(new Set(song.charts.map((chart) => chart.title)));
	const scripts = $derived(twoScripts(song));

	$effect(() => {
		const [first] = song.charts;
		if (first) show(first);
	});

	async function show(chart: Chart) {
		wanted = chart;
		const read = await client.notes(chart.id).catch(() => undefined);
		if (wanted !== chart) return;
		shown = chart;
		notes = read;
	}

	function bpm({ bpmMin, bpmMax }: Chart): string {
		const [low, high] = [Math.round(bpmMin), Math.round(bpmMax)];
		return low === high ? `${low} BPM` : `${low}-${high} BPM`;
	}
</script>

{#if shown}
	<section class="panel" aria-label="Preview">
		<h2 class="mb-3">{shown.name}</h2>
		{#if notes}<Preview chart={shown} {notes} />{/if}
	</section>
{/if}

<div class="sheet">
	<fieldset>
		<legend>Difficulties</legend>
		<ul class="grid gap-3">
			{#each edit.rows as row (row.chart.id)}
				<li
					class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)_13rem_auto]"
				>
					<input
						type="checkbox"
						bind:checked={row.picked}
						{onchange}
						disabled={!has(row.chart.keys)}
						aria-label="Convert {row.chart.name}"
					/>
					<input
						type="text"
						bind:value={row.name}
						oninput={onchange}
						disabled={!row.picked}
						aria-label="Name of {row.chart.name}"
					/>
					<p class="text-soft max-sm:col-span-2 max-sm:col-start-2 max-sm:row-start-2">
						{row.chart.keys}K, {row.chart.notes} notes, {bpm(row.chart)}
					</p>
					<button
						type="button"
						class="btn"
						aria-pressed={shown?.id === row.chart.id}
						onclick={() => show(row.chart)}
						aria-label="Preview {row.chart.name}"
					>
						Preview
					</button>
					{#if target && !has(row.chart.keys)}
						<p class="col-span-full col-start-2 text-soft">
							Left out - {games[target].name} has no mode with {row.chart.keys} keys.
						</p>
					{/if}
				</li>
			{/each}
		</ul>
	</fieldset>

	<fieldset class="grid cols-fit-56 gap-4" oninput={onchange}>
		<legend class="col-span-full mb-0">Details</legend>
		<label class="field">
			Title<input type="text" bind:value={edit.details.title} required />
		</label>
		<label class="field">Artist<input type="text" bind:value={edit.details.artist} /></label>
		{#if scripts && target !== 'quaver'}
			<label class="field">
				Title, original script<input type="text" bind:value={edit.details.titleOriginal} />
			</label>
			<label class="field">
				Artist, original script<input type="text" bind:value={edit.details.artistOriginal} />
			</label>
		{/if}
		<label class="field">
			Creator
			<input
				type="text"
				bind:value={edit.details.creator}
				placeholder={creators.size > 1 ? 'Each keeps its own' : ''}
			/>
		</label>
		<label class="field">
			Offset in ms<input type="number" step="1" min="-10000" max="10000" bind:value={edit.offset} />
		</label>
		{#if titles.size > 1}
			<p class="col-span-full text-soft">
				The difficulties have different titles - {[...titles].join(', ')}. All of them get the title
				above.
			</p>
		{/if}
		{#if settings}<MapOptions {target} bind:settings />{/if}
	</fieldset>

	<div class="grid cols-fit-56 gap-4">
		{#each [{ kind: 'background', label: 'Background' }, { kind: 'banner', label: 'Banner' }] as const as { kind, label } (kind)}
			{#if kind === 'background' || (target !== 'osu' && target !== 'malody')}
				<PictureField
					{label}
					{kind}
					charts={picked}
					single={target === 'etterna'}
					{client}
					bind:choice={
						() => edit.pictures[kind],
						(choice) => (edit.pictures = { ...edit.pictures, [kind]: choice })
					}
					{onchange}
				/>
			{/if}
		{/each}
	</div>
</div>
