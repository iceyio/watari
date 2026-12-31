<script lang="ts">
	interface Props {
		/** What is copied to the other difficulties. */
		what: string;
		/** They all have it already. */
		done: boolean;
		onapply: () => void;
	}

	let { what, done, onapply }: Props = $props();
</script>

<button
	type="button"
	class="btn btn-sm relative z-1"
	aria-label="Apply to all: {what}"
	disabled={done}
	onclick={onapply}
>
	Apply to all
</button>
