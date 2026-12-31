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
	import { tick } from 'svelte';
	import AudioField from './AudioField.svelte';
	import CompactDrop from './CompactDrop.svelte';
	import Field from './Field.svelte';
	import MapOptions, { SOUND_OPTIONS, SV_OPTIONS, type Emptied } from './MapOptions.svelte';
	import PictureField from './PictureField.svelte';
	import Preview from './Preview.svelte';
	import Select from './Select.svelte';
	import {
		NUMBERS,
		numberProblem,
		nameProblem,
		TIME_ONLY,
		twoScripts,
		type OwnText,
		type RowEdit,
		type RowKey,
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
	let wanted = $state.raw<Chart>();
	let shown = $state<Chart>();
	let notes = $state.raw<Int32Array>();
	/** The difficulty whose options are open. Another target closes them. */
	let expanded = $derived.by<number | undefined>(() => {
		void target;
		return undefined;
	});

	const has = (keys: number) => !target || MAP_KEYS[target].includes(keys);
	const picked = $derived(edit.picked.filter((row) => has(row.chart.keys)).map((row) => row.chart));
	/** Which fields the target has, and which of them are in the options of each difficulty. */
	const fields = $derived({
		creator: true,
		source: target === 'osu' || target === 'quaver',
		genre: target === 'quaver' || target === 'etterna',
		tags: target === 'osu' || target === 'quaver',
		preview: true,
		audio: true,
		background: true,
		banner: target !== 'osu' && target !== 'malody'
	});
	const owns = (key: keyof typeof fields) => fields[key] && edit.isOwn(key, target);
	const forSong = (key: keyof typeof fields) => fields[key] && !edit.isOwn(key, target);
	const OWN_FIELDS = [
		{ key: 'creator', label: 'Creator' },
		{ key: 'source', label: 'Source' },
		{ key: 'genre', label: 'Genre' },
		{ key: 'tags', label: 'Tags' }
	] as const;
	const PICTURES = [
		{ kind: 'background', label: 'Background' },
		{ kind: 'banner', label: 'Banner' }
	] as const;
	const SETTINGS = Object.keys(MAP_DEFAULTS) as (keyof typeof MAP_DEFAULTS)[];
	const songChanged = $derived(
		edit.songChanged ||
			SETTINGS.some((key) => settings && (settings[key] ?? MAP_DEFAULTS[key]) !== MAP_DEFAULTS[key])
	);
	const titles = $derived(new Set(song.charts.map((chart) => chart.title)));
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
		if (wanted?.id !== chart.id) return;
		shown = chart;
		notes = read;
	}

	/** Goes round, so the button that is pressed never turns off under the focus. */
	function step(by: number) {
		const { rows } = edit;
		const at = rows.findIndex(({ chart }) => chart.id === wanted?.id);
		const next = rows[(at + by + rows.length) % rows.length];
		if (next) show(next.chart);
	}

	async function toggleDrawer(id: number, button: HTMLElement) {
		const { top } = button.getBoundingClientRect();
		expanded = expanded === id ? undefined : id;
		await tick();
		// What closes above moves the row that was pressed.
		scrollBy({ top: button.getBoundingClientRect().top - top, behavior: 'instant' });
	}

	function bpm({ bpmMin, bpmMax }: Chart): string {
		const [low, high] = [Math.round(bpmMin), Math.round(bpmMax)];
		return low === high ? `${low} BPM` : `${low}-${high} BPM`;
	}

	/** What a difficulty gets from the song. Empty while that is wrong. */
	function songValue(key: 'od' | 'hp'): string {
		const value = (settings ? settings[key] : (edit[key] ?? batchSettings?.[key])) ?? null;
		return numberProblem(value, key) ? '' : String(value ?? MAP_DEFAULTS[key]);
	}

	const names = $derived(edit.namesFor(target));
	const nameOf = (row: RowEdit) => names[row.chart.id] ?? (row.name.trim() || row.chart.name);

	const LABELS = { od: 'OD', hp: 'HP', offset: 'Offset', preview: 'Preview time' } as const;
	/** What to look at in a difficulty that is closed. */
	const wrongIn = (row: RowEdit) => {
		const problems = edit.problemsOf(row, target);
		return (Object.keys(LABELS) as (keyof typeof LABELS)[])
			.filter((key) => problems[key])
			.map((key) => LABELS[key])
			.join(', ');
	};

	/** Opens the first chosen difficulty with something wrong in it, as only fields that are shown can say it. */
	export function reveal() {
		const wrong = edit.picked.filter((row) => has(row.chart.keys) && wrongIn(row));
		const [first] = wrong;
		if (first && !wrong.some(({ chart }) => chart.id === expanded)) expanded = first.chart.id;
	}

	function songAudioName(chart: Chart): string {
		return (edit.audio === 'keep' ? chart.audio : edit.audio?.path) || 'None';
	}

	const count = (many: number, what: string) =>
		`${many.toLocaleString()} ${what}${many === 1 ? '' : 's'}`;

	const facts = (chart: Chart) => [
		`${chart.keys}K`,
		count(chart.notes - chart.holds - chart.mines, 'circle'),
		count(chart.holds, 'long note'),
		...(chart.mines ? [count(chart.mines, 'mine')] : []),
		bpm(chart)
	];

	function metaText(row: RowEdit): string {
		const parts = facts(row.chart);
		const problems = edit.problemsOf(row, target);
		if (target === 'osu')
			for (const key of ['od', 'hp'] as const) {
				const value = row[key] ?? songValue(key);
				if (value !== '' && !problems[key]) parts.push(`${LABELS[key]} ${value}`);
			}
		if (row.creator.trim() && isEdited(row, 'creator')) parts.push(row.creator.trim());
		if (row.offset !== null && !problems.offset)
			parts.push(`${row.offset >= 0 ? '+' : ''}${row.offset} ms`);
		if (isEdited(row, 'preview') && row.preview.trim() && !problems.preview)
			parts.push(`preview ${row.preview.trim()}`);
		if (row.audio) parts.push('custom audio');
		for (const [kind, name] of [
			['background', 'bg'],
			['banner', 'banner']
		] as const)
			if (owns(kind) && row[kind] !== 'keep') parts.push(`${row[kind] ? 'custom' : 'no'} ${name}`);
		return parts.join(', ');
	}

	/** Whether a text differs from the one the difficulty came with, and the target has it. */
	function isEdited(row: RowEdit, key: OwnText): boolean {
		const there = key === 'creator' || (key === 'preview' ? target !== 'etterna' : owns(key));
		return there && row[key] !== edit.ownTexts(row.chart)[key];
	}

	function isChanged(row: RowEdit, key: RowKey): boolean {
		if (key === 'background' || key === 'banner') return row[key] !== 'keep';
		if (key === 'audio' || key === 'od' || key === 'hp' || key === 'offset')
			return row[key] !== null;
		return isEdited(row, key);
	}

	const TEXTS: OwnText[] = ['creator', 'source', 'genre', 'tags', 'preview'];

	function hasOverride(row: RowEdit): boolean {
		return (
			row.name !== row.chart.name ||
			TEXTS.some((key) => isEdited(row, key)) ||
			row.offset !== null ||
			row.audio !== null ||
			(target === 'osu' && (row.od !== null || row.hp !== null)) ||
			PICTURES.some(({ kind }) => owns(kind) && row[kind] !== 'keep')
		);
	}

	function resetRow(row: RowEdit) {
		const own = edit.ownTexts(row.chart);
		row.name = row.chart.name;
		for (const key of TEXTS) if (isEdited(row, key)) row[key] = own[key];
		if (target === 'osu') {
			row.od = null;
			row.hp = null;
		}
		row.offset = null;
		row.audio = null;
		for (const { kind } of PICTURES) if (owns(kind)) row[kind] = 'keep';
		onchange();
	}

	function resetSong() {
		edit.resetSong();
		if (settings) settings = { ...MAP_DEFAULTS };
		onchange();
	}
</script>

{#snippet stepper(label: string, by: number, path: string)}
	<button
		type="button"
		class="btn grid size-[3.1rem] place-items-center p-0"
		aria-label={label}
		onclick={() => step(by)}
	>
		<svg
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
			<path d={path} />
		</svg>
	</button>
{/snippet}

{#snippet applyToAll(row: RowEdit, key: RowKey, what: string)}
	{#if isChanged(row, key) && !edit.problemsOf(row, target)[key] && !edit.allHave(key, row)}
		<button
			type="button"
			class="btn btn-sm"
			aria-label="Apply to all: {what}"
			onclick={({ currentTarget, detail }) => {
				const field = currentTarget
					.closest('.own-field, .field, .compact-drop')
					?.querySelector<HTMLElement>(
						'input:is([type="text"], [type="number"]), .btn-icon-subtle, .compact-drop > button'
					);
				edit.applyToAll(key, row);
				onchange();
				// The button goes away, and from the keyboard the focus would be lost with it.
				if (detail === 0) field?.focus();
			}}
		>
			Apply to all
		</button>
	{/if}
{/snippet}

{#if shown}
	<section class="panel" aria-label="Preview">
		{#if edit.rows.length > 1}
			<div class="mb-3 grid grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-2">
				{@render stepper('Previous difficulty', -1, 'm15 6-6 6 6 6')}
				<Select
					label="Difficulty"
					options={edit.rows.map((row) => ({
						value: row.chart.id,
						label: `${nameOf(row)} (${facts(row.chart).join(', ')})`
					}))}
					bind:value={
						() => wanted?.id,
						(id) => {
							const row = edit.rows.find(({ chart }) => chart.id === id);
							if (row) show(row.chart);
						}
					}
					onchange={() => {}}
				/>
				{@render stepper('Next difficulty', 1, 'm9 6 6 6-6 6')}
			</div>
		{:else}
			<h2 class="mb-3 line-clamp-3">{shownRow ? nameOf(shownRow) : shown.name}</h2>
		{/if}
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
				{const open = $derived(expanded === row.chart.id)}
				{const problems = $derived(edit.problemsOf(row, target))}
				{const wrong = $derived(!open && row.picked && has(row.chart.keys) && wrongIn(row))}
				<li class="diff-card">
					<div class="diff-row">
						<input
							class="relative z-1"
							type="checkbox"
							bind:checked={row.picked}
							{onchange}
							disabled={!has(row.chart.keys)}
							aria-label="Convert {row.chart.name}"
						/>
						<div
							class={[
								'flex min-w-0 flex-wrap items-baseline justify-between gap-x-4',
								!(row.picked && has(row.chart.keys)) && 'opacity-55'
							]}
						>
							<strong class="line-clamp-3 min-w-0 font-extrabold">{nameOf(row)}</strong>
							<span class="line-clamp-4 text-sm leading-[1.35] text-soft tabular-nums">
								{metaText(row)}{#if wrong}, <span class="text-bad">check {wrong}</span>{/if}
							</span>
						</div>
						<!-- Its area is the whole row. -->
						<button
							type="button"
							class="btn btn-icon-lg after:absolute after:inset-0"
							aria-expanded={open}
							aria-label="Options for {row.chart.name}"
							onclick={(event) => toggleDrawer(row.chart.id, event.currentTarget)}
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
							<div class="fl-grid grid cols-fit-56 gap-x-4 gap-y-3" oninput={onchange}>
								<Field
									class="col-span-full"
									label="Name"
									placeholder={row.chart.name}
									bind:value={row.name}
								/>
								{#if target === 'osu'}
									{#each ['od', 'hp'] as const as key (key)}
										<div class="own-field">
											<Field
												label={LABELS[key]}
												type="number"
												{...NUMBERS[key]}
												placeholder={songValue(key)}
												problem={problems[key]}
												bind:value={row[key]}
											/>
											{@render applyToAll(row, key, LABELS[key])}
										</div>
									{/each}
								{/if}
								<div class="own-field">
									<Field
										label="Offset in ms"
										type="number"
										{...NUMBERS.offset}
										placeholder={numberProblem(edit.offset, 'offset')
											? ''
											: String(edit.offset ?? 0)}
										problem={problems.offset}
										bind:value={row.offset}
									/>
									{@render applyToAll(row, 'offset', 'Offset in ms')}
								</div>
								{#if target !== 'etterna'}
									<div class="own-field">
										<Field
											class="tabular-nums"
											label="Preview time"
											only={TIME_ONLY}
											placeholder={(!owns('preview') &&
												!edit.previewProblem &&
												edit.previewText(target)) ||
												'None'}
											problem={problems.preview}
											bind:value={row.preview}
										/>
										{@render applyToAll(row, 'preview', 'Preview time')}
									</div>
								{/if}
								{#each OWN_FIELDS.filter(({ key }) => key === 'creator' || owns(key)) as { key, label } (key)}
									<div class="own-field col-span-full">
										<Field
											{label}
											placeholder={key === 'creator'
												? edit.details.creator.trim() || row.chart.creator
												: 'None'}
											bind:value={row[key]}
										/>
										{@render applyToAll(row, key, label)}
									</div>
								{/each}
							</div>
							<div class="grid gap-2">
								{#if owns('audio')}
									<AudioField
										charts={[row.chart]}
										{client}
										start={edit.startOf(target, row)}
										removable={false}
										bind:length={row.length}
										bind:choice={
											() => row.audio ?? 'keep',
											(next) => (row.audio = next === 'keep' ? null : next)
										}
										{onchange}
									>
										{@render applyToAll(row, 'audio', 'Audio')}
									</AudioField>
								{:else}
									<CompactDrop
										fallback={songAudioName(row.chart)}
										bind:value={row.audio}
										{client}
										{onchange}
									>
										{@render applyToAll(row, 'audio', 'Audio')}
									</CompactDrop>
								{/if}
								<div class="grid cols-fit-56 gap-4 empty:hidden">
									{#each PICTURES.filter(({ kind }) => owns(kind)) as { kind, label } (kind)}
										<PictureField
											{label}
											{kind}
											charts={[row.chart]}
											{client}
											bind:choice={row[kind]}
											instead={kind === 'banner' ? (row.background ?? 'keep') : null}
											{onchange}
										>
											{@render applyToAll(row, kind, label)}
										</PictureField>
									{/each}
								</div>
							</div>
							<button
								type="button"
								class="btn btn-sm justify-self-end"
								disabled={!hasOverride(row)}
								onclick={() => resetRow(row)}
							>
								Reset
							</button>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	</fieldset>

	<fieldset class="fl-grid grid cols-fit-56 gap-4" oninput={onchange}>
		<legend class="col-span-full mb-0">Details</legend>
		<Field
			label="Title"
			required
			problem={nameProblem(edit.details.title)}
			bind:value={edit.details.title}
		/>
		<Field label="Artist" placeholder="None" bind:value={edit.details.artist} />
		{#if scripts && target !== 'quaver'}
			<Field
				label="Title, original script"
				placeholder={edit.details.title}
				bind:value={edit.details.titleOriginal}
			/>
			<Field
				label="Artist, original script"
				placeholder={edit.details.artist}
				bind:value={edit.details.artistOriginal}
			/>
		{/if}
		{#if target === 'etterna'}
			<Field label="Subtitle" placeholder="None" bind:value={edit.details.subtitle} />
		{/if}
		{#if forSong('creator')}
			<Field
				label="Creator"
				placeholder={song.charts[0]?.creator}
				bind:value={edit.details.creator}
			/>
		{/if}
		{#if forSong('source')}
			<Field label="Source" placeholder="None" bind:value={edit.details.source} />
		{/if}
		{#if forSong('genre')}
			<Field
				label="Genre"
				placeholder="None"
				bind:value={() => edit.genreText(target), (value) => edit.setGenre(target, value)}
			/>
		{/if}
		{#if forSong('tags')}
			<Field class="col-span-full" label="Tags" placeholder="None" bind:value={edit.details.tags} />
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
		<Field
			label="Offset in ms"
			type="number"
			{...NUMBERS.offset}
			placeholder="0"
			problem={numberProblem(edit.offset, 'offset')}
			bind:value={edit.offset}
		/>
		{#if forSong('preview')}
			<Field
				class="tabular-nums"
				label="Preview time"
				only={TIME_ONLY}
				placeholder="None"
				problem={edit.previewProblem}
				bind:value={() => edit.previewText(target), (value) => edit.setPreview(target, value)}
			/>
		{/if}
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
				{#each ['od', 'hp'] as const as key (key)}
					<Field
						label={LABELS[key]}
						type="number"
						{...NUMBERS[key]}
						placeholder={String(batchSettings[key] ?? MAP_DEFAULTS[key])}
						problem={numberProblem(edit[key], key)}
						bind:value={edit[key]}
					/>
				{/each}
				<Field
					label="Audio lead-in in ms"
					type="number"
					{...NUMBERS.audioLeadIn}
					placeholder={String(batchSettings.audioLeadInMs ?? MAP_DEFAULTS.audioLeadInMs)}
					problem={numberProblem(edit.audioLeadIn, 'audioLeadIn')}
					bind:value={edit.audioLeadIn}
				/>
			{/if}
		{/if}
	</fieldset>

	{#if forSong('audio') || forSong('background') || forSong('banner')}
		<fieldset class="grid cols-fit-56 gap-4">
			<legend class="col-span-full mb-0">Media</legend>
			{#if forSong('audio')}
				<AudioField
					charts={picked}
					{client}
					start={edit.startOf(target)}
					bind:choice={edit.audio}
					bind:length={edit.length}
					{onchange}
				/>
			{/if}
			{#each PICTURES as { kind, label } (kind)}
				{#if forSong(kind)}
					<PictureField
						{label}
						{kind}
						charts={picked}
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
	{/if}

	<div class="grid justify-items-end">
		<button
			type="button"
			class="btn"
			aria-label="Reset details, timing and media"
			disabled={!songChanged}
			onclick={resetSong}
		>
			Reset
		</button>
	</div>
</div>
