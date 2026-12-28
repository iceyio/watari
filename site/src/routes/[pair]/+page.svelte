<script lang="ts">
	import Page from '#lib/Page.svelte';
	import { games, pairs } from '#lib/games.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const pair = $derived(data.pair);
	const from = $derived(games[pair.from]);
	const to = $derived(games[pair.to]);
	const output = $derived((pair.kind === 'skin' && to.skin) || to);
	const reverse = $derived(
		pairs.find((item) => item.kind === pair.kind && item.from === pair.to && item.to === pair.from)
	);
	const sibling = $derived(
		pairs.find((item) => item.kind !== pair.kind && item.from === pair.from && item.to === pair.to)
	);
</script>

<Page
	title={pair.title}
	description={pair.description}
	path="/{pair.slug}/"
	heading="{from.name} to {to.name} {pair.kind}s"
	intro={pair.intro}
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
	<nav
		aria-label="Related converters"
		class="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-soft"
	>
		{#if reverse}
			<a href="/{reverse.slug}/">
				{games[reverse.from].name} to {games[reverse.to].name}
				{reverse.kind} converter
			</a>
		{/if}
		{#if sibling}
			<a href="/{sibling.slug}/">
				{games[sibling.from].name} to {games[sibling.to].name}
				{sibling.kind} converter
			</a>
		{/if}
	</nav>
</Page>
