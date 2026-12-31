<script lang="ts">
	import {
		Cancelled,
		Client,
		InputError,
		MAP_DEFAULTS,
		type Batch,
		type Converted,
		type Game,
		type InputFile,
		type MalodyVersion,
		type Skipped
	} from '@watari/convert';
	import { onDestroy, tick, untrack } from 'svelte';
	import Backdrop from './Backdrop.svelte';
	import BatchOptions from './BatchOptions.svelte';
	import Check from './Check.svelte';
	import Failures from './Failures.svelte';
	import GameIcon from './GameIcon.svelte';
	import MapOptions, { type Emptied } from './MapOptions.svelte';
	import Notes from './Notes.svelte';
	import Outcome from './Outcome.svelte';
	import Select from './Select.svelte';
	import SkinOptions from './SkinOptions.svelte';
	import SongOptions from './SongOptions.svelte';
	import Start from './Start.svelte';
	import Support from './Support.svelte';
	import Working from './Working.svelte';
	import { filesOf } from './drop.ts';
	import { numberProblem, SkinEdit, SongEdit } from './edits.svelte.ts';
	import { games, malodySkins } from './games.ts';
	import { about, bytes, nameOf, problemOf, refuses, skinKeysOf, type Entry } from './text.ts';
	import { dismissAll, toast } from './toasts.svelte.ts';
	import { view } from './view.svelte.ts';

	interface Props {
		heading: string;
		intro?: string | undefined;
		from?: Game | undefined;
		to?: Game | undefined;
	}

	let { heading, intro, from, to }: Props = $props();

	const all: Game[] = ['osu', 'quaver', 'etterna', 'malody'];
	const versions = (Object.keys(malodySkins) as MalodyVersion[]).map((value) => ({
		value,
		label: `${value} (${malodySkins[value]})`
	}));
	let client = $state.raw(new Client());
	/** Reads what is chosen while something else is open, which stays if nothing comes of it. */
	let opener: Client | undefined;
	onDestroy(() => {
		run++;
		client.close();
		opener?.close();
		dismissAll();
		view.open = false;
		if (url) URL.revokeObjectURL(url);
		shownCover?.close();
		shownCover = null;
	});

	let status = $state<'idle' | 'opening' | 'open' | 'converting' | 'done'>('idle');
	let over = $state(false);
	/** Everything that was found, the songs before the skins. */
	let entries = $state.raw<Entry[]>([]);
	/** Which of several is open to be edited. */
	let editing = $state<number>();
	let chosen = $state<Game>();
	let settings = $state<Emptied>({ ...MAP_DEFAULTS });
	let malody = $state<MalodyVersion>('4.3.7');
	let versionDialog = $state<HTMLDialogElement>();
	let versionAsked = false;
	let result = $state.raw<Converted>();
	let picks = $state<boolean[]>([]);
	let space = $state<number>();
	let progress = $state.raw<{ done: number; total: number }>();
	let stop = $state.raw<AbortController>();
	let stopping = $state(false);
	let batch = $state.raw<Batch>();
	/** Counts up whenever what is being waited for is not wanted any more. */
	let run = 0;
	let url = $state('');
	let picker = $state<HTMLInputElement>();
	let chooser = $state<HTMLButtonElement>();
	let options = $state<HTMLFormElement>();
	let songOptions = $state<SongOptions>();
	let outcome = $state<HTMLElement>();
	let doneDialog = $state<HTMLDialogElement>();
	let celebrated = false;
	let cover = $state.raw<ImageBitmap | null>(null);
	let shownCover: ImageBitmap | null = null;

	function setCover(image: ImageBitmap | null) {
		if (shownCover !== image) shownCover?.close();
		shownCover = image;
		cover = image;
	}

	const several = $derived(entries.length > 1);
	const entry = $derived(several ? entries[editing ?? -1] : entries[0]);
	const skin = $derived(entry?.skin);
	const sources = $derived(new Set(entries.map(({ game }) => game)));
	const source = $derived(
		sources.size === 0 ? from : sources.size === 1 ? [...sources][0] : undefined
	);
	const targets = $derived(all.filter((game) => game !== source));
	const target = $derived(chosen && targets.includes(chosen) ? chosen : undefined);
	const output = $derived(target && (skin ? games[target].skin : games[target]));
	/** The kind of file that a game gets. */
	const outputOf = (game: Game) =>
		!skin ? games[game].output : game === 'malody' ? malodySkins[malody] : games[game].skin?.output;
	const chosenEntries = $derived(
		entries.filter((entry, i) => picks[i] && target && !problemOf(entry, target, malody))
	);
	const nothingPicked = $derived(chosenEntries.length === 0);
	/** Also if the version that is chosen refuses all of them, as another one may not. */
	const skinForMalody = $derived(
		target === 'malody' && entries.some(({ skin, game }, i) => picks[i] && skin && game !== target)
	);
	/** The versions take different files, which is easy to miss, so it is asked for once. */
	$effect(() => {
		if (!skinForMalody || versionAsked || !versionDialog) return;
		versionAsked = true;
		versionDialog.showModal();
	});
	const working = $derived(progress && chosenEntries[progress.done]);
	/** What is missing before the conversion can start. */
	function lacking(target: Game): string {
		if (several) return 'Choose at least one map or skin.';
		const none = !entry?.edit.picked.length;
		if (skin)
			return none
				? 'Choose at least one key count.'
				: `${skinKeysOf(target, malody)} Choose one of them.`;
		if (none) return 'Choose at least one difficulty.';
		return `${games[target].name} has no mode for the difficulties you chose.`;
	}
	const results = $derived(
		(batch?.entries ?? []).flatMap((result, i) => {
			const entry = chosenEntries[i];
			return entry ? [{ entry, result }] : [];
		})
	);
	const failed = $derived(results.filter(({ result }) => result.problem !== null));
	/** What came out, above the result and in the dialog. */
	const madeWhat = $derived(
		!target
			? ''
			: batch
				? `${results.length - failed.length} of ${results.length} converted for ${games[target].name}`
				: 'Converted successfully!'
	);

	/** The background that the map will have, behind its options and next to its name. */
	$effect(() => {
		// Another song can have a difficulty of the same number.
		if (!entry?.song) {
			setCover(null);
			return;
		}
		const source = entry.edit.cover(target);
		let current = true;
		const show = (image: ImageBitmap | null) => {
			if (current) setCover(image);
			else image?.close();
		};
		if (source) client.picture(source, true).then(show, () => show(null));
		else show(null);
		return () => {
			current = false;
		};
	});

	/** The problem or the hint of the last try. The next one takes it away. */
	let unsay = () => {};
	function say(text: string, hint = false) {
		unsay();
		unsay = toast(text, hint);
	}

	/** Whether the result of a batch will probably not fit into the storage of the browser. */
	const tight = $derived(
		several &&
			space !== undefined &&
			chosenEntries.reduce((sum, { song }) => sum + (song?.bytes ?? 0), 0) > space
	);
	$effect(() => {
		// Other files are warned about again.
		if (tight && entries.length > 0)
			return toast(
				`This browser has room for about ${bytes(untrack(() => space) ?? 0)}, and these need more. The conversion will probably stop before the end. Choose fewer at a time.`
			);
	});

	function explain(error: unknown): string {
		if (error instanceof InputError) return error.message;
		console.error(error);
		return 'Watari ran into a fault of its own with this file. Nothing was converted. Other files may still work.';
	}

	async function open(inputs: InputFile[], lost: Skipped[] = []) {
		if (inputs.length + lost.length === 0) return;
		forget();
		const mine = run;
		dismissAll();
		// What was open stays on the screen until then. Most files take no time that is worth showing.
		status = 'opening';
		const began = performance.now();
		opener?.close();
		const mineToo = (opener = new Client());
		try {
			const found = await mineToo.open(inputs, (done, total) => {
				if (mine === run && performance.now() - began > 300) progress = { done, total };
			});
			if (mine !== run) return;
			const skipped = [...lost, ...found.skipped];
			if (found.songs.length + found.skins.length === 0) {
				const reasons = new Set(skipped.map(({ reason }) => reason));
				say(
					reasons.size
						? ['Nothing in these files can be converted.', ...[...reasons].slice(0, 3)].join(' ')
						: 'There is no map or skin in these files. Watari reads .osz, .osu, .qp, .qua, .sm, .ssc, .mcz, .mc, .osk, .qs, .msz, .msp and zipped song or skin folders.'
				);
				stay();
				return;
			}
			client.close();
			client = mineToo;
			opener = undefined;
			entries = [
				...found.songs.map((song) => {
					return { song, skin: undefined, game: song.game, edit: new SongEdit(song) };
				}),
				...found.skins.map((skin) => {
					return { song: undefined, skin, game: skin.game, edit: new SkinEdit(skin) };
				})
			];
			view.open = true;
			status = 'open';
			picks = entries.map(() => true);
			const broken = skipped.filter((file) => file.broken).length;
			if (broken) toast(`${count(broken, 'file')} could not be opened`);
			editing = undefined;
			// The page of a conversion has its target. Elsewhere it is the first game that takes everything.
			if (to && targets.includes(to)) chosen = to;
			else if (!target || entries.every((entry) => refuses(entry, target, malody)))
				chosen =
					targets.find((game) => entries.every((entry) => !refuses(entry, game, malody))) ??
					targets.find((game) => entries.some((entry) => !refuses(entry, game, malody))) ??
					targets[0];
			client.room().then(
				(bytes) => {
					if (mine === run) space = bytes;
				},
				() => {}
			);
			await showTop();
		} catch (error) {
			if (mine !== run || error instanceof Cancelled) return;
			say(explain(error));
			stay();
		} finally {
			if (mine === run) progress = undefined;
		}
	}

	async function cancelOpening() {
		run++;
		stay();
		progress = undefined;
		await tick();
		chooser?.focus();
	}

	/** Nothing new is opened. */
	function stay() {
		opener?.close();
		opener = undefined;
		status = entries.length > 0 ? 'open' : 'idle';
	}

	/** Whether a field has something in it that cannot be used. The first of them gets the focus. */
	async function invalid(): Promise<boolean> {
		songOptions?.reveal();
		await tick();
		// Each says what is wrong, instead of the bubble of the browser, and the first one also over the page.
		if (!options || options.checkValidity()) return false;
		const field = options.querySelector<HTMLInputElement>('input:invalid');
		if (!field) return true;
		say(`${field.labels?.[0]?.textContent}: ${field.validationMessage}`, true);
		field.addEventListener('input', unsay, { once: true });
		field.focus({ preventScroll: true });
		field.scrollIntoView({ block: 'center' });
		return true;
	}

	/** The name of what is open is above the form. */
	async function showTop() {
		await tick();
		scrollTo(0, 0);
		options?.focus({ preventScroll: true });
	}

	function edit(index: number) {
		editing = index;
		return showTop();
	}

	async function leave() {
		if (await invalid()) return;
		const index = editing;
		editing = undefined;
		await tick();
		const button = document.getElementById(`edit-${index}`);
		button?.focus({ preventScroll: true });
		button?.scrollIntoView({ block: 'center' });
	}

	/** The result no longer fits the options, nor does one that is on its way. */
	function forget() {
		run++;
		stop?.abort();
		stop = undefined;
		progress = undefined;
		doneDialog?.close();
		if (url) URL.revokeObjectURL(url);
		url = '';
		result = undefined;
		batch = undefined;
		if (status === 'done' || status === 'converting') status = 'open';
	}

	async function convert(event: SubmitEvent) {
		event.preventDefault();
		if (editing !== undefined) return leave();
		if (!entry && !several) return;
		if (!target) return;
		if ((await invalid()) || status === 'converting') return;
		if (nothingPicked) return say(lacking(target), true);
		if (!entry) return convertAll(target);
		forget();
		const mine = run;
		unsay();
		status = 'converting';
		try {
			const made = await (entry.skin
				? client.convertSkin({
						skin: entry.skin.id,
						target,
						malody,
						...entry.edit.changes()
					})
				: client.convert({
						...mapSettings(),
						...entry.edit.changes(target),
						song: entry.song.id,
						target
					}));
			if (mine !== run) return;
			result = made;
			url = URL.createObjectURL(made.file);
			status = 'done';
			await tick();
			outcome?.focus();
			celebrate();
		} catch (error) {
			if (mine !== run || error instanceof Cancelled) return;
			say(explain(error));
			status = 'open';
		}
	}

	async function convertAll(target: Game) {
		forget();
		const mine = run;
		unsay();
		status = 'converting';
		stopping = false;
		stop = new AbortController();
		const items = chosenEntries.map(({ song, skin, edit }) =>
			song
				? { song: song.id, changes: edit.changed ? edit.changes(target) : undefined }
				: { skin: skin.id, changes: edit.changed ? edit.changes() : undefined }
		);
		try {
			const made = await client.convertAll(
				items,
				target,
				{ ...mapSettings(), malody },
				(done, total) => {
					if (mine === run) progress = { done, total };
				},
				stop.signal
			);
			if (mine !== run) return;
			progress = undefined;
			status = made ? 'done' : 'open';
			if (made) {
				batch = made;
				if (made.file) url = URL.createObjectURL(made.file);
			}
			await tick();
			(made ? outcome : options)?.focus();
			// What failed is listed on the page, and is not covered.
			if (made?.file && failed.length === 0) celebrate();
		} catch (error) {
			if (mine !== run || error instanceof Cancelled) return;
			progress = undefined;
			say(explain(error));
			status = 'open';
		}
	}

	/** Once, or it would have to be closed after every conversion. */
	function celebrate() {
		if (celebrated) return;
		celebrated = true;
		doneDialog?.showModal();
	}

	function mapSettings() {
		const { od, hp, audioLeadInMs, pack, svMode, soundMode } = settings;
		return {
			od: od ?? MAP_DEFAULTS.od,
			hp: hp ?? MAP_DEFAULTS.hp,
			// Another game has no field that could say it.
			audioLeadInMs: numberProblem(audioLeadInMs, 'audioLeadIn')
				? MAP_DEFAULTS.audioLeadInMs
				: (audioLeadInMs ?? MAP_DEFAULTS.audioLeadInMs),
			pack: pack?.trim() || MAP_DEFAULTS.pack,
			svMode: svMode ?? MAP_DEFAULTS.svMode,
			soundMode: soundMode ?? MAP_DEFAULTS.soundMode
		};
	}

	async function drop(event: DragEvent) {
		event.preventDefault();
		over = false;
		if (!event.dataTransfer) return;
		const { files, lost } = await filesOf(event.dataTransfer);
		// Most likely it was meant for a box and missed it. Opening it would close the map and lose the edits.
		if (
			entries.length > 0 &&
			files.length > 0 &&
			files.every(({ path }) => /^[^/]+\.(mp3|ogg|wav|flac|png|jpe?g)$/i.test(path))
		)
			return say('Drop audio and pictures on their box.', true);
		await open(files, lost);
	}

	const count = (many = 0, what: string) => many && `${many} ${what}${many === 1 ? '' : 's'}`;
</script>

<!-- Files can be dropped anywhere, also while others are open. -->
<svelte:window
	ondragover={(event) => {
		event.preventDefault();
		over = !(event.target instanceof Element && event.target.closest('[data-dropzone]'));
	}}
	ondragleave={(event) => {
		if (!event.relatedTarget) over = false;
	}}
	ondropcapture={() => {
		over = false;
	}}
	ondrop={drop}
/>

<input
	bind:this={picker}
	class="sr-only"
	type="file"
	multiple
	accept=".osz,.osu,.qp,.qua,.sm,.ssc,.mcz,.mc,.osk,.qs,.msz,.msp,.zip,.smzip,audio/*,image/*"
	tabindex="-1"
	aria-label="Map or skin files"
	onchange={(event) => {
		const files = [...(event.currentTarget.files ?? [])];
		event.currentTarget.value = '';
		open(files.map((file) => ({ path: file.name, file })));
	}}
/>

{#if entries.length === 0}
	<Start
		{heading}
		{intro}
		{over}
		opening={status === 'opening'}
		{progress}
		bind:chooser
		onchoose={() => picker?.click()}
		oncancel={cancelOpening}
	/>
{/if}

{#if entries.length > 0}
	<div class="relative isolate min-h-[calc(100svh-3.75rem)]">
		{#if cover}
			<Backdrop image={cover} />
		{:else}
			<!-- As tall as the window, not the page, and only where there is room beside the options. It waits a
			     moment, since the background of a map takes its place. -->
			<div
				class="absolute inset-0 -z-1 overflow-clip transition-opacity delay-300 duration-500 max-xl:hidden starting:opacity-0"
				aria-hidden="true"
			>
				<div class="sticky top-0 h-svh">
					<Notes {over} sides />
				</div>
			</div>
		{/if}
		<div class={['column-width grid grid-cols-1 gap-4 pt-6 pb-20', skin && '[--column:60rem]']}>
			<div class="flex flex-wrap items-center gap-x-4 gap-y-3 pb-2">
				{#if cover}
					<canvas
						class="aspect-video w-32 rounded-control object-cover max-xs:w-24"
						aria-hidden="true"
						width={cover.width}
						height={cover.height}
						{@attach (canvas) => {
							if (cover) canvas.getContext('2d')?.drawImage(cover, 0, 0);
						}}
					></canvas>
				{/if}
				<div class="min-w-0 flex-[1_1_12rem]">
					<h1 class="line-clamp-3 text-2xl">
						{entry
							? nameOf(entry)
							: [
									count(entries.filter(({ song }) => song).length, 'map'),
									count(entries.filter(({ skin }) => skin).length, 'skin')
								]
									.filter(Boolean)
									.join(' and ')}
					</h1>
					{#if entry}<p class={cover ? '' : 'text-soft'}>{about(entry)}</p>{/if}
				</div>
				{#if editing === undefined}
					<button
						bind:this={chooser}
						type="button"
						class={['btn', over && 'border-accent text-accent-light']}
						onclick={() => picker?.click()}
					>
						{over ? 'Drop to open' : 'Choose other files'}
					</button>
				{:else}
					<button type="button" class="btn" onclick={leave}>Back to all {entries.length}</button>
				{/if}
				{#if status === 'opening' && progress}
					<Working label="Reading maps" {...progress} oncancel={cancelOpening} />
				{/if}
			</div>

			<form
				class="grid grid-cols-1 gap-4 outline-none inert:opacity-50 inert:transition-opacity inert:delay-300"
				bind:this={options}
				tabindex="-1"
				inert={status === 'opening'}
				novalidate
				onsubmit={convert}
				aria-label="Conversion options"
			>
				{#if editing === undefined}
					<fieldset
						class="relative grid grid-cols-1 gap-3"
						aria-label="Convert to"
						disabled={several && status === 'converting'}
					>
						<div
							class={[
								'flex gap-3 max-sm:gap-2',
								targets.length > 3 && 'max-sm:grid max-sm:grid-cols-2'
							]}
						>
							{#each targets as game (game)}
								<label
									style:--own="var(--color-{game})"
									class="flex min-h-15 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-panel border-2 border-line bg-panel px-4 text-lg font-extrabold transition-colors hover:bg-raised has-checked:border-(--own) has-checked:bg-[color-mix(in_oklab,var(--own)_16%,var(--color-panel))] has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-light max-sm:relative max-sm:flex-col max-sm:justify-center max-sm:gap-1 max-sm:px-1 max-sm:py-2 max-sm:text-base"
								>
									<!-- Three names in a row fit on a phone without the circles, so they fill the box unseen. The border shows the choice. -->
									<input
										class="cursor-pointer accent-(--own) outline-none max-sm:absolute max-sm:inset-0 max-sm:size-full max-sm:opacity-0"
										type="radio"
										name="target"
										value={game}
										bind:group={chosen}
										onchange={forget}
									/>
									<GameIcon {game} />
									<span class="text-(--own)">{games[game].name}</span>
									{#if entry && !(skinForMalody && game === 'malody')}
										<small class="ml-auto text-sm font-semibold text-soft max-md:hidden">
											{outputOf(game)} file
										</small>
									{/if}
								</label>
							{/each}
						</div>
						{#if skinForMalody}
							<!-- Malody is the last of the games, so on a wide screen this lies on its card. -->
							<Select
								class={['version-select', entry && 'in-card']}
								label="Malody version"
								options={versions}
								bind:value={malody}
								onchange={forget}
							/>
						{/if}
					</fieldset>

					{#if result && target && output}
						<Outcome bind:element={outcome} {target} heading={madeWhat} file={result} {url} />
					{:else if batch?.file && target}
						<Outcome
							bind:element={outcome}
							{target}
							heading={madeWhat}
							file={{ fileName: batch.fileName, file: batch.file }}
							{url}
							children={failed.length > 0 ? failures : undefined}
						/>
					{:else}
						<div class="grid gap-2">
							<button
								type="submit"
								class="btn-main min-h-15 text-xl"
								disabled={status === 'converting'}
								aria-disabled={nothingPicked}
							>
								{status === 'converting'
									? 'Converting'
									: target
										? `Convert ${several ? `${chosenEntries.length} ` : ''}to ${games[target].name}`
										: 'Convert'}
							</button>
							{#if several && status === 'converting' && progress}
								<div class="rounded-panel border border-line bg-raised p-4">
									<Working
										label={working ? `Working on ${nameOf(working)}` : 'Converting'}
										{...progress}
										{stopping}
										oncancel={() => {
											stopping = true;
											stop?.abort();
										}}
									/>
								</div>
							{/if}
						</div>
						{#if batch}
							<section class="panel" bind:this={outcome} tabindex="-1" aria-labelledby="none">
								<h2 id="none">None of these could be converted</h2>
								{@render failures()}
							</section>
						{/if}
					{/if}
				{/if}

				{#if !entry}
					<div class="sheet">
						{#if chosenEntries.some(({ song }) => song)}
							<fieldset
								class="fl-grid grid cols-fit-56 gap-4"
								oninput={forget}
								disabled={status === 'converting'}
							>
								<legend class="col-span-full mb-0">For all maps</legend>
								<MapOptions {target} bind:settings onchange={forget} />
							</fieldset>
						{/if}
						<BatchOptions
							{entries}
							bind:picks
							{target}
							{malody}
							disabled={status === 'converting'}
							onchange={forget}
							onedit={edit}
						/>
					</div>
				{:else}
					{#key entry}
						{#if entry.skin}
							<SkinOptions
								skin={entry.skin}
								edit={entry.edit}
								{target}
								{malody}
								{client}
								converting={status === 'converting'}
								onchange={forget}
							/>
						{:else}
							<SongOptions
								bind:this={songOptions}
								song={entry.song}
								edit={entry.edit}
								{target}
								{client}
								bind:settings={
									() => (several ? undefined : settings), (next) => next && (settings = next)
								}
								batchSettings={several ? settings : undefined}
								onchange={forget}
							/>
						{/if}
					{/key}
				{/if}
				{#if editing !== undefined}<button class="btn-main min-h-15 text-xl">Done</button>{/if}
			</form>
		</div>
	</div>
{/if}

<dialog
	bind:this={versionDialog}
	class="m-auto w-[min(26rem,calc(100%-2rem))] rounded-panel border border-line bg-panel p-5 text-ink backdrop:bg-page/80"
	aria-labelledby="version-question"
	onclose={() => {
		// What had the focus before can be gone. Then it is nowhere, or for a moment still in here.
		const { activeElement } = document;
		if (activeElement === document.body || versionDialog?.contains(activeElement))
			options?.focus({ preventScroll: true });
	}}
>
	<h2 id="version-question" class="mb-4 text-center">Which version of Malody?</h2>
	<div class="grid grid-cols-2 gap-3">
		{#each versions as { value } (value)}
			<button
				type="button"
				class="grid min-h-24 cursor-pointer place-content-center rounded-control border border-edge bg-page text-center transition-colors hover:border-accent-light hover:bg-raised"
				onclick={() => {
					if (malody !== value) forget();
					malody = value;
					versionDialog?.close();
				}}
			>
				<span class="text-2xl font-extrabold">{value}</span>
				<span class="text-sm font-semibold text-soft">{malodySkins[value]} file</span>
			</button>
		{/each}
	</div>
</dialog>

<!-- Closing it brings the focus back to the result. -->
<dialog
	bind:this={doneDialog}
	class="m-auto w-[min(26rem,calc(100%-2rem))] rounded-panel border border-line bg-panel p-5 text-center text-ink backdrop:bg-page/80"
	style:--own={target && `var(--color-${target})`}
	aria-labelledby="done"
	closedby="any"
>
	<div class="mb-3 flex justify-center"><Check /></div>
	<h2 id="done">{madeWhat}</h2>
	<div class="mt-5 flex flex-wrap justify-center gap-2">
		<Support />
		<!-- svelte-ignore a11y_autofocus -->
		<button type="button" class="btn" autofocus onclick={() => doneDialog?.close()}>Close</button>
	</div>
</dialog>

{#snippet failures()}
	<Failures {failed} />
{/snippet}
