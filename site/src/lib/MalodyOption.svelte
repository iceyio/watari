<script lang="ts">
	import type { MalodyVersion } from '@watari/convert';
	import { malodySkins } from './games.ts';

	interface Props {
		version: MalodyVersion;
		disabled?: boolean;
		onchange: () => void;
	}

	let { version = $bindable(), disabled = false, onchange }: Props = $props();
</script>

<fieldset {disabled}>
	<legend>Malody version</legend>
	<div class="flex flex-wrap gap-[0.6rem]">
		{#each Object.entries(malodySkins) as [name, extension] (name)}
			<label
				class="flex min-h-11 cursor-pointer items-center gap-[0.6rem] rounded-control bg-page px-[0.9rem] font-extrabold"
			>
				<input type="radio" name="malody" value={name} bind:group={version} {onchange} />
				{name} ({extension})
			</label>
		{/each}
	</div>
</fieldset>
