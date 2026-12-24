<script lang="ts">
	let { playing, onclick }: { playing: boolean; onclick: () => void } = $props();
</script>

<!-- As large as the picture, so a click anywhere on it counts. -->
<button
	type="button"
	class="absolute inset-0 grid w-full cursor-pointer place-items-center rounded-lg"
	aria-label={playing ? 'Pause' : 'Play'}
	{onclick}
>
	<svg
		class={[
			'w-16 rounded-full bg-[hsl(333_10%_30%/0.9)] p-4 group-hover/player:opacity-100 can-hover:opacity-0 can-hover:transition-opacity can-hover:group-has-focus-visible/player:opacity-100',
			playing && 'no-hover:opacity-0'
		]}
		viewBox="0 0 24 24"
		fill="currentColor"
		aria-hidden="true"
	>
		<path d={playing ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M7 4.5v15L20 12z'} />
	</svg>
</button>
