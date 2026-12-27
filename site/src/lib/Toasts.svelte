<script lang="ts">
	import { dismiss, shownToasts } from './toasts.svelte.ts';

	let box: HTMLElement;
	/** What had the focus before a toast got it. */
	let before: EventTarget | null = null;

	function close(id: number, button: HTMLElement) {
		const other = [...box.querySelectorAll('button')].findLast((one) => one !== button);
		dismiss(id);
		const next = other ?? before;
		if (next instanceof HTMLElement) next.focus({ preventScroll: true });
	}
</script>

<!-- Warnings and errors lie over the page, so they move nothing in it. The box is always there, since screen
	readers only notice what is added to one that they know. -->
<div
	bind:this={box}
	role="alert"
	aria-atomic="false"
	class="pointer-events-none fixed right-5 bottom-5 z-40 grid w-96 gap-2.5 max-sm:inset-x-4 max-sm:bottom-4 max-sm:w-auto"
	onfocusin={({ relatedTarget }) => {
		if (!box.contains(relatedTarget as Node | null)) before = relatedTarget;
	}}
>
	{#each shownToasts() as { id, text, hint } (id)}
		<!-- The animation of a hint shows nothing. It only counts the time, and waits while someone is on it. -->
		<div
			class={[
				'pointer-events-auto flex items-start gap-3 rounded-panel border border-edge bg-raised py-2 pr-2 pl-4 font-semibold shadow-[0_10px_32px_hsl(333_20%_4%/0.6)] transition duration-200 starting:translate-y-2 starting:opacity-0',
				hint &&
					'animate-hint focus-within:[animation-play-state:paused] hover:[animation-play-state:paused]'
			]}
			onanimationend={() => dismiss(id)}
		>
			<svg
				class="mt-2.5 size-5.5 flex-none text-bad"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2.2"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<path d="M12 3.5 2.5 20h19zM12 10v4.5M12 17.2v.01" />
			</svg>
			<p class="min-w-0 flex-1 py-2.5">{text}</p>
			<button
				type="button"
				class="grid size-11 flex-none cursor-pointer place-items-center rounded-control text-soft transition-colors hover:bg-hover hover:text-ink"
				aria-label="Close"
				onclick={({ currentTarget }) => close(id, currentTarget)}
			>
				<svg
					class="size-4.5"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2.6"
					stroke-linecap="round"
					aria-hidden="true"
				>
					<path d="M5 5l14 14M19 5 5 19" />
				</svg>
			</button>
		</div>
	{/each}
</div>
