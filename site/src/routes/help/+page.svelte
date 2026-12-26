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

	<h2>Does it work on SV maps?</h2>
	<p>Yes, scroll velocity is converted between all four games. What to know:</p>
	<ul class="mt-[0.6rem] list-disc space-y-[0.4rem] pl-5">
		<li>
			osu!mania only has speeds from 0.01 to 10. Notes that scroll backwards or jump faster than
			that look different there.
		</li>
		<li>
			Quaver can scroll groups of notes at their own speed. In the other games they follow the main
			scroll velocity, so maps built on that lose the effect.
		</li>
		<li>Etterna shows it only with CMod off. #SPEEDS from Etterna are left out.</li>
	</ul>

	<h2>Do stops and BPM changes work?</h2>
	<p>
		BPM changes are kept. Stops, delays and warps only exist in Etterna. The notes after them stay
		in time with the music, but in the other games the scrolling does not stop.
	</p>

	<h2>What happens to mines, rolls and fakes?</h2>
	<p>
		Mines are kept between Quaver and Etterna, and left out for osu!mania and Malody. Rolls become
		holds, lifts become normal notes, and fakes are left out. The scratch lane of a 7K+1 map becomes
		the eighth column.
	</p>

	<h2>Do keysounded maps work?</h2>
	<p>
		Between osu!mania, Quaver and Malody, yes, but sounds that no note plays are left out, so parts
		of the music can be missing. Etterna gets only the song.
	</p>

	<h2>Are custom hit sounds of a map converted?</h2>
	<p>
		Those of osu!mania maps, such as soft-hitclap2.wav, become keysounds in Quaver and Malody.
		Quaver also plays the hit sound of your skin with them, and keysounds have to be on in its
		options. Malody has one sound per note. Etterna has no hit sounds.
	</p>

	<h2>Do the notes stay in time?</h2>
	<p>
		Between osu!mania and Quaver, to the millisecond. In Etterna, notes on snaps up to 1/16 are
		within 1 ms, and others within about 4 ms at 200 BPM. In Malody a note moves by 2.5 ms at most.
	</p>

	<h2>Which key counts work?</h2>
	<p>1K to 10K, for maps and skins. Etterna has maps from 4K to 8K, and skins for 4K and 7K.</p>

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

	<h2>What does a skin for Malody V lose?</h2>
	<p>
		To Malody V: notes always fall down, the stage is in the middle, all columns have the same width
		without gaps, and there are no sounds. It needs at least 4K. Nobody has tried these skins in the
		game yet, so please report what is off.
	</p>
	<p>
		From Malody V: Watari never runs the script of a skin. Sizes that it sets at the start are kept,
		but effects during play are lost, and a skin that leaves its notes to the script cannot be
		converted.
	</p>

	<h2>The notes come too early or too late</h2>
	<p>
		If it is one map, change “Offset in ms” before you convert it. A positive number makes the notes
		come later. If it is every map, change the offset in the settings of the game instead.
	</p>

	<h2>A skin feels off in osu!mania, Quaver or Malody</h2>
	<p>
		Move “Hit position” and convert again. The positions count from the top of a screen that is 768
		high, and Watari turns them into the numbers of the game. “Reset” goes back to the layout and
		sizes of the skin.
	</p>

	<h2>Notes still go down in osu!lazer</h2>
	<p>
		Lazer ignores the scroll direction and the stage position of a skin, and osu!stable uses them.
		In lazer, set the direction in the osu!mania settings.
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
