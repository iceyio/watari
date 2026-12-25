<script lang="ts">
	import type { Game } from '@watari/convert';

	let { game }: { game: Game } = $props();

	const files: Record<Game, string> = {
		osu: 'osu-mania.png',
		quaver: 'quaver.png',
		etterna: 'etterna.svg',
		malody: 'malody.svg'
	};
</script>

<!-- The logo of a game, for osu!mania the icon of the mode. Its name is always next to it. -->
<img
	class="inline-block size-[1.3em] flex-none align-[-0.3em]"
	src="/logos/{files[game]}"
	alt=""
	width="24"
	height="24"
/>
