<script lang="ts">
	let { image }: { image: ImageBitmap } = $props();
</script>

<!-- It stays in view behind the options. -->
<div class="absolute inset-0 -z-1 overflow-clip" aria-hidden="true">
	{#key image}
		<!-- Dim enough for text in `ink` on a white picture, but not for text in `soft`. -->
		<canvas
			class="sticky top-0 h-svh w-full object-cover opacity-30 transition-opacity duration-500 starting:opacity-0"
			width={image.width}
			height={image.height}
			{@attach (canvas) => {
				canvas.getContext('2d')?.drawImage(image, 0, 0);
			}}
		></canvas>
	{/key}
</div>
