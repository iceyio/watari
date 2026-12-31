<script lang="ts" generics="T extends string | number | null">
	import type { ClassValue, HTMLInputAttributes } from 'svelte/elements';

	interface Props extends Omit<HTMLInputAttributes, 'value' | 'class' | 'type'> {
		label: string;
		value: T;
		type?: 'text' | 'number';
		/** What is wrong with the value, empty if nothing is. */
		problem?: string;
		/** The only characters that can be typed. */
		only?: RegExp;
		class?: ClassValue;
	}

	let {
		label,
		value = $bindable(),
		type = 'text',
		problem = '',
		only = type === 'number' ? /^[\d.,+-]*$/ : undefined,
		class: className,
		...rest
	}: Props = $props();

	const id = $props.id();
	/** Text that was pasted into a number, which counts as empty. */
	let unread = $state(false);
	const wrong = $derived(unread ? 'Only a number' : problem);
	/** Not while it is typed for the first time. One that was wrong before says so at once. */
	// svelte-ignore state_referenced_locally
	let told = $state(problem !== '');
	const said = $derived(told ? wrong : '');
</script>

<div class={['fl-field', className]}>
	<label class="fl-label" for={id}>{label}</label>
	<input
		{...rest}
		{id}
		{type}
		bind:value
		aria-invalid={said ? 'true' : undefined}
		aria-describedby={said ? `${id}-problem` : undefined}
		{@attach (input) => input.setCustomValidity(wrong)}
		onbeforeinput={(event) => {
			// Pasted text is only refused where the field would hide what is wrong with it.
			const typed = event.inputType === 'insertText';
			const text = event.data ?? '';
			if (only && (typed || type === 'number') && !only.test(typed ? text : text.trim()))
				event.preventDefault();
		}}
		oninput={({ currentTarget }) => {
			unread = currentTarget.validity.badInput;
			if (!wrong) told = false;
		}}
		onblur={() => (told = wrong !== '')}
		oninvalid={(event) => {
			event.preventDefault();
			told = true;
		}}
	/>
	{#if said}<span class="fl-problem" id="{id}-problem">{said}</span>{/if}
</div>
