<script lang="ts">
	import Meta from '#lib/Meta.svelte';
</script>

<Meta
	title="Help | Watari"
	description="What to do when a map, chart or skin converted with Watari does not show up, looks different or feels off in osu!mania, Quaver, Etterna or Malody."
	path="/help/"
/>

<main class="mx-auto w-[min(100%-2rem,44rem)] pt-12 pb-16 [&>h2]:mt-9 [&>p]:mt-[0.6rem]">
	<h1 class="text-title font-black">Help</h1>

	<h2>A 5K, 6K or 7K chart is missing in Etterna</h2>
	<p>
		Etterna only lists the charts of its current game type. Open the options, go to Select Game and
		choose pump for 5K, solo for 6K or kb7 for 7K. Charts with 4K and 8K are in dance, the usual
		one.
	</p>

	<h2>The whole song is missing in Etterna</h2>
	<p>
		Unpack the .zip into the Songs folder, so that there is a folder for the pack with the song in
		it. If you converted several maps or skins together, unpack it into the folder of Etterna
		itself. Then restart the game.
	</p>

	<h2>Scroll velocity does nothing in Etterna</h2>
	<p>It has no effect with a constant speed. Turn CMod off in the player options.</p>

	<h2>The columns have another size in Etterna</h2>
	<p>
		There the size is a setting of the player. Change the receptor size in the player options until
		it matches the original. It can differ between 4K and 7K.
	</p>

	<h2>A chart from Malody is left out</h2>
	<p>
		Watari only converts the Key mode. A .mcz file can also hold charts for Catch, Pad, Ring and
		other modes, which the other games do not have.
	</p>

	<h2>A skin of Malody is left out, or does not show up there</h2>
	<ul class="mt-[0.6rem] list-disc space-y-[0.4rem] pl-5">
		<li>Malody V cannot open .msz files. Choose V as the Malody version and convert again.</li>
		<li>If you have several .msp files in a .zip, unpack it and choose all files in it.</li>
		<li>
			A skin for Malody V can leave its notes to a script. Watari never runs it, so these skins
			cannot be converted.
		</li>
		<li>
			A .msz file needs a layout for the Key mode, a file such as script-key-4K.mui. Without one it
			uses the layout of Malody itself, which Watari does not have.
		</li>
		<li>
			Layouts with notes from several directions are left out, since the other games have none.
		</li>
	</ul>

	<h2>Malody 4.3.7 or V</h2>
	<p>
		Choose the version you play. Skins for 4.3.7 end in .msz and those for V in .msp. A .msp file
		has one key count, from 4K to 10K. If you convert several, unpack the .zip and open each .msp
		file with the game.
	</p>
	<p>
		In the .msp files of Watari, notes fall down, the stage is in the middle, and all columns have
		the same width without space between them. The sounds of the skin are left out.
	</p>
	<p>Nobody has tried these .msp files in Malody V yet. If something is off, please report it.</p>

	<h2>A skin from Malody V looks different</h2>
	<p>
		These skins often have a script. Watari reads the sizes and places that it sets at the start, as
		far as they can be worked out, and never runs it. What it does during play is lost, such as
		moving marks, changing texts and fading keys. A tilted stage stands straight, without the
		pictures behind it.
	</p>

	<h2>The notes come too early or too late</h2>
	<p>
		If it is one map, change “Offset in ms” before you convert it. A positive number makes the notes
		come later. If it is every map, change the offset in the settings of the game instead.
	</p>

	<h2>A skin feels off in osu!mania, Quaver or Malody</h2>
	<p>
		Move “Hit position” and convert again. The positions count from the top of a screen that is 768
		high, and Watari turns them into the numbers of the game. “Reset” goes back to those of the
		skin.
	</p>

	<h2>A noteskin is refused, or parts are missing</h2>
	<ul class="mt-[0.6rem] list-disc space-y-[0.4rem] pl-5">
		<li>Noteskins made of 3D models cannot be converted, only those made of pictures.</li>
		<li>Watari reads noteskins for 4K (dance) and 7K (kb7).</li>
		<li>
			Many noteskins build on another one. If parts are missing, put both folders into one .zip and
			convert that.
		</li>
		<li>
			A noteskin is partly a program. Watari reads it as text and never runs it, so movement and
			glow are lost.
		</li>
	</ul>

	<h2>Some notes are plain</h2>
	<p>
		The skin has no picture for them, and the game would show its own. Those may not be copied, so
		Watari draws a plain one.
	</p>

	<h2>Are my files uploaded?</h2>
	<p>No. The conversion runs in your browser, and the files stay on your device.</p>

	<h2>About Watari</h2>
	<p>
		Watari is not affiliated with osu!, Quaver, Etterna or Malody. Their logos belong to them. Only
		convert and share maps and skins whose creators are fine with it.
	</p>
	<p><a href="/third-party-notices.txt">Open-source, MIT or Apache 2.0</a></p>

	<div class="mt-10 flex flex-wrap gap-3">
		<a class="btn-main" href="https://github.com/iceyio/watari/issues/new">Report an Issue</a>
		<a class="btn-main bg-raised text-ink hover:bg-hover hover:text-ink" href="/">Return</a>
	</div>
</main>
