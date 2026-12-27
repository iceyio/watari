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
	import Select from './Select.svelte';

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
		<label class="fl-field">
			<span class="fl-label">{label}</span>
			<input
				type="number"
				min="0"
				max="10"
				step="0.1"
				placeholder={String(MAP_DEFAULTS[key])}
				bind:value={settings[key]}
			/>
		</label>
	{/each}
	<label class="fl-field">
		<span class="fl-label">Audio lead-in in ms</span>
		<input
			type="number"
			min="0"
			max="10000"
			step="50"
			placeholder={String(MAP_DEFAULTS.audioLeadInMs)}
			bind:value={settings.audioLeadInMs}
		/>
	</label>
{:else if target === 'etterna'}
	<label class="fl-field">
		<span class="fl-label">Pack</span>
		<input type="text" placeholder={MAP_DEFAULTS.pack} bind:value={settings.pack} />
	</label>
{/if}
