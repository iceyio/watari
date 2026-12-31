<script lang="ts" module>
	import type { MapSettings, SoundMode, SvMode } from '@watari/convert';

	/** A field that is empty counts as the default. */
	export type Emptied = { [Key in keyof MapSettings]: MapSettings[Key] | null };

	export const SV_OPTIONS: readonly { readonly value: SvMode; readonly label: string }[] = [
		{ value: 'sv', label: 'Scroll velocity' },
		{ value: 'const', label: 'Constant speed' }
	];

	export const SOUND_OPTIONS: readonly { readonly value: SoundMode; readonly label: string }[] = [
		{ value: 'both', label: 'Both' },
		{ value: 'hitsounds', label: 'Hitsounds only' },
		{ value: 'keysounds', label: 'Key sounds only' },
		{ value: 'none', label: 'None' }
	];
</script>

<script lang="ts">
	import { MAP_DEFAULTS, type Game } from '@watari/convert';
	import Field from './Field.svelte';
	import Select from './Select.svelte';
	import { NUMBERS, numberProblem } from './edits.svelte.ts';

	interface Props {
		target: Game | undefined;
		settings: Emptied;
		onchange?: () => void;
	}

	let { target, settings = $bindable(), onchange = () => {} }: Props = $props();
</script>

<Select
	label="Scroll"
	options={SV_OPTIONS}
	bind:value={() => settings.svMode ?? MAP_DEFAULTS.svMode, (value) => (settings.svMode = value)}
	{onchange}
/>
{#if target !== 'etterna'}
	<Select
		label="Hitsounds & keysounds"
		options={SOUND_OPTIONS}
		bind:value={
			() => settings.soundMode ?? MAP_DEFAULTS.soundMode, (value) => (settings.soundMode = value)
		}
		{onchange}
	/>
{/if}
{#if target === 'osu'}
	{#each [{ key: 'od', label: 'OD' }, { key: 'hp', label: 'HP' }] as const as { key, label } (key)}
		<Field
			{label}
			type="number"
			{...NUMBERS[key]}
			placeholder={String(MAP_DEFAULTS[key])}
			problem={numberProblem(settings[key], key)}
			bind:value={settings[key]}
		/>
	{/each}
	<Field
		label="Audio lead-in in ms"
		type="number"
		{...NUMBERS.audioLeadIn}
		placeholder={String(MAP_DEFAULTS.audioLeadInMs)}
		problem={numberProblem(settings.audioLeadInMs, 'audioLeadIn')}
		bind:value={settings.audioLeadInMs}
	/>
{:else if target === 'etterna'}
	<Field label="Pack" placeholder={MAP_DEFAULTS.pack} bind:value={settings.pack} />
{/if}
