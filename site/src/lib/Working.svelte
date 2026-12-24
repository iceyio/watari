<script lang="ts">
	interface Props {
		label: string;
		done: number;
		total: number;
		stopping?: boolean;
		oncancel: () => void;
	}

	let { label, done, total, stopping = false, oncancel }: Props = $props();
	const id = $props.id();
</script>

<div
	class="grid w-full max-w-lg grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-5 gap-y-[0.35rem] text-left"
>
	<label class="font-semibold" for={id}>{label}</label>
	<span class="tabular-nums">{done} of {total}</span>
	<progress class="col-span-2 row-start-2 w-full" {id} value={done} max={total}></progress>
	<!-- `relative` puts it above the part of the drop area that opens files. -->
	<button
		type="button"
		class="btn relative col-start-3 row-span-2 row-start-1 bg-hover"
		disabled={stopping}
		onclick={oncancel}
	>
		{stopping ? 'Stopping' : 'Cancel'}
	</button>
</div>
