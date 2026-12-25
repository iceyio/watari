<script lang="ts">
	import { grow, type Colour, type Look, type Tuning } from '@watari/convert';
	import { onMount, untrack } from 'svelte';
	import PlayButton from './PlayButton.svelte';

	interface Props {
		look: Look;
		tuning: Tuning;
		/** Hold still: in WebKit, drawing here slows the canvas of the worker many times over. */
		paused: boolean;
	}

	let { look, tuning, paused }: Props = $props();

	/** Height of the screen in the units of the skin. */
	const SCREEN = 768;
	/** Units a note falls in a millisecond. */
	const SPEED = 0.9;
	const STEP = 220;

	let canvas = $state<HTMLCanvasElement>();
	let width = $state(0);
	let height = $state(0);
	let time = $state(1100);
	let playing = $state(false);

	/** A run up and down the columns with a hold in every bar, over and over. */
	const pattern = $derived.by(() => {
		const { keys } = look;
		const steps = keys * 2;
		return {
			length: steps * STEP,
			notes: Array.from({ length: steps }, (_, i) => ({
				at: i * STEP,
				column: i < keys ? i : (i * 3) % keys,
				length: i % 4 === 0 ? STEP * 2.5 : 0
			}))
		};
	});

	const css = ([r, g, b, a]: Colour) => `rgb(${r} ${g} ${b} / ${a / 255})`;

	onMount(() => {
		playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
	});

	$effect(() => {
		if (!playing || paused) return;
		let last = performance.now();
		let frame = requestAnimationFrame(function step(now) {
			time = untrack(() => time) + Math.min(100, now - last);
			last = now;
			frame = requestAnimationFrame(step);
		});
		return () => cancelAnimationFrame(frame);
	});

	$effect(() => {
		if (!canvas || width === 0 || height === 0) return;
		const sharp = window.devicePixelRatio || 1;
		const [w, h] = [Math.round(width * sharp), Math.round(height * sharp)];
		if (canvas.width !== w) canvas.width = w;
		if (canvas.height !== h) canvas.height = h;
		const context = canvas.getContext('2d');
		if (!context) return;
		draw(context, w, h);
	});

	function draw(context: CanvasRenderingContext2D, w: number, h: number) {
		const { hitY, judgementY, comboY } = tuning;
		const factor = tuning.columnWidth / look.tuning.columnWidth;
		const moved = hitY - look.tuning.hitY;
		// Gaps keep their width, columns do not.
		let x = 0;
		const columns = look.columns.map((column, i) => {
			const next = look.columns[i + 1];
			const left = x;
			const own = column.width * factor;
			x += own + (next ? next.x - column.x - column.width : 0);
			const place = (box: typeof column.receptor) => grow(box, look.tuning.hitY, factor);
			return {
				...column,
				left,
				own,
				receptor: place(column.receptor),
				pressed: place(column.pressed)
			};
		});
		const stage = x;
		const { padding } = look;
		const beside = Math.max(look.left?.width ?? 0, look.right?.width ?? 0, 8);
		const wide = stage + 2 * (padding + Math.min(beside, 120));
		// The whole height of the screen, unless the stage is too wide for that.
		const scale = Math.min(h / SCREEN, w / wide);
		context.setTransform(1, 0, 0, 1, 0, 0);
		context.clearRect(0, 0, w, h);
		context.setTransform(scale, 0, 0, scale, (w - stage * scale) / 2, (h - SCREEN * scale) / 2);
		context.beginPath();
		context.rect(-w, 0, stage + 2 * w, SCREEN);
		context.save();
		context.clip();

		const picture = (
			image: ImageBitmap | null,
			left: number,
			top: number,
			width: number,
			height: number
		) => {
			if (image && width > 0 && height > 0) context.drawImage(image, left, top, width, height);
		};

		if (look.backdrop) {
			context.globalAlpha = look.backdrop.alpha;
			picture(look.backdrop.image, -padding, 0, stage + 2 * padding, SCREEN);
			context.globalAlpha = 1;
		}
		for (const { background, left, own } of columns)
			if (background) {
				context.fillStyle = css(background);
				context.fillRect(left, 0, own, SCREEN);
			}
		if (look.lines) {
			context.fillStyle = css(look.lines.colour);
			for (const [i, line] of look.lines.widths.entries())
				context.fillRect(columns[i]?.left ?? stage - line, 0, line, SCREEN);
		}
		const { left, right } = look;
		if (left) picture(left.image, -padding - left.width, 0, left.width, SCREEN);
		if (right) picture(right.image, stage + padding, 0, right.width, SCREEN);

		// Where the pattern is, with a little of the round before and after it.
		const now = time % pattern.length;
		const notes = [-1, 0, 1].flatMap((round) =>
			pattern.notes.map((note) => ({ ...note, at: note.at + round * pattern.length }))
		);
		const pressed = columns.map((_, i) =>
			notes.some(
				({ at, column, length }) => column === i && now >= at && now < at + Math.max(length, 90)
			)
		);

		if (look.light)
			for (const [i, { light, left, own }] of columns.entries())
				if (pressed[i] && light) {
					context.globalAlpha = light[3] / 255;
					const { image, height, bottom } = look.light;
					picture(image, left, bottom + moved - height, own, height);
					context.globalAlpha = 1;
				}

		const receptors = () => {
			for (const [i, { receptor, pressed: down, left, own }] of columns.entries()) {
				const { image, height, bottom } = pressed[i] ? down : receptor;
				picture(image, left, bottom - height, own, height);
			}
		};
		if (!look.receptorsOnTop) receptors();
		if (look.hint) {
			const { image, height, y } = look.hint;
			picture(image, -padding, hitY + y - height / 2, stage + 2 * padding, height);
		}
		if (look.hitLine) {
			context.fillStyle = css(look.hitLine);
			context.fillRect(0, hitY - 0.5, stage, 1);
		}

		for (const { at, column: i, length } of notes) {
			const column = columns[i];
			if (!column) continue;
			const { left, own } = column;
			const end = at + length;
			if (now > end || at - now > SCREEN / SPEED + 200) continue;
			const y = Math.min(hitY, hitY - (at - now) * SPEED);
			const note = length > 0 ? column.head : column.note;
			const height = note.height * factor;
			if (length > 0) {
				const { tail } = column;
				const last = hitY - (end - now) * SPEED;
				const tall = (tail?.height ?? 0) * factor;
				picture(column.body, left, last - tall / 2, own, y - height / 2 - (last - tall / 2));
				if (tail) picture(tail.image, left, last - tall, own, tall);
			}
			picture(note.image, left, y - height, own, height);
		}
		if (look.receptorsOnTop) receptors();

		const { judgement, combo } = look;
		const mark = (text: string, y: number) => {
			context.font = '600 34px sans-serif';
			context.textAlign = 'center';
			context.textBaseline = 'middle';
			context.fillStyle = 'rgb(255 255 255 / 0.75)';
			context.strokeStyle = 'rgb(0 0 0 / 0.75)';
			context.lineWidth = 6;
			context.strokeText(text, stage / 2, y);
			context.fillText(text, stage / 2, y);
		};
		if (!combo) mark('Combo', comboY);
		if (!judgement) mark('Judgement', judgementY);
		if (combo) {
			let total = combo.digits.reduce((sum, digit) => sum + digit.width - combo.overlap, 0);
			total += combo.overlap;
			let at = (stage - total) / 2;
			for (const { image, width, height } of combo.digits) {
				picture(image, at, comboY - height / 2, width, height);
				at += width - combo.overlap;
			}
		}
		if (judgement)
			picture(
				judgement.image,
				(stage - judgement.width) / 2,
				judgementY - judgement.height / 2,
				judgement.width,
				judgement.height
			);
		context.restore();
	}
</script>

<div class="group/player relative" bind:clientWidth={width} bind:clientHeight={height}>
	<div role="img" aria-label="The {look.keys}K stage with falling notes">
		<!-- The dark of a playfield, since most skins are drawn for it. -->
		<canvas class="h-130 w-full rounded-lg bg-[hsl(333_10%_8%)] md:h-160" bind:this={canvas}
		></canvas>
	</div>
	<PlayButton {playing} onclick={() => (playing = !playing)} />
</div>
