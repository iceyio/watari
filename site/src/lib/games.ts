import type { Game, MalodyVersion } from '@watari/convert';

interface Output {
	output: string;
	steps: string[];
}

export const games: Record<Game, Output & { name: string; skin?: Output }> = {
	osu: {
		name: 'osu!mania',
		output: '.osz',
		steps: [
			'Open the .osz file, or drag it onto the osu! window.',
			'Go to song select and switch to osu!mania.',
			'Search for the title. The set is there with every difficulty you picked.'
		],
		skin: {
			output: '.osk',
			steps: [
				'If you have a skin of the same name, change the name first. osu! could mix the two up.',
				'Open the .osk file, or drag it onto the osu! window.',
				'Choose the skin in the options, under Skin.',
				'Play a map with the same keys. If the notes feel off, move the hit position and convert again.'
			]
		}
	},
	quaver: {
		name: 'Quaver',
		output: '.qp',
		steps: [
			'Start Quaver and drag the .qp file onto its window.',
			'Go to song select and wait until the import has finished.',
			'Search for the title.'
		],
		skin: {
			output: '.qs',
			steps: [
				'If you have a skin of the same name, change the name first. Quaver overwrites it.',
				'Start Quaver and drag the .qs file onto its window. It switches to the skin by itself.',
				'Play a map with the same keys. If the notes feel off, move the hit position and convert again.'
			]
		}
	},
	etterna: {
		name: 'Etterna',
		output: '.zip',
		steps: [
			'Unpack the .zip into the Songs folder of Etterna. You get a folder with the name of the pack and the song in it.',
			'Start Etterna, or restart it if it is already open.',
			'Look for the pack in the song wheel. It is named Watari unless you changed that.',
			'Charts with 5, 6 or 7 keys are only listed after you choose pump, solo or kb7 in the options, under Select Game.'
		],
		skin: {
			output: '.zip',
			steps: [
				'Unpack the .zip into the folder of Etterna, the one that has NoteSkins in it.',
				'Start Etterna, or restart it if it is already open.',
				'Choose the noteskin in the player options of a 4K song. For 7K, first choose kb7 in the options, under Select Game.',
				'Set the receptor size there too.'
			]
		}
	},
	malody: {
		name: 'Malody',
		output: '.mcz',
		steps: [
			'Import the .mcz file in Malody, the same way as a chart from someone else.',
			'Go to the song list and choose the Key mode.',
			'Search for the title. The song has every difficulty you picked.'
		],
		skin: {
			output: '.msz or .msp',
			steps: [
				'Choose the version of Malody you play before you convert. 4.3.7 gets a .msz file and V a .msp file.',
				'For 4.3.7, import the .msz file, the same way as a skin from someone else, and choose the skin in the settings of Malody.',
				'For V, open the .msp file with the game. Several key counts come as a .zip with a .msp file for each, so unpack it first.',
				'Play a chart of the Key mode with the same keys. If the notes feel off, move the hit position and convert again.'
			]
		}
	}
};

/** The files that the versions of Malody open as skins. */
export const malodySkins: Record<MalodyVersion, string> = { '4.3.7': '.msz', V: '.msp' };

export interface Pair {
	slug: string;
	kind: 'map' | 'skin';
	from: Game;
	to: Game;
	title: string;
	description: string;
	intro: string;
	/** What makes this conversion different from the others. */
	kept: string[];
	lost: string[];
	/** For what the lists have no room for. */
	more?: { heading: string; text: string }[];
}

const both = 'Audio, background, preview point, title, artist, creator and every difficulty.';

export const pairs: Pair[] = [
	{
		slug: 'osu-mania-to-quaver-map-converter',
		kind: 'map',
		from: 'osu',
		to: 'quaver',
		title: 'osu!mania to Quaver map converter (.osz to .qp) | Watari',
		description:
			'Convert osu!mania .osz and .osu beatmaps (1K to 10K) into Quaver .qp files in your browser, keeping SV, BPM and keysounds. Nothing is uploaded.',
		intro: 'Convert osu!mania .osz and .osu beatmaps from 1K to 10K into .qp files for Quaver.',
		kept: [
			both,
			'Every note and hold, to the millisecond.',
			'Scroll velocity, keysounds and hit sounds, also those that the map brings along as files.'
		],
		lost: [
			'Storyboards, videos, breaks and kiai time.',
			'OD and HP. Quaver sets judgement for the player, not for the map.',
			'The title in its original script. Quaver has one title, and the romanised one is used.',
			'Custom hit sounds on their own. Quaver always plays one of your skin with them.'
		],
		more: [
			{
				heading: 'Quaver can import .osz files. Why convert?',
				text: 'Converting gives you a .qp file and lets you change the details, swap audio or background, shift the offset, set the preview point or turn off SV before importing, for one map or a whole pack.'
			},
			{
				heading: 'What happens to hitsounds and SV?',
				text: 'Custom sounds that come with the map become keysounds in Quaver, and green lines become scroll velocity to the millisecond. Keysounds need to be on in Quaver to hear them.'
			}
		]
	},
	{
		slug: 'quaver-to-osu-mania-map-converter',
		kind: 'map',
		from: 'quaver',
		to: 'osu',
		title: 'Quaver to osu!mania map converter (.qp to .osz) | Watari',
		description:
			'Convert Quaver .qp and .qua maps (1K to 10K) into osu!mania .osz beatmaps in your browser, keeping SV, BPM, keysounds and hitsounds. Nothing uploaded.',
		intro: 'Convert Quaver .qp and .qua maps from 1K to 10K into .osz beatmaps for osu!mania.',
		kept: [
			both,
			'Every note and hold, to the millisecond.',
			'Scroll velocity, hit sounds and keysounds.'
		],
		lost: [
			'Mines, because osu!mania has none.',
			'Timing groups and scroll speed factors. The notes follow the main scroll velocity.',
			'Scroll velocity below 0.01 or above 10 is limited to that range. OD and HP, which start at 8 and which you can change.'
		],
		more: [
			{
				heading: 'How do OD, HP and audio lead-in work?',
				text: 'Quaver has no OD, HP or lead-in per map, so converted osu!mania maps start at OD 8, HP 8 and 0 ms lead-in. You can change them for the whole set or set OD and HP on each difficulty.'
			},
			{
				heading: 'Can I turn an SV map into constant speed?',
				text: 'Yes. Set Scroll to Constant speed before converting, and Watari evens out BPM changes against the main BPM so notes scroll at one speed in osu!mania.'
			}
		]
	},
	{
		slug: 'osu-mania-to-etterna-map-converter',
		kind: 'map',
		from: 'osu',
		to: 'etterna',
		title: 'osu!mania to Etterna / StepMania map converter | Watari',
		description:
			'Convert osu!mania .osz and .osu beatmaps (4K to 8K) into Etterna and StepMania .ssc simfiles in your browser, with SV and timing per difficulty.',
		intro:
			'Convert osu!mania .osz and .osu beatmaps from 4K to 8K into .ssc simfiles (.zip) for Etterna and StepMania.',
		kept: [
			'The whole set in one song folder, every difficulty with its own name.',
			'Title and artist in both scripts.',
			'Green lines, as scroll velocity (#SCROLLS). Etterna ignores it if you play with a constant speed (CMod).',
			'Difficulties with their own audio file, BPM or start.'
		],
		lost: [
			'Storyboards, videos, breaks and kiai time.',
			'Hit sounds, custom samples and keysounds.',
			'Difficulties from 1K to 3K, 9K and 10K. Etterna has no mode for them.',
			'Backgrounds and preview points that differ between difficulties. Etterna has one per song.'
		],
		more: [
			{
				heading: 'Etterna can read .osu files. Why convert?',
				text: 'It ignores the scroll velocity in them and takes the timing from the first difficulty only, so the others can be out of sync. Watari writes a StepMania .ssc simfile, in which every difficulty has its own timing.'
			},
			{
				heading: 'What happens to OD and HP?',
				text: 'Etterna judges by the settings of the player, so an easy OD 5 and a strict OD 9 are judged the same there.'
			},
			{
				heading: 'How exact are the notes?',
				text: 'osu! stores whole milliseconds, Etterna 48 rows per beat. Notes on common snaps stay within 1 ms. Others move by about half a row at most - under 4 ms at 200 BPM and 6 ms at 120 BPM.'
			}
		]
	},
	{
		slug: 'etterna-to-osu-mania-map-converter',
		kind: 'map',
		from: 'etterna',
		to: 'osu',
		title: 'Etterna / StepMania to osu!mania map converter | Watari',
		description:
			'Convert Etterna and StepMania .sm and .ssc simfiles (4K to 8K) into osu!mania .osz beatmaps in your browser, with stops, warps and SV worked out.',
		intro:
			'Convert Etterna and StepMania .sm and .ssc simfiles from 4K to 8K into .osz beatmaps for osu!mania.',
		kept: [
			both,
			'Times, to the nearest millisecond, with stops, delays and warps worked out.',
			'.sm and .ssc simfiles.'
		],
		lost: [
			'Mines, because osu!mania has none.',
			'Rolls become holds, and lifts become normal notes.',
			'Fakes, #SPEEDS and scroll velocity outside 0.01 to 10. OD and HP, which start at 8 and which you can change.'
		],
		more: [
			{
				heading: 'Does it work with StepMania 5, ITGmania and OutFox?',
				text: 'Yes. Both .sm and .ssc simfiles and zipped packs are read in your browser, with stops, delays, warps and #SCROLLS worked out into milliseconds for osu!mania.'
			},
			{
				heading: 'Can I change OD, HP, lead-in and offset?',
				text: 'Yes. OD and HP start at 8 and audio lead-in at 0 ms, and you can change them or move the offset for the whole set or each difficulty before downloading the .osz.'
			}
		]
	},
	{
		slug: 'quaver-to-etterna-map-converter',
		kind: 'map',
		from: 'quaver',
		to: 'etterna',
		title: 'Quaver to Etterna / StepMania map converter | Watari',
		description:
			'Convert Quaver .qp and .qua maps (4K to 8K) into Etterna and StepMania .ssc simfiles in your browser, keeping mines, SV and timing per difficulty.',
		intro:
			'Convert Quaver .qp and .qua maps from 4K to 8K into .ssc simfiles (.zip) for Etterna and StepMania.',
		kept: [
			'Mines. Etterna has them too, unlike osu!mania.',
			'Scroll velocity, also in maps that Quaver has normalised. It does not show with CMod.',
			'Audio, background, banner and preview point.',
			'The name, creator, BPM and audio file of each difficulty.'
		],
		lost: [
			'Timing groups. Only Quaver can scroll notes apart, so they follow the main scroll velocity.',
			'Scroll speed factors and sound effects.',
			'The sounds of notes, both hit sounds and keysounds.',
			'Maps with fewer than 4 or more than 8 keys.'
		],
		more: [
			{
				heading: 'What happens to 7K+1 maps?',
				text: 'The scratch lane becomes a normal column, the last one. The result is an 8K chart, which Etterna lists without a change of the game type.'
			},
			{
				heading: 'Do the notes stay in time?',
				text: 'Everything on a usual snap, from 1/1 to 1/16, is within 1 ms of the Quaver map. The grid of Etterna and StepMania is 48 rows per beat, so notes between the snaps go to the nearest row.'
			},
			{
				heading: 'Do I need a map for every key count?',
				text: 'No. A mapset with 4K and 7K stays one song. Etterna shows the difficulties of the game type you are in.'
			}
		]
	},
	{
		slug: 'etterna-to-quaver-map-converter',
		kind: 'map',
		from: 'etterna',
		to: 'quaver',
		title: 'Etterna / StepMania to Quaver map converter | Watari',
		description:
			'Convert Etterna and StepMania .sm and .ssc simfiles (4K to 8K) into Quaver .qp files in your browser, keeping mines, SV, stops and warps.',
		intro:
			'Convert Etterna and StepMania .sm and .ssc simfiles from 4K to 8K into .qp files for Quaver.',
		kept: [
			both,
			'Mines, and scroll velocity from #SCROLLS.',
			'Times, to the nearest millisecond, with stops, delays and warps worked out.'
		],
		lost: [
			'Rolls become holds, and lifts become normal notes.',
			'Fakes and #SPEEDS.',
			'The title in its original script, if the file has a romanised one.'
		],
		more: [
			{
				heading: 'Quaver can import .sm files. Why convert?',
				text: 'Quaver treats imported .sm files as 4K only and skips per-chart timing and #SCROLLS in .ssc files. Watari converts 4K to 8K .sm and .ssc simfiles with mines, stops, warps and SV.'
			},
			{
				heading: 'Do zipped StepMania packs work?',
				text: 'Yes. Drop a .zip pack or folder on the page and Watari converts all the charts in it into one .zip of .qp files.'
			}
		]
	},
	{
		slug: 'malody-to-osu-mania-map-converter',
		kind: 'map',
		from: 'malody',
		to: 'osu',
		title: 'Malody to osu!mania map converter (.mcz to .osz) | Watari',
		description:
			'Convert Malody .mcz and .mc Key mode charts (1K to 10K) into osu!mania .osz beatmaps in your browser, keeping SV, BPM and keysounds. Nothing uploaded.',
		intro:
			'Convert Malody .mcz and .mc Key mode charts from 1K to 10K into .osz beatmaps for osu!mania.',
		kept: [
			both,
			'Every note and hold, worked out from the beats of the chart and rounded once, to the millisecond.',
			'Scroll velocity, time signatures at BPM changes, and keysounds with their volume.'
		],
		lost: [
			'Everything but the Key mode. Step, DJ, Catch, Pad, Taiko, Ring, Slide, Live and Cube charts are left out.',
			'Effects other than scroll velocity and time signatures, and sounds that no note plays.',
			'Scroll velocity below 0.01 or above 10 is limited to that range. OD and HP, which start at 8 and which you can change.'
		],
		more: [
			{
				heading: 'What is a .mcz file?',
				text: 'The charts of a song, packed with its audio and background. If you only have the .mc files, choose them together with the audio and the background, or drop the folder they are in.'
			}
		]
	},
	{
		slug: 'malody-to-quaver-map-converter',
		kind: 'map',
		from: 'malody',
		to: 'quaver',
		title: 'Malody to Quaver map converter (.mcz to .qp) | Watari',
		description:
			'Convert Malody .mcz and .mc Key mode charts (1K to 10K) into Quaver .qp files in your browser, keeping SV, BPM and keysounds without drift.',
		intro: 'Convert Malody .mcz and .mc Key mode charts from 1K to 10K into .qp files for Quaver.',
		kept: [
			both,
			'Notes, holds and BPM changes from 1K to 10K.',
			'Scroll velocity, and keysounds with their volume.'
		],
		lost: [
			'Charts of the other modes, such as Catch, Pad, Ring and Slide. Quaver only has keys.',
			'The title in its original script, if the chart has a romanised one. Quaver has one title.',
			'Sounds that no note plays, and effects other than scroll velocity and time signatures.'
		],
		more: [
			{
				heading: 'Quaver can import .mcz files. Why convert?',
				text: 'Its importer cuts the time of every BPM change to a whole millisecond, and the next one counts from there. In a chart with seven of them, notes were up to 3 ms off. Watari rounds each note once.'
			}
		]
	},
	{
		slug: 'malody-to-etterna-map-converter',
		kind: 'map',
		from: 'malody',
		to: 'etterna',
		title: 'Malody to Etterna / StepMania map converter | Watari',
		description:
			'Convert Malody .mcz and .mc Key mode charts (4K to 8K) into Etterna and StepMania .ssc simfiles in your browser, keeping beat snaps and SV.',
		intro:
			'Convert Malody .mcz and .mc Key mode charts from 4K to 8K into .ssc simfiles (.zip) for Etterna and StepMania.',
		kept: [
			'Charts with 4 to 8 keys, all in one song folder and each with its own name.',
			'The snap of the notes. Malody and Etterna both count in beats, so usual snaps stay exactly on the grid.',
			'Scroll velocity (#SCROLLS), which does not show with CMod.',
			'Audio, background, preview point, and title and artist in both scripts.'
		],
		lost: [
			'Keysounds, and all other sounds but the song.',
			'Charts with fewer than 4 or more than 8 keys, and all modes but Key.',
			'Notes on snaps that 48 rows per beat have no place for, such as 1/5 and 1/7. They go to the nearest row.'
		],
		more: [
			{
				heading: 'Why does a chart not show up?',
				text: 'Etterna lists 5K, 6K and 7K charts only under their own game type. Choose pump, solo or kb7 in the options, under Select Game. The .ssc simfile also works in StepMania 5.'
			}
		]
	},
	{
		slug: 'osu-mania-to-malody-map-converter',
		kind: 'map',
		from: 'osu',
		to: 'malody',
		title: 'osu!mania to Malody map converter (.osz to .mcz) | Watari',
		description:
			'Convert osu!mania .osz and .osu beatmaps (1K to 10K) into Malody .mcz Key mode charts in your browser, keeping SV, BPM and keysounds. Nothing uploaded.',
		intro:
			'Convert osu!mania .osz and .osu beatmaps from 1K to 10K into .mcz Key mode charts for Malody.',
		kept: [
			'The whole set in one .mcz file, with audio, background, preview point and both titles.',
			'Every note and hold, placed on the beats that Malody counts in.',
			'BPM changes, green lines as scroll effects, time signatures, keysounds and hit sounds that the map brings along as files.'
		],
		lost: [
			'The exact millisecond. Notes next to a common snap go onto it, which moves them by about 1 ms, and by 2.5 ms at most.',
			'Hit sounds from the skin, since Malody only plays sounds from files. A note has one sound, so a clap, finish or whistle goes before the normal one.',
			'Storyboards, videos, breaks, kiai time, OD and HP.'
		],
		more: [
			{
				heading: 'Malody can read .osu files. Why convert?',
				text: 'A .mcz file holds a chart in the format of Malody itself, with real beats and snaps, so it can be edited there. To only play a map, the .osu file may be enough.'
			}
		]
	},
	{
		slug: 'quaver-to-malody-map-converter',
		kind: 'map',
		from: 'quaver',
		to: 'malody',
		title: 'Quaver to Malody map converter (.qp to .mcz) | Watari',
		description:
			'Convert Quaver .qp and .qua maps (1K to 10K) into Malody .mcz Key mode charts in your browser, keeping SV, BPM and keysounds. Nothing is uploaded.',
		intro: 'Convert Quaver .qp and .qua maps from 1K to 10K into .mcz Key mode charts for Malody.',
		kept: [
			'All difficulties from 1K to 10K, with audio, background and preview point.',
			'Scroll velocity, also in maps that Quaver has normalised.',
			'Keysounds, with their volume.'
		],
		lost: [
			'Mines, because the Key mode has none, and the banner.',
			'Timing groups and scroll speed factors. The notes follow the main scroll velocity.',
			'Hit sounds, and sound effects that belong to no note.'
		],
		more: [
			{
				heading: 'Do the notes stay in time?',
				text: 'Quaver stores milliseconds and Malody beats. Notes within 1 ms of a snap from 1/1 to 1/48 are put onto it, and others go to a finer grid. In all, a note moves by 2.5 ms at most.'
			}
		]
	},
	{
		slug: 'etterna-to-malody-map-converter',
		kind: 'map',
		from: 'etterna',
		to: 'malody',
		title: 'Etterna / StepMania to Malody map converter | Watari',
		description:
			'Convert Etterna and StepMania .sm and .ssc simfiles (4K to 8K) into Malody .mcz Key mode charts in your browser, keeping beat snaps and SV.',
		intro:
			'Convert Etterna and StepMania .sm and .ssc simfiles from 4K to 8K into .mcz Key mode charts for Malody.',
		kept: [
			'Snaps. Both games count in beats, so 4ths to 192nds stay what they are.',
			'Scroll velocity from #SCROLLS, and stops, delays and warps worked out into times.',
			'Title and artist in both scripts, audio, background and preview point.'
		],
		lost: [
			'Mines. Rolls become holds, and lifts become normal notes.',
			'Fakes, #SPEEDS and the banner.'
		],
		more: [
			{
				heading: 'Do StepMania .sm and .ssc files work?',
				text: 'Yes. Both .sm and .ssc files and zipped packs are read in your browser. Beat snaps stay as they are, and stops, delays and warps are worked out into the song time.'
			},
			{
				heading: 'Which key counts are converted?',
				text: 'Charts from 4K to 8K - dance-single (4K), pump-single (5K), dance-solo (6K), kb7-single (7K) and dance-double (8K). Every difficulty that fits stays in one .mcz file.'
			}
		]
	},
	{
		slug: 'osu-mania-to-quaver-skin-converter',
		kind: 'skin',
		from: 'osu',
		to: 'quaver',
		title: 'osu!mania to Quaver skin converter (.osk to .qs) | Watari',
		description:
			'Convert osu!mania .osk skins (1K to 10K) into Quaver .qs skins in your browser, with a preview to adjust hit position, column width and hitsounds.',
		intro: 'Convert osu!mania .osk skins from 1K to 10K into .qs skin files for Quaver.',
		kept: [
			'Notes, holds, receptors, column lights, hit lighting, judgements and digits for 1K to 10K.',
			'Hit position, column width, judgement and combo position, worked out from what osu! shows.',
			'Animated lighting, judgements and hold bodies, @2x images and most of the pause screen.',
			'Hit sounds and the miss sound. If the skin has several sets, you choose one.'
		],
		lost: [
			'Different widths or spacing within one stage. Quaver has one value for all columns, so they get the mean.',
			'Animated notes stand still. Hold bodies are stretched instead of repeated.',
			'Pictures the skin does not have. osu! fills them in with its own, which may not be copied.',
			'Upscroll, which is a setting of the player in Quaver. The judgements and the combo are placed for it if the skin has it.',
			'Menus, results, combo bursts and the other osu! modes.'
		],
		more: [
			{
				heading: 'How are @2x images and hit positions placed?',
				text: 'Watari scales @2x pictures and works out hit position, column width, combo and judgement positions from what osu! draws on a 768-high screen, upscroll included. You can move them in the preview before converting.'
			},
			{
				heading: 'Can I change the hitsounds?',
				text: 'Yes. Pick one of the sets in the skin (normal, soft or drum), turn them off, or drop your own Normal, Whistle, Finish and Clap files.'
			}
		]
	},
	{
		slug: 'quaver-to-osu-mania-skin-converter',
		kind: 'skin',
		from: 'quaver',
		to: 'osu',
		title: 'Quaver to osu!mania skin converter (.qs to .osk) | Watari',
		description:
			'Convert Quaver .qs skins (1K to 10K) into osu!mania .osk skins in your browser, with a preview to choose note colour, scroll direction and layout.',
		intro: 'Convert Quaver .qs skins from 1K to 10K into .osk skin files for osu!mania.',
		kept: [
			'Notes, holds, receptors, column lights, hit lighting, judgements and digits for 1K to 10K.',
			'Arrows turned by column, note sheets and images shared between key counts.',
			'Hit position, column width, judgement and combo position, worked out from what Quaver shows.',
			'Hit sounds and the miss sound, in all three sets of osu!. You choose the scroll direction, which a Quaver skin does not have.'
		],
		lost: [
			'Colours by rhythm. osu!mania colours notes by column, so you choose one of the colours.',
			'The picture behind the stage. osu! takes a colour there, so it gets the mean colour.',
			'Mines, lane covers, hit bubbles and the scoreboard.',
			'Pictures the skin does not have. Quaver fills them in with its own, which may not be copied.'
		],
		more: [
			{
				heading: 'Why do I pick one note colour?',
				text: 'Quaver can colour notes by snap rhythm, while osu!mania colours them by column. Choose which rhythm colour, from 4th to 192nd notes, goes into the skin.'
			},
			{
				heading: 'Does scroll direction work in osu!lazer?',
				text: 'osu!stable uses UpsideDown and stage position from skin.ini. osu!lazer ignores both, so set the scroll direction in the osu!mania settings there.'
			}
		]
	},
	{
		slug: 'osu-mania-to-etterna-skin-converter',
		kind: 'skin',
		from: 'osu',
		to: 'etterna',
		title: 'osu!mania to Etterna noteskin converter (.osk) | Watari',
		description:
			'Convert osu!mania .osk skins (4K and 7K) into Etterna and StepMania noteskins in your browser, keeping notes, holds, receptors and hit lighting.',
		intro:
			'Convert osu!mania .osk skins in 4K and 7K into noteskins (.zip) for Etterna and StepMania.',
		kept: [
			'Notes, holds and keys, which Etterna calls receptors, for 4K and 7K.',
			'The light of the stage, hit lighting and hold lighting.',
			'A picture of its own for every column, as the skin.ini names them.',
			'Downscroll and upscroll. One noteskin does both.'
		],
		lost: [
			'Animated notes and holds stand still.',
			'Columns of different widths. Etterna has one width, so the pictures keep theirs inside of it.',
			'Keys drawn over the notes. Etterna always has the notes on top.',
			'Judgements, combo, stage, cursor, pause screen and sounds. In Etterna they belong to the theme.'
		],
		more: [
			{
				heading: 'Why are some notes plain?',
				text: 'If a skin has no picture for a note, osu! shows its own. That one may not be copied, so Watari draws a plain note.'
			},
			{
				heading: 'Can the notes change colour by rhythm?',
				text: 'No. An osu!mania skin colours notes by column, so the noteskin does too. A skin made for Quaver can have a colour for each rhythm.'
			}
		]
	},
	{
		slug: 'quaver-to-etterna-skin-converter',
		kind: 'skin',
		from: 'quaver',
		to: 'etterna',
		title: 'Quaver to Etterna noteskin converter (.qs) | Watari',
		description:
			'Convert Quaver .qs skins (4K and 7K) into Etterna and StepMania noteskins in your browser, keeping rhythm colours, holds, receptors and lighting.',
		intro: 'Convert Quaver .qs skins in 4K and 7K into noteskins (.zip) for Etterna and StepMania.',
		kept: [
			'A colour for each rhythm, from 4th to 64th notes.',
			'Arrows that Quaver turns by column, and pictures shared between key counts.',
			'Holds, receptors, column lights and hit lighting in 4K and 7K.',
			'The scroll direction is up to you - the noteskin works both ways.'
		],
		lost: [
			'The colour for 192nd notes. Etterna gets eight colours, so these look like 64ths.',
			'Mines, lane covers, hit bubbles and the scoreboard.',
			'The scratch lane of 7K+1, and every key count but 4K and 7K.',
			'Receptors with a hit position of their own. All columns use that of the first.',
			'Judgements, numbers and the health bar, which a noteskin cannot have.'
		],
		more: [
			{
				heading: 'Why are the columns wider or narrower?',
				text: 'Quaver takes the size of the columns from the skin, Etterna and StepMania from the player. Set the receptor size in the player options, for 4K and 7K each.'
			},
			{
				heading: 'Does it colour notes like in Quaver?',
				text: 'Yes, if the skin has ColorObjectsBySnapDistance turned on. If not, every column has one colour, as in Quaver.'
			}
		]
	},
	{
		slug: 'etterna-to-quaver-skin-converter',
		kind: 'skin',
		from: 'etterna',
		to: 'quaver',
		title: 'Etterna noteskin to Quaver skin converter | Watari',
		description:
			'Convert Etterna and StepMania noteskins (4K and 7K) into Quaver .qs skins in your browser, keeping rhythm colours with a preview. Scripts never run.',
		intro:
			'Convert Etterna and StepMania noteskins (.zip) in 4K and 7K into .qs skin files for Quaver.',
		kept: [
			'Notes, holds and receptors of noteskins for 4K (dance) and 7K (kb7).',
			'Colours by rhythm.',
			'Hit lighting, and hold lighting if all columns share one picture.',
			'Pictures of the noteskins it is based on, if their folders are in the same .zip.'
		],
		lost: [
			'Movement and glow. A noteskin is partly a program, which Watari reads as text and never runs, so unusual ones may come out incomplete.',
			'Mines and rolls. Noteskins made of 3D models are not supported.',
			'Hold bodies are stretched instead of repeated.',
			'Judgements, combo and the size of the columns. A noteskin has none, so you set the sizes yourself and Quaver shows its own judgements.'
		],
		more: [
			{
				heading: 'Parts of my noteskin are missing',
				text: 'Many noteskins build on a folder like DivideByZero that comes with Etterna or StepMania. Put both folders into the same .zip so Watari can find the pictures.'
			},
			{
				heading: 'Are rhythm colours kept in Quaver?',
				text: 'Yes. Colours from 4th to 64th notes are kept, and you can move the hit position, column width and spacing in the preview.'
			}
		]
	},
	{
		slug: 'etterna-to-osu-mania-skin-converter',
		kind: 'skin',
		from: 'etterna',
		to: 'osu',
		title: 'Etterna noteskin to osu!mania skin converter | Watari',
		description:
			'Convert Etterna and StepMania noteskins (4K and 7K) into osu!mania .osk skins in your browser, picking note colour and layout. Scripts never run.',
		intro:
			'Convert Etterna and StepMania noteskins (.zip) in 4K and 7K into .osk skin files for osu!mania.',
		kept: [
			'Notes, holds and receptors of noteskins for 4K (dance) and 7K (kb7).',
			'Hit lighting, and hold lighting if all columns share one picture.',
			'Pictures of the noteskins it is based on, if their folders are in the same .zip.'
		],
		lost: [
			'Colours by rhythm. osu!mania colours notes by column, so you choose one of the colours.',
			'Movement and glow. A noteskin is partly a program, which Watari reads as text and never runs, so unusual ones may come out incomplete.',
			'Mines and rolls. Noteskins made of 3D models are not supported.',
			'Judgements, combo and the size of the columns. A noteskin has none, so you set the sizes yourself and osu! shows its own judgements.'
		],
		more: [
			{
				heading: 'Which colour do the notes get in osu!mania?',
				text: 'osu!mania colours notes by column instead of rhythm, so pick one note value, like 4th or 8th notes, from the noteskin before you convert.'
			},
			{
				heading: 'Why are some notes plain?',
				text: 'If the noteskin builds on DivideByZero or another folder that comes with Etterna or StepMania, its pictures are missing from the archive. Zip both folders together and try again.'
			}
		]
	},
	{
		slug: 'malody-to-osu-mania-skin-converter',
		kind: 'skin',
		from: 'malody',
		to: 'osu',
		title: 'Malody to osu!mania skin converter (.msz/.msp) | Watari',
		description:
			'Convert Malody .msz and .msp skins (1K to 10K) into osu!mania .osk skins in your browser, with a preview to adjust layout, judgements and hitsounds.',
		intro: 'Convert Malody .msz and .msp skins from 1K to 10K into .osk skin files for osu!mania.',
		kept: [
			'Notes, holds, keys, column lights, hit lighting, judgements and digits of the Key mode, 1K to 10K.',
			'Hit position, column widths and spacing, judgement and combo position, worked out from the layout.',
			'From .msz files also upscroll, and pictures packed into an atlas (.plist).'
		],
		lost: [
			'Tilted and fanned stages. They stand straight, as wide as they are at the hit line. Pictures behind a tilted stage of a .msp file are left out.',
			'Moving pictures of the stage, videos, texts and the health bar.',
			'The picture behind the notes. osu! takes a colour there, so it gets the mean colour.',
			'Two of six judgements. Malody has four, so Best and Good are each used twice.',
			'What the script of a skin for Malody V does during play, such as moving or fading parts. Watari never runs it.'
		],
		more: [
			{
				heading: 'Which skins of Malody can be converted?',
				text: 'Those for the Key mode, both .msz (4.3.7) and .msp (V). Some skins for V leave their notes to a script. Watari never runs it, so those cannot be converted.'
			}
		]
	},
	{
		slug: 'malody-to-quaver-skin-converter',
		kind: 'skin',
		from: 'malody',
		to: 'quaver',
		title: 'Malody to Quaver skin converter (.msz/.msp) | Watari',
		description:
			'Convert Malody .msz and .msp skins (1K to 10K) into Quaver .qs skins in your browser, with a preview for the stage, hit lighting and hitsounds.',
		intro: 'Convert Malody .msz and .msp skins from 1K to 10K into .qs skin files for Quaver.',
		kept: [
			'Notes, holds, keys, column lights, hit lighting, judgements and digits, 1K to 10K.',
			'The pictures behind and beside the notes, joined into the stage of Quaver.',
			'Animated lighting and judgements, and the hit and miss sounds of .msz files.'
		],
		lost: [
			'Columns of different widths. Quaver has one width for all, so they get the mean.',
			'Tilted and fanned stages. They stand straight, as wide as they are at the hit line. Pictures behind a tilted stage of a .msp file are left out.',
			'Upscroll, which is a setting of the player in Quaver.',
			'Motion, videos, texts and the health bar. Pictures in front of the notes go behind them.',
			'What a skin for Malody V does by a script. Only sizes and places that it sets at the start are read from its text, if they can be worked out.'
		],
		more: [
			{
				heading: 'Why does a key count say that it is left out?',
				text: 'A skin for Malody 4.3.7 can send notes from any side of the screen. Quaver has straight columns only, so layouts with notes from several directions are not converted. The other key counts of the skin still are.'
			}
		]
	},
	{
		slug: 'malody-to-etterna-skin-converter',
		kind: 'skin',
		from: 'malody',
		to: 'etterna',
		title: 'Malody to Etterna noteskin converter (.msz/.msp) | Watari',
		description:
			'Convert Malody .msz and .msp skins (4K and 7K) into Etterna and StepMania noteskins in your browser, keeping notes, holds, receptors and lighting.',
		intro:
			'Convert Malody .msz and .msp skins in 4K and 7K into noteskins (.zip) for Etterna and StepMania.',
		kept: [
			'Notes, holds and keys, which Etterna calls receptors, for 4K and 7K.',
			'Column lights, and the lighting of hits and holds.',
			'A picture of its own for every column.'
		],
		lost: [
			'Every key count but 4K and 7K.',
			'Judgements, combo, score, stage and sounds. In Etterna they belong to the theme.',
			'The size of the columns, which is up to the player. Set the receptor size in the player options.',
			'Tilted and fanned stages, and all motion, also that from the script of a skin for Malody V.'
		],
		more: [
			{
				heading: 'Does the noteskin work in StepMania 5?',
				text: 'Yes. Watari writes NoteSkins/dance for 4K and NoteSkins/kb7 for 7K, which both Etterna and StepMania 5 read. Set the receptor size in the player options.'
			},
			{
				heading: 'Do both .msz and .msp skins work?',
				text: 'Yes. Layouts from Malody 4.3.7 (.msz) and Malody V (.msp) are read as text and never run, with tilted stages made straight.'
			}
		]
	},
	{
		slug: 'osu-mania-to-malody-skin-converter',
		kind: 'skin',
		from: 'osu',
		to: 'malody',
		title: 'osu!mania to Malody skin converter (.osk) | Watari',
		description:
			'Convert osu!mania .osk skins into Malody 4.3.7 (.msz, 1K to 10K) or Malody V (.msp, 4K to 10K) in your browser, with a preview to adjust layout.',
		intro:
			'Convert osu!mania .osk skins into .msz (4.3.7, 1K to 10K) or .msp (V, 4K to 10K) files for Malody.',
		kept: [
			'Notes, holds, keys, stage, column lights, hit lighting and digits for 1K to 10K, in Malody V from 4K.',
			'Hit position, column width, judgement and combo position, worked out from what osu! shows.',
			'Animated judgements and lighting. For 4.3.7 also upscroll, the spacing of columns, and the hit and miss sounds.'
		],
		lost: [
			'The judgements 300 and 50. Malody has four, which get the pictures of 300g, 200, 100 and miss.',
			'Animated notes and holds stand still.',
			'Cursor, pause screen, health bar, grades, menus and the other osu! modes.',
			'Pictures the skin does not have. osu! fills them in with its own, which may not be copied.',
			'For Malody V also 1K to 3K, the sounds, the space between columns, and different widths of columns, which all get the average. A stage at the side moves to the middle, and notes always fall down.'
		],
		more: [
			{
				heading: 'Malody 4.3.7 (.msz) or Malody V (.msp)?',
				text: '4.3.7 (.msz) is the default, with 1K to 10K, column spacing, upscroll and hitsounds. Malody V (.msp) makes one file per key count from 4K to 10K, packed into a .zip when you pick more than one.'
			},
			{
				heading: 'Can I change the layout first?',
				text: 'Yes. The preview shows the stage to scale with falling notes, so you can move the hit position, column width, judgements and combo before you convert.'
			}
		]
	},
	{
		slug: 'quaver-to-malody-skin-converter',
		kind: 'skin',
		from: 'quaver',
		to: 'malody',
		title: 'Quaver to Malody skin converter (.qs) | Watari',
		description:
			'Convert Quaver .qs skins into Malody 4.3.7 (.msz, 1K to 10K) or Malody V (.msp, 4K to 10K) in your browser, picking note colour and layout.',
		intro:
			'Convert Quaver .qs skins into .msz (4.3.7, 1K to 10K) or .msp (V, 4K to 10K) files for Malody.',
		kept: [
			'Notes, holds, receptors, stage, hit lighting, judgements and digits for 1K to 10K, in Malody V from 4K.',
			'The colours of the column lights, painted into their pictures.',
			'Arrows turned by column, note sheets and images shared between key counts.'
		],
		lost: [
			'Colours by rhythm. Malody colours notes by column, so you choose one of the colours.',
			'The judgements Perfect and Okay. Malody has four instead of six.',
			'Mines, lane covers, hit bubbles, the health bar and the scoreboard.',
			'Cursor, pause screen and grades. They are not part of a skin for the Key mode.',
			'For Malody V also 1K to 3K, the sounds, and the space between columns. A stage at the side moves to the middle.'
		],
		more: [
			{
				heading: 'Malody 4.3.7 (.msz) or Malody V (.msp)?',
				text: '4.3.7 (.msz) is for 1K to 10K with column spacing and hitsounds. Malody V (.msp) is for 4K to 10K, with one .msp file for each key count.'
			},
			{
				heading: 'What happens to rhythm-coloured notes?',
				text: 'Malody colours notes by column instead of rhythm, so you pick one colour from the Quaver skin before you convert.'
			}
		]
	},
	{
		slug: 'etterna-to-malody-skin-converter',
		kind: 'skin',
		from: 'etterna',
		to: 'malody',
		title: 'Etterna noteskin to Malody skin converter | Watari',
		description:
			'Convert Etterna and StepMania noteskins (4K and 7K) into Malody .msz or .msp skins in your browser, keeping notes, holds, receptors and lighting.',
		intro:
			'Convert Etterna and StepMania noteskins (.zip) in 4K and 7K into .msz (4.3.7) or .msp (V) skins for Malody.',
		kept: [
			'Notes, holds and receptors of noteskins for 4K (dance) and 7K (kb7).',
			'Hit lighting, and hold lighting if all columns share one picture.',
			'Pictures of the noteskins it is based on, if their folders are in the same .zip.'
		],
		lost: [
			'Judgements, combo and score. A noteskin has none. Malody V shows its own, but Malody 4.3.7 shows only what is in a skin, so they are missing there.',
			'Colours by rhythm. Malody colours notes by column, so you choose one of the colours.',
			'Movement and glow. A noteskin is partly a program, which Watari reads as text and never runs, so unusual ones may come out incomplete.',
			'Mines and rolls. Noteskins made of 3D models are not supported.'
		],
		more: [
			{
				heading: 'Why are judgements and combo missing in Malody 4.3.7?',
				text: 'Noteskins have no judgements or digits because the theme draws them. Malody V falls back to its own, while 4.3.7 only shows what is inside the skin.'
			},
			{
				heading: 'A noteskin builds on DivideByZero',
				text: 'Put both the noteskin folder and its base folder, like DivideByZero, into one .zip before opening it.'
			}
		]
	}
];
