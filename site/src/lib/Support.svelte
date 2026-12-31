<script lang="ts">
	import { view } from './view.svelte.ts';

	interface Props {
		/** In the bar on top, where narrow screens have room for the heart only. */
		bar?: boolean;
	}

	let { bar = false }: Props = $props();
</script>

<!-- In a new tab while files are open, since leaving the page closes them. -->
<a
	class="btn flex min-w-11 items-center justify-center gap-2 no-underline hover:bg-hover max-xs:px-2.5"
	href="https://github.com/sponsors/iceyio"
	target={view.open ? '_blank' : undefined}
>
	<span class={{ 'max-[22.5rem]:sr-only': bar }}>{bar ? 'Support' : 'Give a Support'}</span>
	<svg
		class="text-accent"
		viewBox="0 0 24 24"
		width="18"
		height="18"
		fill="currentColor"
		aria-hidden="true"
	>
		<path
			d="M12 21C5.5 16.2 2 12.6 2 8.4A5.4 5.4 0 0 1 7.4 3c1.8 0 3.5.9 4.6 2.3A5.9 5.9 0 0 1 16.6 3 5.4 5.4 0 0 1 22 8.4c0 4.2-3.5 7.8-10 12.6Z"
		/>
	</svg>
</a>
