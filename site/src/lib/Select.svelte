<script lang="ts" generics="T">
	import type { ClassValue } from 'svelte/elements';

	interface Props {
		label: string;
		value: T;
		options: readonly { readonly value: T; readonly label: string }[];
		onchange: () => void;
		class?: ClassValue;
	}

	let { label, value = $bindable(), options, onchange, class: className }: Props = $props();

	const id = $props.id();
	const labelId = `${id}-label`;
	const buttonId = `${id}-button`;
	const listId = `${id}-list`;
	const optionId = (index: number) => `${id}-option-${index}`;

	let open = $state(false);
	let up = $state(false);
	let maxHeight = $state(320);
	let active = $state(0);

	let root = $state<HTMLDivElement>();
	let trigger = $state<HTMLButtonElement>();
	let list = $state<HTMLDivElement>();

	let typed = '';
	let typedAt = 0;
	let pointer: [number, number] | null = null;

	const selected = $derived(options.findIndex((option) => option.value === value));

	function openAt(index = selected >= 0 ? selected : 0, at: [number, number] | null = null) {
		if (options.length === 0) return;
		active = Math.max(0, Math.min(index, options.length - 1));
		pointer = at;
		open = true;
	}

	function toggle(event: MouseEvent) {
		if (open) open = false;
		else if (event.detail > 0)
			openAt(undefined, [Math.round(event.clientX), Math.round(event.clientY)]);
		else openAt();
		trigger?.focus();
	}

	function choose(index: number) {
		const item = options[index];
		open = false;
		trigger?.focus();
		if (!item || item.value === value) return;
		value = item.value;
		onchange();
	}

	function search(key: string) {
		if (options.length === 0) return;
		const now = Date.now();
		if (now - typedAt > 500) typed = '';
		typedAt = now;
		typed += key.toLowerCase();

		const same = typed.length > 1 && [...typed].every((char) => char === typed[0]);
		const query = same ? typed.slice(0, 1) : typed;
		const start = same ? active + 1 : open ? active : 0;

		for (let step = 0; step < options.length; step++) {
			const index = (start + step) % options.length;
			if (options[index]?.label.toLowerCase().startsWith(query)) {
				openAt(index);
				break;
			}
		}
	}

	function keydown(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey) return;
		const { key } = event;

		if (key === 'Tab') {
			open = false;
			return;
		}
		if (key === 'Escape') {
			if (open) {
				event.preventDefault();
				event.stopPropagation();
				open = false;
			}
			return;
		}
		if (key === ' ' && open && typed && Date.now() - typedAt <= 500) {
			event.preventDefault();
			search(' ');
			return;
		}
		if (key === 'Enter' || key === ' ') {
			event.preventDefault();
			if (open) choose(active);
			else openAt();
			return;
		}
		if (key === 'ArrowDown') {
			event.preventDefault();
			if (!open) openAt();
			else if (!event.altKey) active = Math.min(active + 1, options.length - 1);
			return;
		}
		if (key === 'ArrowUp') {
			event.preventDefault();
			if (!open) openAt();
			else if (event.altKey) choose(active);
			else active = Math.max(active - 1, 0);
			return;
		}
		if (key === 'Home' || key === 'PageUp') {
			event.preventDefault();
			openAt(0);
			return;
		}
		if (key === 'End' || key === 'PageDown') {
			event.preventDefault();
			openAt(options.length - 1);
			return;
		}
		if (key.length === 1 && !event.altKey) {
			event.preventDefault();
			search(key);
		}
	}

	$effect(() => {
		if (!open || !trigger || !list) return;
		const place = () => {
			if (!trigger || !list) return;
			const rect = trigger.getBoundingClientRect();
			const below = window.innerHeight - rect.bottom - 12;
			const above = rect.top - 12;
			const needed = list.scrollHeight + 2;
			up = below < needed && above > below;
			maxHeight = Math.max(120, Math.floor(up ? above : below));
		};
		place();
		window.addEventListener('resize', place);
		return () => window.removeEventListener('resize', place);
	});

	$effect(() => {
		if (!open || !list) return;
		void maxHeight;
		const item = list.children[active];
		if (!(item instanceof HTMLElement)) return;
		const top = item.offsetTop;
		const bottom = top + item.offsetHeight;
		if (top < list.scrollTop) list.scrollTop = top;
		else if (bottom > list.scrollTop + list.clientHeight)
			list.scrollTop = bottom - list.clientHeight;
	});
</script>

<svelte:window
	onpointerdown={(event) => {
		if (open && !root?.contains(event.target as Node | null)) open = false;
	}}
/>

<div
	bind:this={root}
	class={['fl-field', className]}
	onfocusout={(event) => {
		if (open && event.relatedTarget instanceof Node && !root?.contains(event.relatedTarget))
			open = false;
	}}
>
	<label id={labelId} for={buttonId} class="fl-label">{label}</label>
	<div class="relative">
		<button
			bind:this={trigger}
			id={buttonId}
			type="button"
			role="combobox"
			aria-haspopup="listbox"
			aria-expanded={open}
			aria-controls={open ? listId : undefined}
			aria-labelledby={labelId}
			aria-activedescendant={open ? optionId(active) : undefined}
			class={[
				'fl-control flex w-full cursor-pointer items-center justify-between gap-2 rounded-control border text-left font-medium hover:border-accent-light',
				open ? 'border-accent-light' : 'border-edge'
			]}
			onclick={toggle}
			onkeydown={keydown}
		>
			<span class="truncate">{options[selected]?.label ?? ''}</span>
			<svg
				class={[
					'size-[1.1rem] flex-none text-accent-light transition-transform',
					open && 'rotate-180'
				]}
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="3"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<path d="m6 9 6 6 6-6" />
			</svg>
		</button>
		{#if open}
			<div
				bind:this={list}
				id={listId}
				role="listbox"
				tabindex="-1"
				aria-labelledby={labelId}
				style:max-height="{maxHeight}px"
				class={[
					'absolute inset-x-0 z-20 overflow-y-auto overscroll-contain rounded-control border border-edge bg-raised p-1 font-medium shadow-[0_8px_24px_hsl(333_20%_4%/0.5)]',
					up ? 'bottom-full mb-1' : 'top-full mt-1'
				]}
				onmousedown={(event) => event.preventDefault()}
			>
				{#each options as option, index (option.value)}
					<button
						type="button"
						id={optionId(index)}
						role="option"
						tabindex="-1"
						aria-selected={option.value === value}
						class={[
							'flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left outline-none select-none',
							index === active && 'bg-hover',
							option.value === value && 'text-accent-light'
						]}
						onclick={() => choose(index)}
						onpointermove={(event) => {
							if (event.pointerType !== 'mouse') return;
							const x = Math.round(event.clientX);
							const y = Math.round(event.clientY);
							if (!pointer) {
								pointer = [x, y];
								return;
							}
							if (pointer[0] === x && pointer[1] === y) return;
							pointer = [x, y];
							active = index;
						}}
					>
						<span>{option.label}</span>
						{#if option.value === value}
							<svg
								class="size-4 flex-none"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="3"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="M5 13l4 4L19 7" />
							</svg>
						{/if}
					</button>
				{/each}
			</div>
		{/if}
	</div>
</div>
