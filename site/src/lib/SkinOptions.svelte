<script lang="ts">
	import {
		Cancelled,
		OWN_SIZES,
		QUAVER_JUDGEMENT,
		pictures,
		RHYTHMS,
		SIZE_LIMITS,
		skinKeys,
		TUNING_LIMITS,
		type Client,
		type Game,
		type Look,
		type MalodyVersion,
		type SkinInfo
	} from '@watari/convert';
	import { onDestroy } from 'svelte';
	import HitSoundsField from './HitSoundsField.svelte';
	import MalodyOption from './MalodyOption.svelte';
	import Select from './Select.svelte';
	import SkinPreview from './SkinPreview.svelte';
	import { sameTuning, type SkinEdit } from './edits.svelte.ts';
	import { toast } from './toasts.svelte.ts';

	interface Props {
		skin: SkinInfo;
		edit: SkinEdit;
		target: Game | undefined;
		malody: MalodyVersion;
		/** One of several, which have the version together. */
		several: boolean;
		client: Client;
		converting: boolean;
		onchange: () => void;
	}

	let {
		skin,
		edit,
		target,
		malody = $bindable(),
		several,
		client,
		converting,
		onchange
	}: Props = $props();

	const id = $props.id();
	let shownKeys = $state(0);
	let look = $state.raw<Look>();
	let shownLook: Look | undefined;
	let reading = $state(false);
	let failed = $state(false);

	function closeLook(target: Look | undefined) {
		for (const image of pictures(target)) image.close();
	}

	function setLook(next: Look | undefined) {
		if (shownLook !== next) closeLook(shownLook);
		shownLook = next;
		look = next;
	}

	onDestroy(() => {
		closeLook(shownLook);
		shownLook = undefined;
	});
	const shown = $derived(
		[shownKeys, 4, 7]
			.map((count) => edit.layouts.find(({ keys }) => keys === count))
			.find(Boolean) ?? edit.layouts[0]
	);
	const has = (keys: number) => !target || skinKeys(target, malody).includes(keys);
	/** Etterna leaves the places and the width to the player. */
	const tunable = $derived(target !== 'etterna');
	/** Quaver and Etterna keep the colours of all rhythms. */
	const oneColour = $derived(target === 'osu' || target === 'malody');
	const rhythm = $derived(oneColour ? edit.rhythm : 0);
	const own = $derived(skin.layouts.find(({ keys }) => keys === shown?.keys)?.tuning);
	const changed = $derived(
		(own && shown && !sameTuning(own, shown.tuning)) ||
			edit.sizes.judgement !== OWN_SIZES.judgement ||
			edit.sizes.combo !== OWN_SIZES.combo
	);

	/** In Malody V notes fall down, and the stage is in the middle and has no gaps. */
	const flat = $derived(target === 'malody' && malody === 'V');
	/** In Quaver the player chooses the direction. */
	const directed = $derived(target === 'osu' || (target === 'malody' && !flat));
	const audible = $derived(target !== 'etterna' && !flat);
	/** Quaver and Malody V have no way for a skin to let holds end early. */
	const shortens = $derived(target !== 'quaver' && !flat);
	/** What Malody makes of a long body is not known well enough to tell the two versions of osu! apart. */
	const versions = $derived(target !== 'malody');
	const percy = $derived(!versions && edit.percy === 'stable' ? 'lazer' : edit.percy);
	const holds = $derived(shortens ? percy : 'tail');
	const seen = $derived.by(() => {
		if (!own || !shown || !tunable) return own;
		if (!flat) return shown.tuning;
		return { ...shown.tuning, scroll: 'down' as const, spacing: 0, centre: own.centre };
	});

	const seenSizes = $derived.by(() => {
		if (!tunable) return OWN_SIZES;
		if (target !== 'quaver' || !look?.judgement) return edit.sizes;
		const most = (QUAVER_JUDGEMENT / look.judgement.largest) * 100;
		return { ...edit.sizes, judgement: Math.min(edit.sizes.judgement, most) };
	});

	const SETS = { normal: 'Normal', soft: 'Soft', drum: 'Drum' };
	const SCROLLS = [
		{ value: 'down', label: 'Down' },
		{ value: 'up', label: 'Up' }
	] as const;
	const percyOptions = $derived<readonly { value: SkinEdit['percy']; label: string }[]>([
		...(versions
			? ([
					{ value: 'lazer', label: 'osu!lazer' },
					{ value: 'stable', label: 'osu!stable' }
				] as const)
			: ([{ value: 'lazer', label: 'Keep' }] as const)),
		{ value: 'full', label: 'Full length' }
	]);
	const COLOURS = RHYTHMS.map((rhythm, value) => ({ value, label: `${rhythm} notes` }));
	const soundOptions = $derived<readonly { value: SkinEdit['hitSounds']; label: string }[]>([
		...(skin.soundSets.length > 1
			? skin.soundSets.map((set, index) => ({
					value: (index === 0 ? '' : set) as SkinEdit['hitSounds'],
					label: SETS[set]
				}))
			: [
					{
						value: '' as SkinEdit['hitSounds'],
						label: skin.hitSounds ? 'From the skin' : 'Game default'
					}
				]),
		{ value: 'custom' as SkinEdit['hitSounds'], label: 'Custom files' },
		{ value: 'none' as SkinEdit['hitSounds'], label: 'None' }
	]);
	const all = [
		{ key: 'hitY', label: 'Hit position' },
		{ key: 'columnWidth', label: 'Column width' },
		{ key: 'judgementY', label: 'Judgement position' },
		{ key: 'comboY', label: 'Combo position' },
		{ key: 'spacing', label: 'Column spacing' },
		{ key: 'centre', label: 'Stage position' }
	] as const;
	/** A skin for Malody places judgements and combo only if it has pictures of them. The others show their own. */
	const sliders = $derived(
		all.filter(({ key }) => {
			if (key === 'spacing') return !flat && shown && shown.keys > 1;
			if (key === 'centre') return !flat;
			if (target !== 'malody' || !look) return true;
			return key === 'judgementY' ? look.judgement : key === 'comboY' ? look.combo : true;
		})
	);
	const sizes = $derived(
		(
			[
				{ key: 'judgement', label: 'Judgement size' },
				{ key: 'combo', label: 'Combo size' }
			] as const
		).filter(({ key }) => look?.[key])
	);

	$effect(() => {
		if (!shown) return;
		let current = true;
		let dismiss = () => {};
		failed = false;
		reading = true;
		client.look(skin.id, shown.keys, rhythm, holds).then(
			(result) => {
				if (!current) {
					closeLook(result);
					return;
				}
				setLook(result);
				reading = false;
			},
			(error: Error) => {
				if (!current || error instanceof Cancelled) return;
				dismiss = toast(error.message);
				failed = true;
				reading = false;
			}
		);
		return () => {
			current = false;
			dismiss();
		};
	});
</script>

{#snippet slider(
	{ key, label }: { key: string; label: string },
	[min, max, step]: readonly [number, number, number | 'any'],
	text: string,
	get: () => number,
	set: (value: number) => void
)}
	{const name = $derived(`${id}-${key}`)}
	<div class="grid grid-cols-[minmax(0,1fr)_auto]">
		<label class="font-bold" for={name}>{label}</label>
		<output class="tabular-nums" for={name}>{text}</output>
		<input
			class="col-span-full w-full min-w-0"
			id={name}
			type="range"
			{min}
			{max}
			{step}
			style:--fill={(get() - min) / (max - min)}
			bind:value={get, set}
			aria-valuetext={text}
		/>
	</div>
{/snippet}

<div class="sheet">
	{#if target === 'malody' && !several}
		<MalodyOption bind:version={malody} {onchange} />
	{/if}
	<fieldset>
		<legend>Key counts</legend>
		<ul class="key-pills">
			{#each edit.layouts as layout (layout.keys)}
				{const current = $derived(shown === layout)}
				<li class="key-pill" aria-current={current ? 'true' : undefined}>
					<button
						type="button"
						class="absolute inset-0 cursor-pointer rounded-control"
						aria-pressed={current}
						aria-label="Preview {layout.keys}K"
						onclick={() => (shownKeys = layout.keys)}
					></button>
					<input
						class="relative z-1 cursor-pointer"
						type="checkbox"
						bind:checked={layout.picked}
						disabled={!has(layout.keys)}
						aria-label="{layout.keys}K"
						{onchange}
					/>
					<span class="pointer-events-none">{layout.keys}K</span>
				</li>
			{/each}
		</ul>
	</fieldset>

	{#if shown && own}
		<div class="grid grid-cols-1 items-start gap-6 md:grid-cols-[24rem_minmax(0,1fr)]">
			<section class="grid gap-3" aria-label="Preview">
				<h2 class="md:leading-11">{shown.keys}K, to scale</h2>
				{#if look && look.keys === shown.keys}
					<SkinPreview
						{look}
						tuning={seen ?? own}
						sizes={seenSizes}
						paused={converting || reading}
					/>
				{:else}
					<p class="grid h-130 place-items-center rounded-lg bg-page text-soft md:h-140">
						{failed ? 'No preview' : 'Reading the images'}
					</p>
				{/if}
			</section>

			<div class="grid gap-6">
				{#if tunable}
					<fieldset
						class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"
						oninput={onchange}
					>
						<legend class="mb-0">Layout in {shown.keys}K</legend>
						<button
							type="button"
							class="btn"
							disabled={!changed}
							onclick={() => {
								Object.assign(shown.tuning, own);
								Object.assign(edit.sizes, OWN_SIZES);
								onchange();
							}}
						>
							Reset
						</button>
						{#if directed}
							<Select
								class="col-span-full"
								label="Scroll direction"
								options={SCROLLS}
								bind:value={shown.tuning.scroll}
								{onchange}
							/>
						{/if}
						<div class="col-span-full grid cols-fit-48 gap-x-4 gap-y-3">
							{#each sliders as { key, label } (key)}
								{const min = $derived(Math.min(TUNING_LIMITS[key][0], Math.floor(own[key])))}
								{const max = $derived(Math.max(TUNING_LIMITS[key][1], Math.ceil(own[key])))}
								{@render slider(
									{ key, label },
									[min, max, 'any'],
									String(Math.round(shown.tuning[key])),
									() => shown.tuning[key],
									(value) => (shown.tuning[key] = value)
								)}
							{/each}
						</div>
					</fieldset>
					{#if sizes.length > 0}
						<fieldset class="grid cols-fit-48 gap-x-4 gap-y-3" oninput={onchange}>
							<legend class="col-span-full mb-0">All key counts</legend>
							{#each sizes as { key, label } (key)}
								{@render slider(
									{ key, label },
									[...SIZE_LIMITS, 5],
									`${edit.sizes[key]}%`,
									() => edit.sizes[key],
									(value) => (edit.sizes[key] = value)
								)}
							{/each}
						</fieldset>
					{/if}
				{/if}
				<fieldset class="fl-grid grid cols-fit-48 gap-4" oninput={onchange}>
					<legend class={['col-span-full mb-0', !tunable && 'md:leading-11']}>Details</legend>
					<label class="fl-field">
						<span class="fl-label">Name</span>
						<input type="text" bind:value={edit.name} required />
					</label>
					<label class="fl-field">
						<span class="fl-label">Author</span>
						<input type="text" bind:value={edit.author} />
					</label>
					{#if skin.byRhythm && oneColour}
						<Select label="Note colour" options={COLOURS} bind:value={edit.rhythm} {onchange} />
					{/if}
					{#if look?.percy && target && shortens}
						<Select
							label="Percy"
							options={percyOptions}
							bind:value={() => percy, (value) => (edit.percy = value)}
							{onchange}
						/>
					{/if}
					{#if audible}
						<Select
							label="Hit sounds"
							options={soundOptions}
							bind:value={edit.hitSounds}
							{onchange}
						/>
					{/if}
					{#if audible && edit.hitSounds === 'custom'}
						<HitSoundsField bind:sounds={edit.customHitSounds} {client} {onchange} />
					{/if}
				</fieldset>
			</div>
		</div>
	{/if}
</div>
