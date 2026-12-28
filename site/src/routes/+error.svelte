<script lang="ts">
	import { page } from '$app/state';
	const text = $derived(page.status === 404 ? 'There is no such page' : 'Something went wrong');
</script>

<svelte:head>
	<title>{text} | Watari</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main class="grid justify-items-center gap-4 px-5 py-16">
	<h1>{text}</h1>
	<p><a href="/">Go to the converter</a></p>
</main>
