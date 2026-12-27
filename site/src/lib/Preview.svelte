<script lang="ts">
	import type { Chart } from '@watari/convert';
	import { onMount } from 'svelte';
	import PlayButton from './PlayButton.svelte';

	interface Props {
		chart: Chart;
		notes: Int32Array;
	}

	let { chart, notes }: Props = $props();

	/** The most a column takes. Wider ones do not look like a playfield any more. */
	const LANE = 84;
	/** Milliseconds between the top and the bottom of the picture. */
	const WINDOW = 1400;
	let canvas = $state<HTMLCanvasElement>();
	let start = $derived(notes[0] ?? 0);
	let position = $derived(start);
	let playing = $state(false);
	let scrubbing = $state(false);
	let width = $state(0);

	const end = $derived(start + chart.lengthMs);
	const maxHold = $derived.by(() => {
		let longest = 0;
		for (let i = 0; i < notes.length; i += 4) {
			const length = (notes[i + 1] ?? 0) - (notes[i] ?? 0);
			if (length > longest) longest = length;
		}
		return longest;
	});

	let colours = $state.raw<{ line: string; notes: string[] }>();

	$effect(() => {
		if (!canvas) return;
		const style = getComputedStyle(canvas);
		colours = {
			line: style.getPropertyValue('--color-line'),
			notes: [
				style.getPropertyValue('--color-ink'),
				style.getPropertyValue('--color-hold'),
				style.getPropertyValue('--color-roll'),
				style.getPropertyValue('--color-mine')
			]
		};
	});

	function clock(ms: number): string {
		const seconds = Math.max(0, Math.floor(ms / 1000));
		return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
	}

	$effect(() => {
		if (!canvas || width === 0 || !colours) return;
		const height = 360;
		const scale = window.devicePixelRatio || 1;
		const [w, h] = [Math.round(width * scale), Math.round(height * scale)];
		if (canvas.width !== w) canvas.width = w;
		if (canvas.height !== h) canvas.height = h;
		const context = canvas.getContext('2d');
		if (!context) return;
		context.setTransform(scale, 0, 0, scale, 0, 0);
		context.clearRect(0, 0, width, height);
		const lane = Math.min(LANE, width / chart.keys);
		const across = lane * chart.keys;
		context.translate((width - across) / 2, 0);
		context.fillStyle = colours.line;
		// The sides have a line too where the columns do not fill the picture.
		for (let i = 0; i <= chart.keys; i++) context.fillRect(Math.round(i * lane), 0, 1, height);
		const y = (ms: number) => height - 24 - ((ms - position) / WINDOW) * (height - 24);
		context.fillRect(0, height - 24, across, 2);
		const earliest = position - 100 - maxHold;
		let lo = 0;
		let hi = notes.length / 4;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if ((notes[mid * 4] ?? 0) < earliest) lo = mid + 1;
			else hi = mid;
		}
		for (let i = lo * 4; i < notes.length; i += 4) {
			const from = notes[i] ?? 0;
			const to = notes[i + 1] ?? 0;
			const column = notes[i + 2] ?? 0;
			const kind = notes[i + 3] ?? 0;
			if (from > position + WINDOW) break;
			if (to < position - 100) continue;
			const left = column * lane + 3;
			context.fillStyle = colours.notes[kind] ?? '';
			if (kind === 3) {
				context.beginPath();
				context.arc(left + lane / 2 - 3, y(from), 5, 0, Math.PI * 2);
				context.fill();
				continue;
			}
			if (to > from) {
				context.globalAlpha = 0.45;
				context.fillRect(left + lane * 0.15, y(to), lane * 0.7 - 6, y(from) - y(to));
				context.globalAlpha = 1;
			}
			context.fillRect(left, y(from) - 8, lane - 6, 8);
		}
	});

	$effect(() => {
		if (!playing || scrubbing) return;
		let last = performance.now();
		let frame = requestAnimationFrame(function step(now) {
			position = Math.min(end, position + Math.max(0, Math.min(100, now - last)));
			last = now;
			if (position >= end) playing = false;
			else frame = requestAnimationFrame(step);
		});
		return () => cancelAnimationFrame(frame);
	});

	onMount(() => {
		playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
	});

	function toggle() {
		if (!playing && position >= end) position = start;
		playing = !playing;
	}
</script>

<svelte:window
	onpointerup={() => (scrubbing = false)}
	onpointercancel={() => (scrubbing = false)}
	onblur={() => (scrubbing = false)}
/>

<div class="group/player relative">
	<div class="relative" bind:clientWidth={width}>
		<div role="img" aria-label="Notes of {chart.name} at {clock(position - start)}">
			<canvas class="h-90 w-full rounded-lg bg-page" bind:this={canvas}></canvas>
		</div>
		<PlayButton {playing} onclick={toggle} />
	</div>
	<div
		class="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-control bg-page py-1.5 pr-2 pl-3"
	>
		<input
			class="min-w-0 flex-[1_1_8rem]"
			type="range"
			min={start}
			max={end}
			step="10"
			bind:value={position}
			style:--fill={(position - start) / (end - start || 1)}
			aria-label="Position in the map"
			aria-valuetext={clock(position - start)}
			onpointerdown={(event) => {
				if (event.button === 0) scrubbing = true;
			}}
			onchange={() => (scrubbing = false)}
		/>
		<span class="font-bold whitespace-nowrap tabular-nums">
			{clock(position - start)} / {clock(chart.lengthMs)}
		</span>
	</div>
</div>
