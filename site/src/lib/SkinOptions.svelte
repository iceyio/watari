<script lang="ts">
	import {
		RHYTHMS,
		skinKeys,
		TUNABLE,
		TUNING_LIMITS,
		type Client,
		type Game,
		type Look,
		type MalodyVersion,
		type SkinInfo
	} from '@watari/convert';
	import { onDestroy } from 'svelte';
	import MalodyOption from './MalodyOption.svelte';
	import SkinPreview from './SkinPreview.svelte';
	import type { SkinEdit } from './edits.svelte.ts';
	import { skinKeysOf } from './text.ts';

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
	let problem = $state('');

	function closeLook(target: Look | undefined) {
		if (!target) return;
		for (const column of target.columns) {
			column.note.image?.close();
			column.head.image?.close();
			column.body?.close();
			column.tail?.image?.close();
			column.receptor.image?.close();
			column.pressed.image?.close();
		}
		target.backdrop?.image?.close();
		target.left?.image?.close();
		target.right?.image?.close();
		target.hint?.image?.close();
		target.light?.image?.close();
		target.judgement?.image?.close();
		for (const digit of target.combo?.digits ?? []) digit.image?.close();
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
	const left = $derived(
		edit.layouts.filter(({ keys }) => !has(keys)).map(({ keys }) => `${keys}K`)
	);
	/** Etterna leaves the places and the width to the player. */
	const tunable = $derived(target !== 'etterna');
	/** Quaver and Etterna keep the colours of all rhythms. */
	const oneColour = $derived(target === 'osu' || target === 'malody');
	const rhythm = $derived(oneColour ? edit.rhythm : 0);
	const own = $derived(skin.layouts.find(({ keys }) => keys === shown?.keys)?.tuning);
	const changed = $derived(own && shown && TUNABLE.some((key) => own[key] !== shown.tuning[key]));

	const all = [
		{ key: 'hitY', label: 'Hit position' },
		{ key: 'columnWidth', label: 'Column width' },
		{ key: 'judgementY', label: 'Judgement position' },
		{ key: 'comboY', label: 'Combo position' }
	] as const;
	/** A skin for Malody places judgements and combo only if it has pictures of them. The others show their own. */
	const sliders = $derived(
		all.filter(
			({ key }) =>
				target !== 'malody' ||
				!look ||
				(key === 'judgementY' ? look.judgement : key === 'comboY' ? look.combo : true)
		)
	);

	$effect(() => {
		if (!shown) return;
		let current = true;
		problem = '';
		reading = true;
		client.look(skin.id, shown.keys, rhythm).then(
			(result) => {
				if (!current) {
					closeLook(result);
					return;
				}
				setLook(result);
				reading = false;
			},
			(error: Error) => {
				if (!current) return;
				problem = error.message;
				reading = false;
			}
		);
		return () => {
			current = false;
		};
	});
</script>

<div class="sheet">
	{#if target === 'malody' && !several}
		<MalodyOption bind:version={malody} {onchange} />
	{/if}
	<fieldset>
		<legend>Key counts</legend>
		<ul class="flex flex-wrap gap-[0.6rem]">
			{#each edit.layouts as layout (layout.keys)}
				<li class="flex items-center rounded-control bg-page">
					<label
						class="flex min-h-11 cursor-pointer items-center gap-[0.6rem] px-[0.9rem] font-extrabold"
					>
						<input
							type="checkbox"
							bind:checked={layout.picked}
							disabled={!has(layout.keys)}
							aria-describedby={has(layout.keys) ? undefined : `${id}-left`}
							{onchange}
						/>
						{layout.keys}K
					</label>
					<button
						type="button"
						class="btn"
						aria-pressed={shown === layout}
						aria-label="Preview {layout.keys}K"
						onclick={() => (shownKeys = layout.keys)}
					>
						Preview
					</button>
				</li>
			{/each}
		</ul>
		{#if target && left.length > 0}
			<p id="{id}-left" class="mt-3 text-soft">
				Left out - {left.join(', ')}. {skinKeysOf(target, malody)}
			</p>
		{/if}
	</fieldset>

	{#if shown && own}
		<div
			class={[
				'grid grid-cols-1 items-start gap-6',
				tunable && 'md:grid-cols-[minmax(0,1fr)_20rem]'
			]}
		>
			<section class="grid gap-3" aria-label="Preview">
				<h2>{shown.keys}K, to scale</h2>
				{#if look && look.keys === shown.keys}
					<SkinPreview
						{look}
						tuning={tunable ? shown.tuning : own}
						paused={converting || reading}
					/>
				{:else if problem}
					<p>{problem}</p>
				{:else}
					<p class="grid h-130 place-items-center rounded-lg bg-page text-soft md:h-160">
						Reading the images
					</p>
				{/if}
				{#if look?.scroll === 'up'}
					<p class="text-soft">The notes of this skin go up. Here they fall down.</p>
				{/if}
			</section>

			{#if tunable}
				<fieldset class="grid gap-3" oninput={onchange}>
					<legend class="mb-0">Positions in {shown.keys}K</legend>
					{#each sliders as { key, label } (key)}
						{const min = $derived(Math.min(TUNING_LIMITS[key][0], Math.floor(own[key])))}
						{const max = $derived(Math.max(TUNING_LIMITS[key][1], Math.ceil(own[key])))}
						<div class="grid grid-cols-[minmax(0,1fr)_auto]">
							<label class="font-bold" for="{id}-{key}">{label}</label>
							<output class="tabular-nums" for="{id}-{key}">{Math.round(shown.tuning[key])}</output>
							<input
								class="col-span-full w-full min-w-0"
								id="{id}-{key}"
								type="range"
								{min}
								{max}
								style:--fill={(shown.tuning[key] - min) / (max - min)}
								step="any"
								bind:value={shown.tuning[key]}
								aria-valuetext={String(Math.round(shown.tuning[key]))}
							/>
						</div>
					{/each}
					<button
						type="button"
						class="btn justify-self-start"
						disabled={!changed}
						onclick={() => {
							Object.assign(shown.tuning, own);
							onchange();
						}}
					>
						Reset
					</button>
				</fieldset>
			{/if}
		</div>
	{/if}

	<fieldset class="grid cols-fit-56 gap-4" oninput={onchange}>
		<legend class="col-span-full mb-0">Details</legend>
		<label class="field">Name<input type="text" bind:value={edit.name} required /></label>
		<label class="field">Author<input type="text" bind:value={edit.author} /></label>
		{#if skin.byRhythm && oneColour}
			<label class="field">
				Note colour
				<select bind:value={edit.rhythm}>
					{#each RHYTHMS as rhythm, index (rhythm)}
						<option value={index}>{rhythm} notes</option>
					{/each}
				</select>
			</label>
		{/if}
	</fieldset>
</div>
