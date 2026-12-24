<script lang="ts">
	import type { BatchEntry } from '@watari/convert';
	import { nameOf, type Entry } from './text.ts';

	let { failed }: { failed: { entry: Entry; result: BatchEntry }[] } = $props();
</script>

<h3>Not converted</h3>
<ul class="mt-2">
	{#each failed as { entry, result }, i (i)}
		<li class="border-t border-line py-[0.6rem] last:pb-0">
			<strong>{nameOf(entry)}</strong> <span class="block text-soft">{result.problem}</span>
		</li>
	{/each}
</ul>
