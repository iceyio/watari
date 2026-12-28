<script lang="ts">
	import Page from '#lib/Page.svelte';
</script>

<Page
	title="Watari - osu!mania, Quaver, Etterna and Malody converter"
	description="Convert osu!mania, Quaver, Etterna / StepMania and Malody maps and skins for 4K, 7K (1K to 10K) with SV, BPM, hitsounds and keysounds."
	path="/"
	heading="Convert maps and skins"
	intro="For osu!mania, Quaver, Etterna / StepMania and Malody."
>
	<div>
		<h2>What is converted, and what is not</h2>
		<div class="mt-4 grid cols-fit-96 gap-x-12 gap-y-4 text-soft">
			<p>
				The games do not store beatmaps, simfiles and skins the same way, so some things have no
				place on the other side. Notes, holds, BPM changes, scroll velocity (SV), hitsounds,
				keysounds, audio, background, preview point and all difficulties are converted. Between
				osu!mania and Quaver, notes keep their time to the millisecond. Etterna, StepMania and
				Malody count in beats, so notes that are off common snaps move a few milliseconds there.
			</p>
			<p>
				Skins are converted between all four games, those of Etterna and StepMania in 4K and 7K and
				those of Malody as .msz files for version 4.3.7 or .msp files for Malody V. The preview
				shows the stage to scale with falling notes, and for all games but Etterna you can move the
				hit position, the judgements, the combo and the width of the columns before you convert. A
				noteskin for Etterna is partly a program. Watari reads it as text and never runs it, so
				unusual ones may come out incomplete.
			</p>
			<p>
				Watari reads .osz, .osu, .qp, .qua, .sm, .ssc, .mcz, .mc, .osk, .qs, .msz, .msp and zipped
				song or skin folders. Choose several files, or a whole pack, and it converts them together
				into one .zip. Maps can have 1 to 10 keys, in Etterna 4 to 8. Maps for osu! standard, taiko
				and catch, and for the modes of Malody other than Key, are not supported.
			</p>
		</div>
	</div>
</Page>
