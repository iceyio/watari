//! All six directions in every key count, read back and compared note by note.
mod common;

use common::*;
use watari_maps::{Game, Level, Map, read, write};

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
fn what_a_game_lacks_is_reported() {
    let map = one("x.ssc", &ssc(4, &song(4, true)));
    let (_, result) = convert(&map, Game::Osu);
    let has = |level: Level, what: &str| {
        result
            .report
            .iter()
            .any(|item| item.level == level && item.what == what)
    };
    assert!(has(Level::Dropped, "18 mines"), "{:?}", result.report);
    assert!(has(Level::Approximated, "18 rolls"));
    let (_, result) = convert(&map, Game::Quaver);
    assert!(
        !result
            .report
            .iter()
            .any(|item| item.what.contains("mine") && item.level == Level::Dropped)
    );
}

#[test]
fn hit_sounds_cross_between_osu_and_quaver() {
    let map = one("x.osu", &osu(4, &song(4, false)));
    let (quaver, _) = convert(&map, Game::Quaver);
    assert_eq!(quaver.hit_sounds.len(), 18);
    let (osu, _) = convert(&quaver, Game::Osu);
    assert_eq!(osu.hit_sounds, map.hit_sounds);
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
    assert_eq!(out.preview_us, Some(4_021_000));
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
        let line = format!("Judgement settings: OD {od}, HP {hp}");
        assert!(result.report.iter().any(|item| item.what == line));
    }
}

#[test]
fn notes_that_the_offset_moves_before_the_music_are_reported() {
    let maps = [one("x.osu", &osu(4, &song(4, false)))];
    let first = 1000;
    assert!((notes(&maps[0])[0].0 - f64::from(first)).abs() < 1e-6);
    for target in [Game::Quaver, Game::Etterna] {
        let mut request = request(target, &maps);
        let mut early = |offset_ms| {
            request.offset_ms = offset_ms;
            let report = write(&maps, &request).unwrap().report;
            report
                .into_iter()
                .filter(|item| item.what.contains("before the music"))
                .map(|item| item.what)
                .collect::<Vec<_>>()
        };
        assert_eq!(early(-first).len(), 0);
        assert_eq!(early(-first - 1), ["1 note before the music"]);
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
fn notes_that_fall_onto_each_other_are_reported() {
    // Rows of a BPM so high that they all get the same millisecond. The mine is no such note.
    let text = "#TITLE:a;#BPMS:0=150,4=9999999,6=150;#NOTES:dance-single:::1::\n1000\n0100\n0010\n0001\n,\n1000\n1000\n0100\n0M00\n0001\n0001\n1000\n0100;";
    let map = one("x.sm", text);
    for (target, left) in [(Game::Osu, 10), (Game::Quaver, 11), (Game::Malody, 10)] {
        let maps = [map.clone()];
        let result = write(&maps, &request(target, &maps)).unwrap();
        let said = |what: &str| {
            let mut items = result.report.iter();
            items.any(|item| item.what == what && item.why.starts_with("On top of another"))
        };
        assert!(said("1 note"), "{:?}", result.report);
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
fn etterna_says_which_game_type_and_refuses_the_rest() {
    for (keys, game) in [(5, "pump"), (6, "solo"), (7, "kb7")] {
        let map = one("x.osu", &osu(keys, &song(keys, false)));
        let (_, result) = convert(&map, Game::Etterna);
        let item = result
            .report
            .iter()
            .find(|item| item.what == format!("{keys}K in Etterna"))
            .unwrap();
        assert!(item.why.contains(&format!("\"{game}\"")), "{}", item.why);
    }
    let maps = [one("x.osu", &osu(9, &song(9, false)))];
    let error = write(&maps, &request(Game::Etterna, &maps)).unwrap_err();
    assert!(error.contains("9 columns"), "{error}");
}

#[test]
fn etterna_reports_differing_banners() {
    let mut first = one("a.qua", &qua(4, &song(4, false)));
    let mut second = one("b.qua", &qua(4, &song(4, false)));
    first.banner = Some("bn1.jpg".into());
    second.banner = Some("bn2.jpg".into());
    let maps = [first, second];
    let mut req = request(Game::Etterna, &maps);
    req.charts[0].banner = Some("bn1.jpg".into());
    req.charts[1].banner = Some("bn2.jpg".into());
    let result = write(&maps, &req).unwrap();
    assert!(
        result
            .report
            .iter()
            .any(|item| item.level == Level::Dropped && item.what == "Banner of this difficulty")
    );
}

#[test]
fn a_scratch_lane_becomes_a_column_and_is_reported() {
    let text = qua(7, &song(8, false)).replace("Mode: Keys7", "Mode: Keys7\nHasScratchKey: true");
    let map = one("x.qua", &text);
    let (osu, result) = convert(&map, Game::Osu);
    assert_eq!(osu.chart.key_count, 8);
    assert_eq!(notes(&osu), notes(&map));
    assert!(result.report.iter().any(|item| item.what == "Scratch lane"));
}
