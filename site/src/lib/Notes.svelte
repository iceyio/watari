<script lang="ts">
	import type { Game } from '@watari/convert';

	interface Props {
		/** Something is held over the page. */
		over?: boolean;
		/** Only the two lanes at each edge, beside the options. They stand still. */
		sides?: boolean;
	}

	let { over = false, sides = false }: Props = $props();
	const arrowId = $props.id();

	/** An arrow to the top right. */
	const ARROW =
		'M5.5 2h14A2.5 2.5 0 0 1 22 4.5v14a3.5 3.5 0 0 1-7 0v-4.55l-7.025 7.025a3.5 3.5 0 0 1-4.95-4.95L10.05 9H5.5a3.5 3.5 0 0 1 0-7Z';
	/** Left, down, up and right, as the columns of 4K. */
	const TURNS = [-135, 135, -45, 45];
	/** The few arrows of each lane: the height, up to 43 of 50, and the game that lends its colour. */
	// prettier-ignore
	const lanes: [top: number, game?: Game][][] = [
		[[6, 'osu'], [29]],
		[[17]],
		[[38]],
		[[11, 'malody'], [33]],
		[[24]],
		[[43]],
		[[3, 'etterna']],
		[[36]],
		[[20]],
		[[8, 'quaver'], [41]],
		[[28]],
		[[14], [43, 'malody']]
	];
	const shown = $derived(
		lanes.map((notes, i) => (sides && i > 1 && i < lanes.length - 2 ? [] : notes))
	);
	/** Fainter towards the middle, where the text is. */
	const rest = (lane: number) => 0.22 + 0.045 * Math.abs(lane - (lanes.length - 1) / 2);
</script>

<!--
	A phone has room for 4 lanes and a tablet for 8. All of them are one layer that only moves, so the browser
	draws the notes once. Without motion they stand still.
-->
<div class="absolute inset-0 -z-1 overflow-hidden" aria-hidden="true">
	<svg class="pointer-events-none absolute size-0" aria-hidden="true">
		<defs><path id={arrowId} d={ARROW} /></defs>
	</svg>
	<div
		class={[
			'absolute inset-x-0 top-0 grid h-[200%] grid-cols-4 max-md:*:nth-[n+9]:hidden max-sm:*:nth-[n+5]:hidden sm:grid-cols-8 md:grid-cols-12 [&_svg]:absolute [&_svg]:left-1/2 [&_svg]:size-10 [&_svg]:-translate-x-1/2 [&_svg]:fill-current/18 [&_svg]:stroke-current [&_svg]:stroke-[1.3] [&_svg]:[stroke-linejoin:round] md:[&_svg]:size-13.5',
			!sides && 'motion-safe:animate-fall'
		]}
	>
		{#each shown as notes, i (i)}
			<div
				class={[
					'relative transition-opacity duration-250',
					over ? 'opacity-70' : 'opacity-25 md:opacity-(--rest)'
				]}
				style:--rest={rest(i)}
			>
				{#each [...notes, ...notes.map(([top, game]) => [top + 50, game] as const)] as [top, game] (top)}
					<svg
						viewBox="1 1 22 22"
						style:color={game ? `var(--color-${game})` : 'var(--color-edge)'}
						style:top="{top}%"
						style:rotate="{TURNS[i % 4]}deg"
					>
						<use href="#{arrowId}" />
					</svg>
				{/each}
			</div>
		{/each}
	</div>
</div>
