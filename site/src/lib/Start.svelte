<script lang="ts">
	import type { Game } from '@watari/convert';
	import GameIcon from './GameIcon.svelte';
	import Notes from './Notes.svelte';
	import Working from './Working.svelte';
	import { games } from './games.ts';

	interface Props {
		heading: string;
		intro: string | undefined;
		/** Files are held over the page. */
		over: boolean;
		opening: boolean;
		progress: { done: number; total: number } | undefined;
		chooser: HTMLButtonElement | undefined;
		onchoose: () => void;
		oncancel: () => void;
	}

	let {
		heading,
		intro,
		over,
		opening,
		progress,
		chooser = $bindable(),
		onchoose,
		oncancel
	}: Props = $props();

	const formats: { game: Game; files: string }[] = [
		{ game: 'osu', files: '.osz .osu .osk' },
		{ game: 'quaver', files: '.qp .qua .qs' },
		{ game: 'etterna', files: '.ssc .sm .zip' },
		{ game: 'malody', files: '.mcz .mc .msz .msp' }
	];
	/** The heading in parts, so that each game in it gets its logo. */
	const parts = $derived(
		heading.split(/(osu!mania|Quaver|Etterna|Malody)/).map((text) => ({
			text,
			game: formats.find(({ game }) => games[game].name === text)?.game
		}))
	);
</script>

<section
	class="relative isolate grid min-h-[calc(100svh-3.75rem)] content-center justify-items-center gap-5 overflow-hidden px-4 py-8 text-center"
	aria-labelledby="heading"
>
	<Notes {over} />
	<div>
		<h1 id="heading" class="mb-2 text-title font-black">
			{#each parts as { text, game }, i (i)}
				{#if game}
					<span class="whitespace-nowrap"><GameIcon {game} /> {text}</span>
				{:else}{text}{/if}
			{/each}
		</h1>
		{#if intro}<p>{intro}</p>{/if}
	</div>
	<!-- All of it opens the files: the button reaches to its edges. -->
	<div
		class={[
			'group/drop relative grid min-h-72 w-full max-w-184 content-center justify-items-center gap-3 rounded-[20px] border-2 border-dashed px-5 py-10 transition-colors duration-200 has-[.btn-main:enabled:hover]:border-accent',
			over ? 'border-accent bg-[hsl(333_35%_18%/0.92)]' : 'border-edge bg-[hsl(333_10%_12%/0.88)]'
		]}
	>
		<!-- A small copy of the area around it. -->
		<div
			class="grid size-22 place-items-center rounded-[18px] border-2 border-dashed border-accent text-accent transition-colors group-has-[.btn-main:enabled:hover]/drop:border-accent-light group-has-[.btn-main:enabled:hover]/drop:text-accent-light"
			aria-hidden="true"
		>
			<svg
				viewBox="1 1 22 22"
				width="46"
				height="46"
				fill="none"
				stroke="currentColor"
				stroke-width="1.5"
				stroke-linecap="round"
				stroke-linejoin="round"
			>
				<path d="M9 18V6l11-2.5v12" />
				<circle cx="6.5" cy="18" r="2.7" />
				<circle cx="17.5" cy="15.5" r="2.7" />
			</svg>
		</div>
		<button
			bind:this={chooser}
			type="button"
			class="btn-main mt-3 enabled:after:absolute enabled:after:inset-0 enabled:after:rounded-[18px]"
			disabled={opening}
			onclick={onchoose}
		>
			{opening ? 'Reading the files' : 'Choose files'}
		</button>
		{#if opening && progress}
			<Working label="Reading maps" {...progress} {oncancel} />
		{:else}
			<p class="text-soft">or drop maps, skins, packs or folders here</p>
		{/if}
	</div>
	<ul
		class="flex flex-wrap justify-center gap-x-7 gap-y-2 text-soft"
		aria-label="Files Watari reads"
	>
		{#each formats as { game, files } (game)}
			<li>
				<GameIcon {game} />
				<strong style:color="var(--color-{game})">{games[game].name}</strong>
				{files}
			</li>
		{/each}
	</ul>
</section>
