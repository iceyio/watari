//! All six directions in every key count, read back and compared note by note.
mod common;

use common::*;
use watari_maps::{Game, Map, SoundMode, SvMode, read, write};

#[test]
fn six_directions_in_every_key_count() {
    for keys in 1..=10 {
        for source in [Game::Osu, Game::Quaver, Game::Etterna] {
            if source == Game::Etterna && !ETTERNA_KEYS.contains(&keys) {
                continue;
            }
            let song = song(keys, source == Game::Etterna);
            let text = match source {
                Game::Osu => osu(keys, &song),
                Game::Quaver => qua(keys, &song),
                Game::Etterna => ssc(keys, &song),
                Game::Malody => unreachable!("has tests of its own"),
            };
            let map = one(extension(source), &text);
            assert_same(&notes(&map), &expected(&song, source), 0.51);
            for target in [Game::Osu, Game::Quaver, Game::Etterna] {
                if source == target || (target == Game::Etterna && !ETTERNA_KEYS.contains(&keys)) {
                    continue;
                }
                let (out, _) = convert(&map, target);
                // Whole milliseconds everywhere but in Etterna, whose grid holds this song. Times
                // of osu! and Quaver sources are rounded already, so 1 ms from the ideal at most.
                let limit = if source == Game::Etterna { 0.51 } else { 1.01 };
                assert_same(&notes(&out), &expected(&song, target), limit);
                if target != Game::Etterna && source != Game::Etterna {
                    assert_eq!(
                        notes(&out),
                        notes(&map),
                        "{source:?} to {target:?} is exact"
                    );
                }
                assert_eq!(out.chart.key_count, keys);
                // Between the changes: both games agree on what is seen.
                for ms in [2000.0, 8000.0, 9500.0, 13000.0] {
                    let (a, b) = (speed(&map, ms), speed(&out, ms));
                    assert!(
                        (a - b).abs() < 0.01 * a,
                        "{source:?} to {target:?} at {ms}: {a} {b}"
                    );
                }
                let summary = out.summary();
                assert_eq!(summary.name, format!("{keys}K Hard"));
                assert_eq!(summary.creator, "Mapper");
                assert_eq!(summary.audio, "song.mp3");
                assert_eq!(summary.background.as_deref(), Some("bg.jpg"));
                assert_eq!(out.preview_us, Some(4_321_000));
                if source != Game::Quaver && target != Game::Quaver {
                    assert_eq!(
                        [
                            &*summary.title,
                            &*summary.title_original,
                            &*summary.artist,
                            &*summary.artist_original
                        ],
                        ["Watari", "渡り", "Someone", "誰か"]
                    );
                }
            }
        }
    }
}

#[test]
fn hit_sounds_cross_between_osu_and_quaver() {
    let map = one("x.osu", &osu(4, &song(4, false)));
    let (quaver, _) = convert(&map, Game::Quaver);
    assert_eq!(quaver.hit_sounds.len(), 18);
    let (osu, _) = convert(&quaver, Game::Osu);
    assert_eq!(osu.hit_sounds, map.hit_sounds);
    // Native osu!mania does not layer the normal hit sound under a whistle.
    assert!(quaver.hit_sounds.values().all(|flags| *flags == 0b0010));
}

/// Two notes with a clap and one with a finish. Volumes and sets are those of the green line after 1 s.
const SAMPLES: &str = "osu file format v14\n\n[General]\nMode: 3\nSampleSet: Drum\n\n[Metadata]\nTitle:a\nVersion:b\n\n[Difficulty]\nCircleSize:4\n\n[TimingPoints]\n0,500,4,0,1,40,1,0\n1005,-100,4,2,2,70,0,0\n\n[HitObjects]\n64,192,500,1,8,0:0:0:0:\n64,192,1000,1,8,0:3:0:0:\n64,192,1500,128,4,2000:1:0:3:55:own.ogg\n64,192,2500,1,0,0:0:0:0:\n";

fn sampled(target: Game, files: &[&str]) -> String {
    let maps = [one("x.osu", SAMPLES)];
    let mut request = request(target, &maps);
    request.charts[0].sounds = files
        .iter()
        .map(|file| ((*file).to_string(), format!("new-{file}")))
        .collect();
    write(&maps, &request).unwrap().files[0].text.clone()
}

#[test]
fn a_summary_counts_holds_with_rolls_and_mines() {
    let notes = song(4, true);
    let summary = one("x.ssc", &ssc(4, &notes)).summary();
    assert_eq!(summary.notes, notes.len());
    assert_eq!((summary.holds, summary.mines), (36, 18));
}

#[test]
fn an_osu_map_names_the_files_of_its_hit_sounds() {
    assert_eq!(
        one("x.osu", SAMPLES).summary().sounds,
        [
            "drum-hitclap.wav",
            "drum-hitclap2.wav",
            "normal-hitfinish3.wav",
            "own.ogg",
            "soft-hitnormal2.wav",
        ]
    );
}

#[test]
fn custom_hit_sounds_become_keysounds_in_quaver() {
    let text = sampled(
        Game::Quaver,
        &["drum-hitclap2.wav", "soft-hitnormal2.wav", "own.ogg"],
    );
    let map = rox::formats::qua::parser::parse(text.as_bytes()).unwrap();
    let files: Vec<_> = map.custom_audio_samples.iter().map(|s| &*s.path).collect();
    assert_eq!(
        files,
        [
            "new-drum-hitclap2.wav",
            "new-own.ogg",
            "new-soft-hitnormal2.wav"
        ]
    );
    let notes: Vec<_> = map
        .hit_objects
        .iter()
        .map(|note| {
            let sounds: Vec<_> = note
                .key_sounds
                .iter()
                .map(|s| (s.sample, s.volume))
                .collect();
            (note.hit_sound.0, sounds)
        })
        .collect();
    assert_eq!(
        notes,
        [
            // The files are missing, so the skin plays the clap without a layered normal.
            (0b1000, vec![]),
            (0, vec![(1, 70)]),
            // Its file stands for the normal one, and the finish is the skin's.
            (0b0100, vec![(2, 55)]),
            (0, vec![(3, 70)]),
        ]
    );
}

#[test]
fn malody_gets_one_custom_hit_sound_per_note() {
    let text = sampled(
        Game::Malody,
        &["drum-hitclap2.wav", "soft-hitnormal2.wav", "own.ogg"],
    );
    let file: serde_json::Value = serde_json::from_str(&text).unwrap();
    let sounds: Vec<_> = (0..4)
        .map(|i| {
            (
                file["note"][i]["sound"].as_str(),
                file["note"][i]["vol"].as_u64(),
            )
        })
        .collect();
    assert_eq!(
        sounds,
        [
            (None, None),
            (Some("new-drum-hitclap2.wav"), Some(70)),
            (Some("new-own.ogg"), Some(55)),
            (Some("new-soft-hitnormal2.wav"), Some(70)),
        ]
    );
}

#[test]
fn a_note_before_the_first_bpm_point_keeps_the_beat_grid() {
    let mut notes = song(4, false);
    notes.push((200.0, 0.0, 3, 'n'));
    notes.sort_by(|a, b| a.0.total_cmp(&b.0));
    let map = one("x.osu", &osu(4, &notes));
    let (out, result) = convert(&map, Game::Etterna);
    assert_same(&self::notes(&out), &expected(&notes, Game::Etterna), 1.01);
    // 150 BPM: a measure is 1.6 s, from 1 s back to -0.6 s.
    assert!(
        result.files[0].text.contains("#OFFSET:0.600000;"),
        "{}",
        result.files[0].text
    );
}

#[test]
fn other_modes_and_key_counts_are_refused_with_a_reason() {
    let text = osu(4, &song(4, false));
    for (mode, word) in [(0, "standard"), (1, "taiko"), (2, "catch")] {
        let result = read(
            "a.osu",
            text.replace("Mode: 3", &format!("Mode: {mode}")).as_bytes(),
        );
        assert!(result.maps.is_empty());
        assert!(
            result.skipped[0].reason.contains(word),
            "{:?}",
            result.skipped
        );
    }
    let result = read(
        "a.osu",
        text.replace("CircleSize:4", "CircleSize:12").as_bytes(),
    );
    assert!(
        result.skipped[0]
            .reason
            .starts_with("12K charts are not supported")
    );
}

#[test]
fn edits_and_offset_are_applied() {
    let maps = [one("x.osu", &osu(4, &song(4, false)))];
    let mut request = request(Game::Quaver, &maps);
    request.title = "New: \"title\" # 'x'".into();
    request.offset_ms = -300;
    request.charts[0].name = "Other".into();
    let out = one("x.qua", &write(&maps, &request).unwrap().files[0].text);
    assert_eq!(out.summary().title, "New: \"title\" # 'x'");
    assert_eq!(out.summary().name, "Other");
    assert_eq!(out.preview_us, Some(4_321_000));
    assert_eq!(out.hit_sounds.len(), 18);
    for (moved, original) in notes(&out).iter().zip(notes(&maps[0])) {
        assert!((moved.0 + 300.0 - original.0).abs() < 1e-6);
    }
}

#[test]
fn osu_gets_the_chosen_judgement_settings() {
    let maps = [one("x.qua", &qua(4, &song(4, false)))];
    let mut request = request(Game::Osu, &maps);
    for (od, hp, written) in [(8.0, 8.0, ["8", "8"]), (7.3, 11.0, ["7.3", "10"])] {
        (request.od, request.hp) = (od, hp);
        let result = write(&maps, &request).unwrap();
        let [od, hp] = written;
        assert!(
            result.files[0]
                .text
                .contains(&format!("OverallDifficulty:{od}\n"))
        );
        assert!(
            result.files[0]
                .text
                .contains(&format!("HPDrainRate:{hp}\n"))
        );
    }
}

#[test]
fn an_etterna_song_holds_every_difficulty_with_its_own_audio() {
    let maps = [
        one("a.osu", &osu(4, &song(4, false))),
        one(
            "b.osu",
            &osu(4, &song(4, false))
                .replace("song.mp3", "slow.mp3")
                .replace("1000,400", "1010,400"),
        ),
        one("c.osu", &osu(7, &song(7, false))),
    ];
    let result = write(&maps, &request(Game::Etterna, &maps)).unwrap();
    assert_eq!(result.files.len(), 1);
    let read = read("x.ssc", result.files[0].text.as_bytes());
    let seen: Vec<_> = read
        .maps
        .iter()
        .map(Map::summary)
        .map(|s| (s.name, s.keys, s.audio))
        .collect();
    assert_eq!(
        seen,
        [
            ("4K Hard".to_string(), 4, "song.mp3".to_string()),
            ("4K Hard (2)".to_string(), 4, "slow.mp3".to_string()),
            ("7K Hard".to_string(), 7, "song.mp3".to_string()),
        ]
    );
    assert_eq!(
        result.files[0]
            .text
            .matches("#DIFFICULTY:Challenge;")
            .count(),
        2
    );
}

#[test]
fn unsnapped_charts_stay_within_the_limit() {
    let mut worst = 0.0_f64;
    for seed in 1..=300 {
        let (text, slowest) = random_osu(seed);
        let map = one("x.osu", &text);
        let (out, _) = convert(&map, Game::Etterna);
        let limit = 1.05 * 625.0 / slowest + 0.5 + 0.01;
        assert_same(&notes(&out), &notes(&map), limit);
        for (a, b) in notes(&out).iter().zip(notes(&map)) {
            worst = worst.max((a.0 - b.0).abs());
        }
        let (quaver, _) = convert(&map, Game::Quaver);
        assert_eq!(notes(&quaver), notes(&map));
        assert_eq!(notes(&convert(&quaver, Game::Osu).0), notes(&map));
    }
    println!("worst error on unsnapped notes: {worst:.3} ms");
}

#[test]
fn notes_that_fall_onto_each_other_are_merged() {
    // Rows of a BPM so high that they all get the same millisecond. The mine is no such note.
    let text = "#TITLE:a;#BPMS:0=150,4=9999999,6=150;#NOTES:dance-single:::1::\n1000\n0100\n0010\n0001\n,\n1000\n1000\n0100\n0M00\n0001\n0001\n1000\n0100;";
    let map = one("x.sm", text);
    for (target, left) in [(Game::Osu, 10), (Game::Quaver, 11), (Game::Malody, 10)] {
        let maps = [map.clone()];
        let result = write(&maps, &request(target, &maps)).unwrap();
        let text = &result.files[0].text;
        let written = match target {
            Game::Osu => text
                .split("[HitObjects]")
                .nth(1)
                .unwrap()
                .trim()
                .lines()
                .count(),
            Game::Quaver => text.matches("Lane:").count(),
            _ => text.matches("\"column\"").count() - 1,
        };
        assert_eq!(written, left, "{text}");
    }
}

#[test]
fn broken_input_never_panics() {
    let osu_map = osu(7, &song(7, false));
    let malody = convert(&one("x.osu", &osu_map), Game::Malody).1;
    let sources = [
        ("x.mc", malody.files[0].text.clone()),
        ("x.osu", osu_map),
        ("x.qua", qua(4, &song(4, false))),
        ("x.ssc", ssc(7, &song(7, true))),
        (
            "x.sm",
            "#TITLE:a;#BPMS:0=120;#STOPS:1=1;#NOTES:dance-single:::1::\n1000\n2000\n3000\n0001;"
                .to_string(),
        ),
    ];
    let mut random = Random(99);
    for (name, source) in sources {
        for _ in 0..400 {
            let mut bytes = source.clone().into_bytes();
            for _ in 0..=random.below(6) {
                let at = random.below(bytes.len() as u64) as usize;
                match random.below(4) {
                    0 => bytes[at] = u8::try_from(random.below(256)).unwrap(),
                    1 => bytes.truncate(at.max(1)),
                    2 => bytes.splice(at..at, *b"99999999999").for_each(drop),
                    _ => bytes.splice(at..at, *b"-").for_each(drop),
                }
            }
            let maps = read(name, &bytes).maps;
            for target in [Game::Osu, Game::Quaver, Game::Etterna, Game::Malody] {
                if maps.first().is_some_and(|map| map.game != target) {
                    let _ = write(&maps, &request(target, &maps));
                }
            }
        }
    }
}

#[test]
fn brackets_without_end_are_refused_at_once() {
    let start = std::time::Instant::now();
    for open in ["[", "{", "&a [", "[\"]\",\n"] {
        let text = format!("Mode: Keys4\nTimingGroups: {}", open.repeat(200_000));
        let result = read("a.qua", text.as_bytes());
        assert!(result.maps.is_empty());
        assert!(result.skipped[0].reason.contains("too deeply nested"));
    }
    // Without the check, one of them takes minutes.
    assert!(start.elapsed().as_secs() < 10);
}

#[test]
fn a_quaver_map_may_write_its_notes_in_brackets() {
    let note = "- {StartTime: 100, Lane: 1, KeySounds: [ ]}\n";
    let notes: String = (0..500)
        .map(|i| note.replace("100", &(i * 100).to_string()))
        .collect();
    let text =
        format!("Mode: Keys4\nTimingPoints:\n- {{StartTime: 0, Bpm: 150}}\nHitObjects:\n{notes}");
    let result = read("a.qua", text.as_bytes());
    assert_eq!(result.maps[0].chart.notes.len(), 500);
}

#[test]
fn an_etterna_preview_has_a_length() {
    let maps = [one("a.osu", &osu(4, &song(4, false)))];
    let result = write(&maps, &request(Game::Etterna, &maps)).unwrap();
    let text = &result.files[0].text;
    assert!(
        text.contains("#SAMPLESTART:4.321000;\n#SAMPLELENGTH:12.000000;"),
        "{text}"
    );
}

#[test]
fn etterna_writes_supported_game_types_and_refuses_the_rest() {
    for (keys, step_type) in [(5, "pump-single"), (6, "dance-solo"), (7, "kb7-single")] {
        let map = one("x.osu", &osu(keys, &song(keys, false)));
        let (_, result) = convert(&map, Game::Etterna);
        assert!(result.files[0].text.contains(step_type));
    }
    let maps = [one("x.osu", &osu(9, &song(9, false)))];
    let error = write(&maps, &request(Game::Etterna, &maps)).unwrap_err();
    assert!(error.contains("9 columns"), "{error}");
}

#[test]
fn a_scratch_lane_becomes_a_column() {
    let text = qua(7, &song(8, false)).replace("Mode: Keys7", "Mode: Keys7\nHasScratchKey: true");
    let map = one("x.qua", &text);
    let (osu, _) = convert(&map, Game::Osu);
    assert_eq!(osu.chart.key_count, 8);
    assert_eq!(notes(&osu), notes(&map));
}

#[test]
fn sample_index_above_255_is_preserved() {
    let text = "osu file format v14\n\n[General]\nMode: 3\nSampleSet: Normal\n\n[Metadata]\nTitle:a\nVersion:b\n\n[Difficulty]\nCircleSize:4\n\n[TimingPoints]\n0,500,4,1,300,100,1,0\n\n[HitObjects]\n64,192,500,1,0,0:0:0:0:\n";
    assert_eq!(
        one("x.osu", text).summary().sounds,
        ["normal-hitnormal300.wav"]
    );
}

#[test]
fn extreme_offsets_and_timestamps_do_not_overflow() {
    let sm = "#TITLE:x;\n#OFFSET:-1e30;\n#BPMS:0=120;\n#NOTES:\n dance-single:\n :\n Challenge:\n 1:\n 0,0,0,0,0:\n1000\n0000\n0000\n0000\n;\n";
    let maps = read("x.sm", sm.as_bytes()).maps;
    assert_eq!(maps.len(), 1);
    let _ = maps[0].summary();
    let mut req = request(Game::Osu, &maps);
    req.offset_ms = i32::MAX;
    let _ = write(&maps, &req);

    let qua_text = "Mode: Keys4\nBPMDoesNotAffectScrollVelocity: true\nTimingPoints:\n- {StartTime: 0, Bpm: 120}\n- {StartTime: 1000, Bpm: 180}\nHitObjects:\n- {StartTime: -1e30, EndTime: 1e30, Lane: 1}\n";
    let qua_maps = read("x.qua", qua_text.as_bytes()).maps;
    assert_eq!(qua_maps.len(), 1);
    let _ = qua_maps[0].summary();
    assert!(write(&qua_maps, &request(Game::Etterna, &qua_maps)).is_err());
}

#[test]
fn non_finite_and_extreme_osu_timing_points_are_bounded() {
    let text = "\
osu file format v14
[General]
Mode: 3
[Difficulty]
CircleSize: 4
[TimingPoints]
NaN,500,4,1,0,100,1,0
-inf,500,4,1,0,100,1,0
inf,500,4,1,0,100,1,0
0,300,4,1,0,100,1,0
1e20,500,4,1,0,100,1,0
[HitObjects]
64,192,1000,1,0,0:0:0:0:
";
    let maps = read("x.osu", text.as_bytes()).maps;
    assert_eq!(maps.len(), 1);
    assert!((speed(&maps[0], 0.0) - 200.0).abs() < 0.01);
    let limit = i64::from(i32::MAX) * 1000;
    assert!(
        maps[0]
            .chart
            .timing_points
            .iter()
            .all(|tp| tp.time_us().abs() <= limit)
    );
    for target in [Game::Quaver, Game::Malody] {
        let out = write(&maps, &request(target, &maps)).unwrap();
        let written = &out.files[0].text;
        assert!(
            !written.contains("NaN") && !written.to_ascii_lowercase().contains("inf"),
            "{target:?}:\n{written}"
        );
        let parsed = one(extension(target), written);
        assert!(
            parsed
                .chart
                .timing_points
                .iter()
                .all(|tp| tp.time_us().abs() <= limit),
            "{target:?}"
        );
    }
    assert!(write(&maps, &request(Game::Etterna, &maps)).is_err());
}

#[test]
fn common_bpm_tie_picks_first_seen_bpm() {
    let text = "Mode: Keys4\nBPMDoesNotAffectScrollVelocity: true\nTimingPoints:\n- {StartTime: 0, Bpm: 120}\n- {StartTime: 1000, Bpm: 180}\nHitObjects:\n- {StartTime: 2000, Lane: 1}\n";
    let map = one("tie.qua", text);
    let speeds = (speed(&map, 500.0), speed(&map, 1500.0));
    // First BPM (120) wins the equal-duration tie as base, so SV at 120 is 1.0 and at 180 is 120/180.
    assert!((speeds.0 - 120.0).abs() < 0.01, "{speeds:?}");
    assert!((speeds.1 - 120.0).abs() < 0.01, "{speeds:?}");
}

#[test]
fn const_mode_keeps_scroll_speed_constant_in_every_target() {
    let map = one("x.osu", &osu(4, &song(4, false)));
    for target in [Game::Quaver, Game::Etterna, Game::Malody] {
        let maps = [map.clone()];
        let mut req = request(target, &maps);
        req.sv_mode = SvMode::Const;
        let text = write(&maps, &req).unwrap().files[0].text.clone();
        let out = one(extension(target), &text);
        let base = speed(&out, 2000.0);
        for ms in [2000.0, 8000.0, 9500.0, 13000.0] {
            let now = speed(&out, ms);
            assert!(
                (now - base).abs() < 0.02 * base,
                "{target:?} at {ms}: {now} vs {base}"
            );
        }
        if target == Game::Quaver {
            assert!(text.contains("BPMDoesNotAffectScrollVelocity: true"));
            assert!(text.contains("SliderVelocities: []"));
        }
    }
    let qua_map = one("x.qua", &qua(4, &song(4, false)));
    let maps = [qua_map];
    let mut req = request(Game::Osu, &maps);
    req.sv_mode = SvMode::Const;
    let out = one("x.osu", &write(&maps, &req).unwrap().files[0].text);
    let base = speed(&out, 2000.0);
    for ms in [2000.0, 8000.0, 9500.0, 13000.0] {
        let now = speed(&out, ms);
        assert!(
            (now - base).abs() < 0.02 * base,
            "osu at {ms}: {now} vs {base}"
        );
    }
}

#[test]
fn sound_modes_filter_hitsounds_and_keysounds() {
    let maps = [one("x.osu", SAMPLES)];
    for mode in [
        SoundMode::Both,
        SoundMode::Hitsounds,
        SoundMode::Keysounds,
        SoundMode::None,
    ] {
        let mut req = request(Game::Quaver, &maps);
        req.sound_mode = mode;
        req.charts[0].sounds = [("own.ogg".to_string(), "own.ogg".to_string())].into();
        let text = write(&maps, &req).unwrap().files[0].text.clone();
        let qua = rox::formats::qua::parser::parse(text.as_bytes()).unwrap();
        let plays_flags = qua.hit_objects.iter().any(|ho| ho.hit_sound.0 != 0);
        let brings_files = !qua.custom_audio_samples.is_empty();
        assert_eq!(
            plays_flags,
            matches!(mode, SoundMode::Both | SoundMode::Hitsounds),
            "{mode:?}"
        );
        assert_eq!(
            brings_files,
            matches!(mode, SoundMode::Both | SoundMode::Keysounds),
            "{mode:?}"
        );
    }
    // osu! target drops hitsounds for Keysounds and None.
    for mode in [
        SoundMode::Both,
        SoundMode::Hitsounds,
        SoundMode::Keysounds,
        SoundMode::None,
    ] {
        let mut req = request(Game::Osu, &[one("x.qua", &qua(4, &song(4, false)))]);
        // Use a quaver map with hitsounds by converting osu -> qua first.
        let src = convert(&one("x.osu", SAMPLES), Game::Quaver).0;
        let maps = [src];
        req.sound_mode = mode;
        let out = one("x.osu", &write(&maps, &req).unwrap().files[0].text);
        assert_eq!(
            !out.hit_sounds.is_empty(),
            matches!(mode, SoundMode::Both | SoundMode::Hitsounds),
            "osu {mode:?}"
        );
    }
}

#[test]
fn metadata_lead_in_preview_and_per_chart_overrides_apply() {
    let osu_a = one("a.osu", &osu(4, &song(4, false)));
    let osu_b = one("b.osu", &osu(7, &song(7, false)));
    let maps = [osu_a, osu_b];

    // Quaver: source, tags, genre, song preview cleared vs per-diff override, per-diff offset.
    let mut req = request(Game::Quaver, &maps);
    req.source = Some("My Source".into());
    req.tags = Some("alpha beta".into());
    req.genre = Some("Electronic".into());
    req.preview_ms = Some(None);
    req.offset_ms = 50;
    req.charts[1].offset_ms = Some(-100);
    req.charts[1].preview_ms = Some(Some(9876));
    let written = write(&maps, &req).unwrap().files;
    let qa = one("a.qua", &written[0].text).summary();
    let qb = one("b.qua", &written[1].text).summary();
    assert_eq!(
        (qa.source.as_str(), qa.tags.as_str(), qa.genre.as_str()),
        ("My Source", "alpha beta", "Electronic")
    );
    assert_eq!((qa.preview_ms, qb.preview_ms), (None, Some(9876)));
    let a_first = notes(&one("a.qua", &written[0].text))[0].0;
    let b_first = notes(&one("b.qua", &written[1].text))[0].0;
    let orig_a = notes(&maps[0])[0].0;
    let orig_b = notes(&maps[1])[0].0;
    assert!((a_first - orig_a - 50.0).abs() < 1e-6);
    assert!((b_first - orig_b + 100.0).abs() < 1e-6);

    // osu!: audioLeadInMs, per-diff OD/HP, previewMs.
    let qa_src = [
        one("a.qua", &written[0].text),
        one("b.qua", &written[1].text),
    ];
    let mut oreq = request(Game::Osu, &qa_src);
    oreq.audio_lead_in_ms = 1200;
    oreq.od = 8.0;
    oreq.hp = 7.0;
    oreq.preview_ms = Some(Some(5000));
    oreq.charts[1].od = Some(6.0);
    oreq.charts[1].hp = Some(5.5);
    let ow = write(&qa_src, &oreq).unwrap().files;
    let oa = one("a.osu", &ow[0].text).summary();
    let ob = one("b.osu", &ow[1].text).summary();
    assert_eq!((oa.audio_lead_in_ms, ob.audio_lead_in_ms), (1200, 1200));
    assert_eq!(
        (oa.od, oa.hp, ob.od, ob.hp),
        (Some(8.0), Some(7.0), Some(6.0), Some(5.5))
    );
    assert_eq!((oa.preview_ms, ob.preview_ms), (Some(5000), Some(5000)));

    // A difficulty can have its own source, tags and genre, or none, whatever the song has.
    req.charts[0].tags = Some("gamma".into());
    req.charts[1].source = Some(String::new());
    req.charts[1].genre = Some("Rock".into());
    let own = write(&maps, &req).unwrap().files;
    let (a, b) = (
        one("a.qua", &own[0].text).summary(),
        one("b.qua", &own[1].text).summary(),
    );
    assert_eq!(
        (a.source.as_str(), a.tags.as_str(), a.genre.as_str()),
        ("My Source", "gamma", "Electronic")
    );
    assert_eq!(
        (b.source.as_str(), b.tags.as_str(), b.genre.as_str()),
        ("", "alpha beta", "Rock")
    );

    // Etterna: subtitle, genre.
    let mut ereq = request(Game::Etterna, &maps);
    ereq.subtitle = Some("Remix".into());
    ereq.genre = Some("DnB".into());
    let ew = write(&maps, &ereq).unwrap().files;
    let es = read("x.ssc", ew[0].text.as_bytes()).maps[0].summary();
    assert_eq!((es.subtitle.as_str(), es.genre.as_str()), ("Remix", "DnB"));
}

#[test]
fn extreme_simfile_preview_is_clamped() {
    let make_sm = |sample: &str| {
        format!(
            "#TITLE:x;\n#SAMPLESTART:{sample};\n#BPMS:0=120;\n#NOTES:\n dance-single:\n :\n Challenge:\n 1:\n 0,0,0,0,0:\n1000\n0000\n0000\n0000\n;\n"
        )
    };
    let make_ssc = |sample: &str| {
        format!(
            "#TITLE:x;\n#SAMPLESTART:{sample};\n#BPMS:0=120;\n#NOTEDATA:;\n#STEPSTYPE:dance-single;\n#DIFFICULTY:Challenge;\n#METER:1;\n#NOTES:\n1000\n0000\n0000\n0000\n;\n"
        )
    };
    let clamped = i64::from(i32::MAX);
    for (name, ext, make) in [
        ("x.sm", "sm", make_sm as fn(&str) -> String),
        ("x.ssc", "ssc", make_ssc as fn(&str) -> String),
    ] {
        let map = one(name, &make("1e30"));
        assert_eq!(map.preview_us, Some(clamped * 1000), "{ext}");
        assert_eq!(map.summary().preview_ms, Some(clamped), "{ext}");
        let (osu_out, osu_res) = convert(&map, Game::Osu);
        assert_eq!(osu_out.summary().preview_ms, Some(clamped), "{ext} -> osu");
        assert!(
            osu_res.files[0]
                .text
                .contains(&format!("PreviewTime: {clamped}")),
            "{ext} -> osu"
        );
        let (qua_out, qua_res) = convert(&map, Game::Quaver);
        assert_eq!(qua_out.summary().preview_ms, Some(clamped), "{ext} -> qua");
        assert!(
            qua_res.files[0]
                .text
                .contains(&format!("SongPreviewTime: {clamped}")),
            "{ext} -> qua"
        );
        for bad in ["inf", "NaN", "-5"] {
            assert_eq!(one(name, &make(bad)).preview_us, None, "{ext} {bad}");
        }
    }
}

#[test]
fn const_mode_compensates_before_first_bpm_and_early_notes() {
    let text = "Mode: Keys4\nBPMDoesNotAffectScrollVelocity: true\nTimingPoints:\n- {StartTime: 1000, Bpm: 150}\n- {StartTime: 5000, Bpm: 200}\nHitObjects:\n- {StartTime: 200, Lane: 1}\n- {StartTime: 20000, Lane: 2}\n";
    let map = one("early.qua", text);
    let maps = [map];

    let mut ereq = request(Game::Etterna, &maps);
    ereq.sv_mode = SvMode::Const;
    let etext = write(&maps, &ereq).unwrap().files[0].text.clone();
    let scrolls_line = etext
        .lines()
        .find(|line| line.starts_with("#SCROLLS:"))
        .expect("etterna const mode writes #SCROLLS:");
    assert!(
        scrolls_line.starts_with("#SCROLLS:0.000000=1.333"),
        "{scrolls_line}"
    );
    let eout = one("x.ssc", &etext);
    for ms in [-500.0, 0.0, 200.0, 2000.0, 8000.0] {
        let now = speed(&eout, ms);
        assert!((now - 200.0).abs() < 4.0, "etterna at {ms}: {now}");
    }

    let mut mreq = request(Game::Malody, &maps);
    mreq.sv_mode = SvMode::Const;
    let mtext = write(&maps, &mreq).unwrap().files[0].text.clone();
    let mjson: serde_json::Value = serde_json::from_str(&mtext).unwrap();
    let first_effect = mjson["effect"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| {
            entry["beat"] == serde_json::json!([0, 0, 1]) && entry.get("scroll").is_some()
        })
        .expect("malody const mode writes initial scroll at beat 0");
    assert!(
        (first_effect["scroll"].as_f64().unwrap() - 4.0 / 3.0).abs() < 1e-4,
        "{first_effect}"
    );
    let mout = one("x.mc", &mtext);
    for ms in [-500.0, 0.0, 200.0, 2000.0, 8000.0] {
        let now = speed(&mout, ms);
        assert!((now - 200.0).abs() < 4.0, "malody at {ms}: {now}");
    }

    let mut qreq = request(Game::Quaver, &maps);
    // Quaver source cannot target Quaver, so convert from Etterna.
    let emaps = [eout];
    qreq.sv_mode = SvMode::Const;
    qreq.charts = request(Game::Quaver, &emaps).charts;
    let qtext = write(&emaps, &qreq).unwrap().files[0].text.clone();
    assert!(qtext.contains("BPMDoesNotAffectScrollVelocity: true"));
    assert!(qtext.contains("SliderVelocities: []"));

    // osu! with earliest note at 200 ms -> compensating green line at 0 ms.
    let mut oreq = request(Game::Osu, &maps);
    oreq.sv_mode = SvMode::Const;
    let otext = write(&maps, &oreq).unwrap().files[0].text.clone();
    let first_green = otext
        .split("[TimingPoints]")
        .nth(1)
        .unwrap()
        .split("[HitObjects]")
        .next()
        .unwrap()
        .lines()
        .find(|line| line.split(',').nth(6) == Some("0"))
        .expect("osu const mode writes green line before first BPM");
    assert!(first_green.starts_with("0,"), "{first_green}");
    let oout = one("x.osu", &otext);
    for ms in [0.0, 200.0, 1000.0, 2000.0, 8000.0] {
        let now = speed(&oout, ms);
        assert!((now - 200.0).abs() < 4.0, "osu (200) at {ms}: {now}");
    }

    // osu! with earliest note at -400 ms -> compensating green line at -400 ms.
    let neg_text = text.replace("StartTime: 200,", "StartTime: -400,");
    let neg_maps = [one("neg.qua", &neg_text)];
    let mut neg_req = request(Game::Osu, &neg_maps);
    neg_req.sv_mode = SvMode::Const;
    let neg_osu_text = write(&neg_maps, &neg_req).unwrap().files[0].text.clone();
    let neg_green = neg_osu_text
        .split("[TimingPoints]")
        .nth(1)
        .unwrap()
        .split("[HitObjects]")
        .next()
        .unwrap()
        .lines()
        .find(|line| line.split(',').nth(6) == Some("0"))
        .expect("osu const mode writes green line at earliest negative note");
    assert!(neg_green.starts_with("-400,"), "{neg_green}");
    let neg_out = one("x.osu", &neg_osu_text);
    for ms in [-400.0, 0.0, 1000.0, 2000.0, 8000.0] {
        let now = speed(&neg_out, ms);
        assert!((now - 200.0).abs() < 4.0, "osu (-400) at {ms}: {now}");
    }
}

/// A 4K map of osu! with these lines.
fn osu_lines(points: &str, objects: &str) -> String {
    format!(
        "osu file format v14\n\n[General]\nMode: 3\n\n[Difficulty]\nCircleSize:4\n\n[TimingPoints]\n{points}\n\n[HitObjects]\n{objects}\n"
    )
}

#[test]
fn scroll_velocities_of_osu_stay_within_its_limits() {
    let text = osu_lines(
        "0,500,4,1,0,100,1,0\n2000,-1,4,1,0,100,0,0\n3000,-20000,4,1,0,100,0,0",
        "64,192,1000,1,0,0:0:0:0:",
    );
    let (quaver, _) = convert(&one("x.osu", &text), Game::Quaver);
    for (ms, shown) in [(1000.0, 120.0), (2500.0, 1200.0), (3500.0, 1.2)] {
        let now = speed(&quaver, ms);
        assert!((now - shown).abs() < 0.01, "at {ms}: {now}");
    }
}

#[test]
fn a_hold_goes_before_a_tap_at_the_same_place() {
    let [tap, hold] = [
        "64,192,1000,1,0,0:0:0:0:",
        "64,192,1000,128,0,2000:0:0:0:0:",
    ];
    for objects in [format!("{tap}\n{hold}"), format!("{hold}\n{tap}")] {
        let map = one("x.osu", &osu_lines("0,500,4,1,0,100,1,0", &objects));
        assert_eq!(notes(&map), [(1000.0, 2000.0, 0, 'h')], "{objects}");
    }
}

#[test]
fn a_hold_goes_before_a_tap_that_falls_onto_it() {
    // The tap is a row earlier, at a BPM so high that both get the same millisecond.
    let text = "#TITLE:a;#BPMS:0=150,4=9999999,6=150;#NOTES:dance-single:::1::\n0000\n,\n1000\n2000\n0000\n0000\n0000\n3000\n0000\n0000;";
    let map = one("x.sm", text);
    assert_eq!(map.chart.notes.len(), 2);
    for target in [Game::Osu, Game::Quaver, Game::Malody] {
        let kinds: Vec<_> = notes(&convert(&map, target).0)
            .iter()
            .map(|note| note.3)
            .collect();
        assert_eq!(kinds, ['h'], "{target:?}");
    }
}

#[test]
fn an_osu_map_may_have_spaces_after_its_commas() {
    let text = osu_lines(
        "0, 500, 4, 1, 0, 100, 1, 0\n2000, -50, 4, 1, 0, 100, 0, 0",
        " 64, 192, 1000, 1, 2, 0:0:0:0:\n192, 192, 1500, 128, 0, 2500:0:0:0:0:",
    );
    let map = one("x.osu", &text);
    assert_eq!(
        notes(&map),
        [(1000.0, 1000.0, 0, 'n'), (1500.0, 2500.0, 1, 'h')]
    );
    assert_eq!(map.hit_sounds.len(), 1);
    assert!((speed(&map, 1000.0) - 120.0).abs() < 0.01);
    assert!((speed(&map, 2500.0) - 240.0).abs() < 0.01);
}
