<script lang="ts">
	import { origin } from './config.ts';

	let { title, description, path }: { title: string; description: string; path: string } = $props();
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={origin + path} />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:url" content={origin + path} />
	<meta property="og:site_name" content="Watari" />
	<meta property="og:type" content="website" />
	<meta property="og:image" content="{origin}/social.png" />
	<meta property="og:image:type" content="image/png" />
	<meta property="og:image:width" content="1280" />
	<meta property="og:image:height" content="640" />
	<meta
		property="og:image:alt"
		content="Watari, with the logos of osu!mania, Quaver, Etterna and Malody"
	/>
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>
