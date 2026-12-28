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

	const repo = 'https://github.com/iceyio/watari';

	/** What search engines read about the page. */
	const data = $derived({
		'@context': 'https://schema.org',
		'@graph':
			path === '/'
				? [
						{
							'@type': 'WebSite',
							'@id': `${origin}/#website`,
							name: 'Watari',
							url: `${origin}/`,
							sameAs: [repo]
						},
						{
							'@type': 'WebApplication',
							'@id': `${origin}/#app`,
							name: 'Watari',
							description,
							url: `${origin}/`,
							image: `${origin}/social.png`,
							applicationCategory: 'UtilitiesApplication',
							operatingSystem: 'Any',
							browserRequirements: 'Requires JavaScript and WebAssembly',
							isAccessibleForFree: true,
							softwareHelp: `${origin}/help/`,
							sameAs: [repo],
							isPartOf: { '@id': `${origin}/#website` },
							offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' }
						}
					]
				: [
						{
							'@type': 'WebApplication',
							name: pair ? pair.title.replace(' | Watari', '') : title.replace(' | Watari', ''),
							description,
							url: origin + path,
							image: `${origin}/social.png`,
							applicationCategory: 'UtilitiesApplication',
							operatingSystem: 'Any',
							browserRequirements: 'Requires JavaScript and WebAssembly',
							isAccessibleForFree: true,
							softwareHelp: `${origin}/help/`,
							isPartOf: { '@id': `${origin}/#website` },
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
