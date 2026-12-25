<script lang="ts">
	import Page from '#lib/Page.svelte';
	import { games } from '#lib/games.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const pair = $derived(data.pair);
	const from = $derived(games[pair.from]);
	const to = $derived(games[pair.to]);
	const output = $derived((pair.kind === 'skin' && to.skin) || to);
	const keys = $derived(
		![pair.from, pair.to].includes('etterna')
			? 'from 1K to 10K'
			: pair.kind === 'skin'
				? 'in 4K and 7K'
				: 'from 4K to 8K'
	);
	const others = $derived(
		[games.osu, games.quaver, games.etterna]
			.filter((game) => game !== from && game !== to)
			.map(({ name }) => name)
			.join(' and ')
	);
</script>

<Page
	title="{from.name} to {to.name} {pair.kind} converter | Watari"
	description="Convert {from.name} {pair.kind}s {keys} to {to.name} in your browser, one or many at once, without uploading them. Watari also converts maps to and from {others}."
	path="/{pair.slug}/"
	heading="{from.name} to {to.name}{pair.kind === 'skin' ? ' skins' : ''}"
	intro="Convert {from.name} {pair.kind}s {keys} into {output.output} files for {to.name}."
	{pair}
>
	<div class="grid cols-fit-76 gap-10">
		<section>
			<h2>What is kept</h2>
			<ul class="mt-3 list-disc space-y-[0.6rem] pl-5">
				{#each pair.kept as text (text)}<li>{text}</li>{/each}
			</ul>
		</section>
		<section>
			<h2>What changes or is lost</h2>
			<ul class="mt-3 list-disc space-y-[0.6rem] pl-5">
				{#each pair.lost as text (text)}<li>{text}</li>{/each}
			</ul>
		</section>
		<section>
			<h2>Import into {to.name}</h2>
			<ol class="mt-3 list-decimal space-y-[0.6rem] pl-5">
				{#each output.steps as text (text)}<li>{text}</li>{/each}
			</ol>
		</section>
		{#each pair.more ?? [] as { heading, text } (heading)}
			<section>
				<h2>{heading}</h2>
				<p class="mt-3">{text}</p>
			</section>
		{/each}
	</div>
</Page>
