<script lang="ts">
	import {
		MAP_DEFAULTS,
		MAP_KEYS,
		type Chart,
		type Client,
		type Game,
		type Song,
		type SoundMode,
		type SvMode
	} from '@watari/convert';
	import AudioField from './AudioField.svelte';
	import CompactDrop from './CompactDrop.svelte';
	import MapOptions, { SOUND_OPTIONS, SV_OPTIONS, type Emptied } from './MapOptions.svelte';
	import PictureField from './PictureField.svelte';
	import Preview from './Preview.svelte';
	import Select from './Select.svelte';
	import {
		parsePreviewTime,
		previewProblem,
		twoScripts,
		type RowEdit,
		type SongEdit
	} from './edits.svelte.ts';

	interface Props {
		song: Song;
		edit: SongEdit;
		target: Game | undefined;
		client: Client;
		/** Not there while the song is one of several, which have these together. */
		settings: Emptied | undefined;
		/** Batch-level defaults when editing a song inside a batch. */
		batchSettings?: Emptied | undefined;
		onchange: () => void;
	}

	let {
		song,
		edit,
		target,
		client,
		settings = $bindable(),
		batchSettings,
		onchange
	}: Props = $props();

	/** The last one asked for. `shown` follows when its notes are there. */
	let wanted: Chart | undefined;
	let shown = $state<Chart>();
	let notes = $state.raw<Int32Array>();
	let expanded = $state<number[]>([]);

	const has = (keys: number) => !target || MAP_KEYS[target].includes(keys);
	const picked = $derived(edit.picked.filter((row) => has(row.chart.keys)).map((row) => row.chart));
	/** What an empty field stands for. */
	const none = (key: 'source' | 'tags' | 'genre') =>
		song.charts.some((chart) => chart[key] !== song.charts[0]?.[key])
			? 'Each keeps its own'
			: 'None';
	const creators = $derived(new Set(song.charts.map((chart) => chart.creator)));
	const titles = $derived(new Set(song.charts.map((chart) => chart.title)));
	const previews = $derived(new Set(song.charts.map((chart) => chart.previewMs)));
	const scripts = $derived(twoScripts(song));
	const shownRow = $derived(edit.rows.find((row) => row.chart.id === shown?.id));

	const batchSvOptions: readonly { readonly value: SvMode | ''; readonly label: string }[] = [
		{ value: '', label: 'Default' },
		...SV_OPTIONS
	];
	const batchSoundOptions: readonly { readonly value: SoundMode | ''; readonly label: string }[] = [
		{ value: '', label: 'Default' },
		...SOUND_OPTIONS
	];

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

	function toggleDrawer(id: number) {
		expanded = expanded.includes(id) ? expanded.filter((entry) => entry !== id) : [...expanded, id];
	}

	function bpm({ bpmMin, bpmMax }: Chart): string {
		const [low, high] = [Math.round(bpmMin), Math.round(bpmMax)];
		return low === high ? `${low} BPM` : `${low}-${high} BPM`;
	}

	function songOd(): string {
		const value = settings ? settings.od : (edit.od ?? batchSettings?.od);
		return String(value ?? MAP_DEFAULTS.od);
	}

	function songHp(): string {
		const value = settings ? settings.hp : (edit.hp ?? batchSettings?.hp);
		return String(value ?? MAP_DEFAULTS.hp);
	}

	function songMediaName(chart: Chart, kind: 'audio' | 'background' | 'banner'): string {
		if (kind === 'audio') {
			if (edit.audio === null) return 'None';
			if (edit.audio === 'keep') return chart.audio || 'None';
			return edit.audio.path;
		}
		const choice = edit.pictures[kind];
		if (choice === null) return 'None';
		if (choice === 'keep')
			return chart[kind] || (kind === 'banner' ? songMediaName(chart, 'background') : 'None');
		return choice.path;
	}

	function metaText(row: RowEdit): string {
		const parts = [
			`${row.chart.keys}K`,
			`${row.chart.notes.toLocaleString()} notes`,
			bpm(row.chart)
		];
		if (target === 'osu') {
			parts.push(`OD ${row.od !== null ? row.od : songOd()}`);
			parts.push(`HP ${row.hp !== null ? row.hp : songHp()}`);
		}
		if (row.creator.trim()) parts.push(row.creator.trim());
		if (row.offset !== null) parts.push(`${row.offset >= 0 ? '+' : ''}${row.offset} ms`);
		if (target !== 'etterna' && row.preview.trim() && !previewProblem(row.preview))
			parts.push(`preview ${row.preview.trim()}`);
		if (row.audio) parts.push('custom audio');
		if (target !== 'etterna' && row.background) parts.push('custom bg');
		if (target === 'quaver' && row.banner) parts.push('custom banner');
		return parts.join(', ');
	}

	function hasOverride(row: RowEdit): boolean {
		const base = row.creator.trim() !== '' || row.offset !== null || row.audio !== null;
		const osu = target === 'osu' && (row.od !== null || row.hp !== null);
		const nonEtterna =
			target !== 'etterna' && (row.preview.trim() !== '' || row.background !== null);
		const quaver = target === 'quaver' && row.banner !== null;
		return base || osu || nonEtterna || quaver;
	}

	function resetRow(row: RowEdit) {
		if (target === 'osu') {
			row.od = null;
			row.hp = null;
		}
		row.creator = '';
		row.offset = null;
		row.audio = null;
		if (target !== 'etterna') {
			row.preview = '';
			row.background = null;
		}
		if (target === 'quaver') row.banner = null;
		onchange();
	}
</script>

{#if shown}
	<section class="panel" aria-label="Preview">
		<h2 class="mb-3">{shownRow?.name || shown.name}</h2>
		{#if notes}
			{#key shown}
				<Preview chart={shown} {notes} />
			{/key}
		{/if}
	</section>
{/if}

<div class="sheet">
	<fieldset>
		<legend>Difficulties</legend>
		<ul class="grid gap-[0.6rem]">
			{#each edit.rows as row (row.chart.id)}
				{const open = $derived(expanded.includes(row.chart.id))}
				{const current = $derived(shown?.id === row.chart.id)}
				<li class="diff-card" aria-current={current ? 'true' : undefined}>
					<div class="diff-row">
						<button
							type="button"
							class="absolute inset-0 cursor-pointer rounded-control"
							aria-pressed={current}
							aria-label="Preview {row.chart.name}"
							onclick={() => show(row.chart)}
						></button>
						<input
							class="relative z-1"
							type="checkbox"
							bind:checked={row.picked}
							{onchange}
							disabled={!has(row.chart.keys)}
							aria-label="Convert {row.chart.name}"
						/>
						<div class="grid min-w-0 grid-cols-1 gap-1">
							<input
								class="relative z-1"
								type="text"
								bind:value={row.name}
								oninput={onchange}
								disabled={!row.picked}
								aria-label="Name of {row.chart.name}"
							/>
							<p class="pointer-events-none text-sm leading-[1.35] text-soft tabular-nums">
								{metaText(row)}
							</p>
						</div>
						<button
							type="button"
							class="btn btn-icon-lg relative z-1"
							aria-expanded={open}
							aria-label="Options for {row.chart.name}"
							title="Options"
							onclick={() => toggleDrawer(row.chart.id)}
						>
							<svg
								class="chevron-icon"
								width="18"
								height="18"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="2.6"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="m6 9 6 6 6-6" />
							</svg>
						</button>
					</div>
					{#if open}
						<div class="diff-drawer">
							<div class="flex flex-wrap items-center justify-between gap-2">
								<span class="text-sm font-extrabold text-soft">
									{row.name || row.chart.name} overrides
								</span>
								<button
									type="button"
									class="btn btn-sm"
									disabled={!hasOverride(row)}
									onclick={() => resetRow(row)}
								>
									Reset to song defaults
								</button>
							</div>
							<div class="fl-grid grid cols-fit-48 gap-x-4 gap-y-3" oninput={onchange}>
								{#if target === 'osu'}
									<label class="fl-field">
										<span class="fl-label">OD</span>
										<input
											type="number"
											min="0"
											max="10"
											step="0.1"
											placeholder={songOd()}
											bind:value={row.od}
										/>
									</label>
									<label class="fl-field">
										<span class="fl-label">HP</span>
										<input
											type="number"
											min="0"
											max="10"
											step="0.1"
											placeholder={songHp()}
											bind:value={row.hp}
										/>
									</label>
								{/if}
								<label class="fl-field">
									<span class="fl-label">Creator</span>
									<input
										type="text"
										placeholder={edit.details.creator ||
											(creators.size > 1 ? 'Each keeps its own' : row.chart.creator)}
										bind:value={row.creator}
									/>
								</label>
								<label class="fl-field">
									<span class="fl-label">Offset in ms</span>
									<input
										type="number"
										step="1"
										min="-10000"
										max="10000"
										placeholder={String(edit.offset ?? 0)}
										bind:value={row.offset}
									/>
								</label>
								{#if target !== 'etterna'}
									<label class="fl-field">
										<span class="fl-label">Preview time</span>
										<input
											type="text"
											class="tabular-nums"
											placeholder={edit.preview || 'None'}
											bind:value={row.preview}
											{@attach (input) => input.setCustomValidity(previewProblem(row.preview))}
										/>
									</label>
								{/if}
							</div>
							<div class="grid gap-2">
								<CompactDrop
									kind="audio"
									label="Audio"
									fallback={songMediaName(row.chart, 'audio')}
									bind:value={row.audio}
									{client}
									{onchange}
								/>
								{#if target !== 'etterna'}
									<CompactDrop
										kind="background"
										label="Background"
										fallback={songMediaName(row.chart, 'background')}
										bind:value={row.background}
										{client}
										{onchange}
									/>
								{/if}
								{#if target === 'quaver'}
									<CompactDrop
										kind="banner"
										label="Banner"
										fallback={songMediaName(row.chart, 'banner')}
										bind:value={row.banner}
										{client}
										{onchange}
									/>
								{/if}
							</div>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	</fieldset>

	<fieldset class="fl-grid grid cols-fit-56 gap-4" oninput={onchange}>
		<legend class="col-span-full mb-0">Details</legend>
		<label class="fl-field">
			<span class="fl-label">Title</span>
			<input type="text" bind:value={edit.details.title} required />
		</label>
		<label class="fl-field">
			<span class="fl-label">Artist</span>
			<input type="text" bind:value={edit.details.artist} />
		</label>
		{#if scripts && target !== 'quaver'}
			<label class="fl-field">
				<span class="fl-label">Title, original script</span>
				<input type="text" bind:value={edit.details.titleOriginal} />
			</label>
			<label class="fl-field">
				<span class="fl-label">Artist, original script</span>
				<input type="text" bind:value={edit.details.artistOriginal} />
			</label>
		{/if}
		{#if target === 'etterna'}
			<label class="fl-field">
				<span class="fl-label">Subtitle</span>
				<input type="text" placeholder="None" bind:value={edit.details.subtitle} />
			</label>
		{/if}
		<label class="fl-field">
			<span class="fl-label">Creator</span>
			<input
				type="text"
				bind:value={edit.details.creator}
				placeholder={creators.size > 1 ? 'Each keeps its own' : ''}
			/>
		</label>
		{#if target === 'osu' || target === 'quaver'}
			<label class="fl-field">
				<span class="fl-label">Source</span>
				<input type="text" placeholder={none('source')} bind:value={edit.details.source} />
			</label>
		{/if}
		{#if target === 'quaver' || target === 'etterna'}
			<label class="fl-field">
				<span class="fl-label">Genre</span>
				<input type="text" placeholder={none('genre')} bind:value={edit.details.genre} />
			</label>
		{/if}
		{#if target === 'osu' || target === 'quaver'}
			<label class="fl-field col-span-full">
				<span class="fl-label">Tags</span>
				<input type="text" placeholder={none('tags')} bind:value={edit.details.tags} />
			</label>
		{/if}
		{#if titles.size > 1}
			<p class="col-span-full text-soft">
				The difficulties have different titles - {[...titles].join(', ')}. All of them get the title
				above.
			</p>
		{/if}
	</fieldset>

	<fieldset class="fl-grid grid cols-fit-56 gap-4" oninput={onchange}>
		<legend class="col-span-full mb-0">Timing &amp; gameplay</legend>
		<label class="fl-field">
			<span class="fl-label">Offset in ms</span>
			<input type="number" step="1" min="-10000" max="10000" bind:value={edit.offset} />
		</label>
		<label class="fl-field">
			<span class="fl-label">Preview time</span>
			<input
				type="text"
				class="tabular-nums"
				placeholder={previews.size > 1 && !edit.previewEdited ? 'Each keeps its own' : 'None'}
				bind:value={() => edit.preview, (value) => edit.setPreview(value)}
				{@attach (input) => input.setCustomValidity(previewProblem(edit.preview))}
			/>
		</label>
		{#if settings}
			<MapOptions {target} bind:settings {onchange} />
		{:else if batchSettings}
			<Select label="Scroll" options={batchSvOptions} bind:value={edit.svMode} {onchange} />
			{#if target !== 'etterna'}
				<Select
					label="Hitsounds & keysounds"
					options={batchSoundOptions}
					bind:value={edit.soundMode}
					{onchange}
				/>
			{/if}
			{#if target === 'osu'}
				<label class="fl-field">
					<span class="fl-label">OD</span>
					<input
						type="number"
						min="0"
						max="10"
						step="0.1"
						placeholder={String(batchSettings.od ?? MAP_DEFAULTS.od)}
						bind:value={edit.od}
					/>
				</label>
				<label class="fl-field">
					<span class="fl-label">HP</span>
					<input
						type="number"
						min="0"
						max="10"
						step="0.1"
						placeholder={String(batchSettings.hp ?? MAP_DEFAULTS.hp)}
						bind:value={edit.hp}
					/>
				</label>
				<label class="fl-field">
					<span class="fl-label">Audio lead-in in ms</span>
					<input
						type="number"
						min="0"
						max="10000"
						step="50"
						placeholder={String(batchSettings.audioLeadInMs ?? MAP_DEFAULTS.audioLeadInMs)}
						bind:value={edit.audioLeadIn}
					/>
				</label>
			{/if}
		{/if}
	</fieldset>

	<fieldset class="grid cols-fit-56 gap-4">
		<legend class="col-span-full mb-0">Media</legend>
		<AudioField
			charts={picked}
			{client}
			start={parsePreviewTime(edit.preview) ??
				(edit.previewEdited ? null : picked[0]?.previewMs) ??
				0}
			bind:choice={edit.audio}
			{onchange}
		/>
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
					instead={kind === 'banner' ? edit.pictures.background : null}
					{onchange}
				/>
			{/if}
		{/each}
	</fieldset>
</div>
