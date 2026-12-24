<script lang="ts">
	import type { Snippet } from 'svelte';
	import Converter from './Converter.svelte';
	import { origin } from './config.ts';
	import Meta from './Meta.svelte';
	import type { Pair } from './games.ts';
	import { view } from './view.svelte.ts';

	interface Props {
		title: string;
		description: string;
		path: string;
		heading: string;
		intro?: string;
		pair?: Pair;
		children: Snippet;
	}

	let { title, description, path, heading, intro, pair, children }: Props = $props();

	/** What search engines read about the page. */
	const data = $derived({
		'@context': 'https://schema.org',
		'@graph': [
			// Gives the name that is shown above the address in the results.
			...(path === '/' ? [{ '@type': 'WebSite', name: 'Watari', url: `${origin}/` }] : []),
			{
				'@type': 'WebApplication',
				name: pair ? title.replace(' | Watari', '') : 'Watari',
				description,
				url: origin + path,
				image: `${origin}/social.png`,
				applicationCategory: 'UtilitiesApplication',
				operatingSystem: 'Any',
				offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' }
			}
		]
	});
</script>

<Meta {title} {description} {path} />
<svelte:head>
	<!-- eslint-disable-next-line svelte/no-at-html-tags -- only texts of the site itself -->
	{@html `<script type="application/ld+json">${JSON.stringify(data)}<${'/'}script>`}
</svelte:head>

<main>
	<!-- A new pair starts over: what was open belongs to the other one. -->
	{#key path}
		<Converter {heading} {intro} from={pair?.from} to={pair?.to} />
	{/key}
	{#if !view.open}<div class="page-width py-16">{@render children()}</div>{/if}
</main>
