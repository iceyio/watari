<script lang="ts">
	import type { Game } from '@watari/convert';

	/** Something is held over the page. */
	let { over = false }: { over?: boolean } = $props();

	const ROWS = 24;
	/** The few notes of each lane: row, length in rows (0 for a tap), and the game that lends its colour. */
	// prettier-ignore
	const lanes: [row: number, length: number, game?: Game][][] = [
		[[3, 0], [15, 5, 'osu']],
		[[10, 0]],
		[[4, 0], [21, 0, 'etterna']],
		[[14, 0]],
		[[1, 0, 'quaver']],
		[[18, 0]],
		[[8, 0]],
		[[22, 0]],
		[[2, 0], [15, 0, 'osu']],
		[[19, 4]],
		[[5, 5, 'quaver'], [17, 0]],
		[[2, 0], [13, 0, 'etterna']]
	];
	/** Fainter towards the middle, where the text is. */
	const rest = (lane: number) => 0.1 + 0.05 * Math.abs(lane - (lanes.length - 1) / 2);
</script>

<!--
	A phone has room for 4 lanes and a tablet for 8. All of them are one layer that only moves, so the browser
	draws the notes once. Without motion they stand still.
-->
<div class="absolute inset-0 -z-1 overflow-hidden" aria-hidden="true">
	<div
		class="absolute inset-x-0 top-0 grid h-[200%] grid-cols-4 motion-safe:animate-fall max-md:*:nth-[n+9]:hidden max-sm:*:nth-[n+5]:hidden sm:grid-cols-8 md:grid-cols-12"
	>
		{#each lanes as notes, i (i)}
			<div
				class={[
					'relative transition-opacity duration-250',
					over ? 'opacity-50' : 'opacity-20 md:opacity-(--rest)'
				]}
				style:--rest={rest(i)}
			>
				{#each [...notes, ...notes.map(([row, ...note]) => [row + ROWS, ...note] as const)] as [row, length, game] (row)}
					<div
						style:--note={game ? `var(--color-${game})` : 'var(--color-edge)'}
						style:top="{(row / ROWS) * 50}%"
						style:height={length ? `${(length / ROWS) * 50}%` : undefined}
						class="absolute inset-x-2 flex min-h-3 items-end rounded-sm bg-(--note)/20"
					>
						<div class="h-3 w-full rounded-sm bg-(--note)/45"></div>
					</div>
				{/each}
			</div>
		{/each}
	</div>
</div>
