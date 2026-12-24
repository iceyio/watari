<script lang="ts" module>
	import type { MapSettings } from '@watari/convert';

	/** A field that is empty counts as the default. */
	export type Emptied = { [Key in keyof MapSettings]: MapSettings[Key] | null };
</script>

<script lang="ts">
	import { MAP_DEFAULTS, type Game } from '@watari/convert';

	interface Props {
		target: Game | undefined;
		settings: Emptied;
	}

	let { target, settings = $bindable() }: Props = $props();
</script>

{#if target === 'osu'}
	{#each [{ key: 'od', label: 'OD' }, { key: 'hp', label: 'HP' }] as const as { key, label } (key)}
		<label class="field">
			{label}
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
{:else if target === 'etterna'}
	<label class="field">
		Pack
		<input type="text" placeholder={MAP_DEFAULTS.pack} bind:value={settings.pack} />
	</label>
{/if}
