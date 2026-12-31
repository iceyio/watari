<script lang="ts">
	import '@fontsource-variable/nunito/wght.css';
	import '../app.css';
	import { page } from '$app/state';
	import GameIcon from '#lib/GameIcon.svelte';
	import Support from '#lib/Support.svelte';
	import Toasts from '#lib/Toasts.svelte';
	import { games, pairs } from '#lib/games.ts';
	import { view } from '#lib/view.svelte.ts';
	import type { Game } from '@watari/convert';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	const path = $derived(page.url.pathname);
	const sources: Game[] = ['osu', 'quaver', 'etterna', 'malody'];
</script>

<!-- SvelteKit leaves scrollRestoration on 'manual', which flashes the top of the page on reload
     before hydration runs. Hand it back to the browser when leaving the document. -->
<svelte:window
	onbeforeunload={() => {
		history.scrollRestoration = 'auto';
	}}
	onpagehide={() => {
		history.scrollRestoration = 'auto';
	}}
	onpageshow={(event) => {
		if (event.persisted) history.scrollRestoration = 'manual';
	}}
/>

<header class="flex h-15 items-center justify-between gap-4 px-[clamp(1rem,3vw,1.5rem)]">
	<!-- Loads the page anew, which also closes the files that are open. -->
	<a
		class="flex items-center gap-[0.6rem] text-xl font-black no-underline hover:text-inherit"
		href="/"
		data-sveltekit-reload
	>
		<img src="/favicon.svg" alt="" width="32" height="32" />Watari
	</a>
	<!-- Narrow screens have room for the icons only. -->
	<nav class="flex items-center gap-x-5 max-xs:gap-x-0" aria-label="Site">
		<!-- In a new tab while files are open, since leaving the page closes them. -->
		<a
			class="flex min-h-11 items-center gap-2 font-bold no-underline aria-[current=page]:text-accent-light max-xs:min-w-11 max-xs:justify-center"
			href="/help/"
			target={view.open ? '_blank' : undefined}
			aria-current={path === '/help/' ? 'page' : undefined}
		>
			<svg
				viewBox="0 0 24 24"
				width="22"
				height="22"
				fill="none"
				stroke="currentColor"
				stroke-width="2.2"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<circle cx="12" cy="12" r="9.5" />
				<path d="M9.3 9.3a2.75 2.75 0 1 1 4.2 2.4c-1 .6-1.5 1.1-1.5 2.1M12 17v.01" />
			</svg>
			<span class="max-xs:sr-only">Help</span>
		</a>
		<a
			class="flex min-h-11 items-center gap-2 font-bold no-underline max-xs:min-w-11 max-xs:justify-center"
			href="https://github.com/iceyio/watari"
			target={view.open ? '_blank' : undefined}
		>
			<svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor" aria-hidden="true">
				<path
					d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"
				/>
			</svg>
			<span class="max-xs:sr-only">GitHub</span>
		</a>
		<Support bar />
	</nav>
</header>

{@render children()}

{#if !view.open}
	<footer class="page-width border-t border-line pt-8 pb-12">
		<nav class="grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-4" aria-label="All converters">
			{#each sources as source (source)}
				<div>
					<p class="text-md leading-[1.2] font-extrabold text-balance">
						From <GameIcon game={source} />
						<span style:color="var(--color-{source})">{games[source].name}</span>
					</p>
					<ul class="mt-2">
						{#each pairs.filter(({ from }) => from === source) as { slug, kind, to } (slug)}
							<li>
								<a
									class="inline-block py-[0.4rem] no-underline aria-[current=page]:font-extrabold aria-[current=page]:text-accent-light"
									href="/{slug}/"
									aria-current={path === `/${slug}/` ? 'page' : undefined}
								>
									{kind === 'map' ? 'Maps' : 'Skins'} to {games[to].name}
								</a>
							</li>
						{/each}
					</ul>
				</div>
			{/each}
		</nav>
		<p class="mt-8 text-soft">
			© 2026 <a
				class="inline-block py-[0.4rem] font-bold text-ink no-underline hover:text-accent-light"
				href="https://github.com/iceyio"
			>
				Icey
			</a>
		</p>
	</footer>
{/if}

<Toasts />
