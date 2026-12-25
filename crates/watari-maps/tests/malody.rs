//! Malody maps, read and written.
mod common;

use common::*;
use serde_json::{Value, json};
use watari_maps::{Game, Map, WriteResult, read};

/// 150 BPM, 200 from beat 16 and 93.75 from beat 32, with beat 0 at 1 s.
fn mc(change: impl FnOnce(&mut Value)) -> String {
    let mut chart = json!({
        "meta": {
            "creator": "Mapper", "background": "bg.jpg", "version": "4K Hard", "preview": 4321,
            "id": 0, "mode": 0, "time": 1_487_344_762,
            "song": { "title": "Watari", "titleorg": "渡り", "artist": "Someone", "artistorg": "誰か", "id": 1 },
            "mode_ext": { "column": 4, "bar_begin": 0 }
        },
        "time": [
            { "beat": [0, 0, 1], "bpm": 150.0 },
            { "beat": [16, 0, 1], "bpm": 200.0 },
            { "beat": [32, 0, 1], "bpm": 93.75 }
        ],
        "effect": [{ "beat": [20, 0, 1], "scroll": 2.0 }],
        "note": [
            { "beat": [0, 0, 4], "column": 0 },
            { "beat": [1, 1, 3], "column": 1 },
            { "beat": [15, 0, 1], "endbeat": [17, 0, 1], "column": 2 },
            { "beat": [33, 1, 2], "column": 3 },
            { "beat": [0, 0, 1], "type": 1, "sound": "song.ogg", "vol": 100, "offset": -1000 }
        ],
        "extra": { "test": { "divide": 4 } }
    });
    change(&mut chart);
    chart.to_string()
}

fn malody(change: impl FnOnce(&mut Value)) -> Map {
    one("x.mc", &mc(change))
}

fn losses(map: &Map) -> Vec<&str> {
    map.losses.iter().map(|item| item.what.as_str()).collect()
}

fn reason(change: impl FnOnce(&mut Value)) -> String {
    let mut result = read("x.mc", mc(change).as_bytes());
    assert!(result.maps.is_empty());
    result.skipped.remove(0).reason
}

fn wanted() -> Vec<(f64, f64, u8, char)> {
    vec![
        (1000.0, 1000.0, 0, 'n'),
        (1533.333, 1533.333, 1, 'n'),
        (7000.0, 7700.0, 2, 'h'),
        (13160.0, 13160.0, 3, 'n'),
    ]
}

#[test]
fn notes_are_timed_over_the_bpm_changes() {
    let map = malody(|_| {});
    assert_same(&notes(&map), &wanted(), 0.001);
    let bpms: Vec<_> = map
        .chart
        .timing_points
        .iter()
        .filter_map(|tp| Some((tp.time_us() as f64 / 1e3, f64::from(tp.bpm_value()?))))
        .collect();
    assert_eq!(bpms, BPMS);
}

#[test]
fn every_game_gets_the_same_notes() {
    let map = malody(|_| {});
    for target in [Game::Osu, Game::Quaver, Game::Etterna] {
        let (out, result) = convert(&map, target);
        assert_same(&notes(&out), &wanted(), 1.01);
        // The speed goes on after the BPM change, where osu! and Quaver would reset it.
        for (ms, speed) in [(8000.0, 200.0), (9000.0, 400.0), (13000.0, 187.5)] {
            assert!((common::speed(&out, ms) - speed).abs() < 0.01, "{target:?}");
        }
        assert!(
            result
                .report
                .iter()
                .any(|item| item.what == "Scroll velocity")
        );
    }
}

#[test]
fn details_are_read() {
    let song = malody(|_| {}).summary();
    assert_eq!(song.game, Game::Malody);
    assert_eq!(
        [
            &song.title,
            &song.title_original,
            &song.artist,
            &song.artist_original
        ],
        ["Watari", "渡り", "Someone", "誰か"]
    );
    assert_eq!(
        [&song.creator, &song.name, &song.audio],
        ["Mapper", "4K Hard", "song.ogg"]
    );
    assert_eq!(song.background.as_deref(), Some("bg.jpg"));
    assert_eq!(malody(|_| {}).preview_us, Some(4_321_000));
    // Without the fields that only newer versions of Malody write.
    let old = malody(|chart| {
        chart["meta"].as_object_mut().unwrap().remove("preview");
        chart["meta"]["background"] = json!("");
        chart["meta"]["song"] = json!({ "title": "渡り", "artist": "誰か", "id": 1 });
        chart.as_object_mut().unwrap().remove("effect");
    });
    let song = old.summary();
    assert_eq!([&song.title, &song.title_original], ["渡り", "渡り"]);
    assert_eq!((old.preview_us, song.background), (None, None));
    assert!(old.losses.is_empty(), "{:?}", old.losses);
    // Only the original title.
    let song = malody(|chart| chart["meta"]["song"] = json!({ "titleorg": "渡り" })).summary();
    assert_eq!([&song.title, &song.title_original], ["渡り", "渡り"]);
}

#[test]
fn keysounds_are_not_taken_for_the_song() {
    let map = malody(|chart| {
        let list = chart["note"].as_array_mut().unwrap();
        list[0]["sound"] = json!("kick.wav");
        list[0]["vol"] = json!(70);
        list[1]["sound"] = json!("kick.wav");
        list[1]["vol"] = json!(70);
        list[3]["sound"] = json!("snare.wav");
        list.push(json!({ "beat": [4, 0, 1], "type": 1, "sound": "voice.ogg", "offset": 0 }));
    });
    let song = map.summary();
    assert_eq!(song.audio, "song.ogg");
    assert_eq!(song.sounds, ["kick.wav", "snare.wav"]);
    assert_eq!(map.chart.hitsounds.len(), 2);
    assert_eq!(map.chart.hitsounds[0].volume, Some(70));
    assert_same(&notes(&map), &wanted(), 0.001);
    assert!(losses(&map).contains(&"1 sound"));
}

#[test]
fn what_makes_no_sense_is_left_out_and_counted() {
    let map = malody(|chart| {
        let list = chart["note"].as_array_mut().unwrap();
        list.push(json!({ "beat": [3, 1, 0], "column": 0 }));
        list.push(json!({ "beat": [2_000_000_000, 0, 1], "column": 0 }));
        list.push(json!({ "column": 0 }));
        list.push(json!({ "beat": [5, 0, 1], "column": 4 }));
        list.push(json!({ "beat": [5, 0, 1], "column": -1 }));
        list.push(json!({ "beat": [6, 0, 1], "endbeat": [6, 0, 0], "column": 0 }));
        let times = chart["time"].as_array_mut().unwrap();
        times.push(json!({ "beat": [8, 0, 0], "bpm": 120 }));
        times.push(json!({ "beat": [8, 0, 1], "bpm": 0 }));
        times.push(json!({ "beat": [8, 0, 1], "bpm": -120 }));
        chart["effect"]
            .as_array_mut()
            .unwrap()
            .push(json!({ "beat": [9, 0, 1], "jump": 4 }));
    });
    assert_eq!(map.chart.notes.len(), 4);
    let lost = losses(&map);
    for what in ["4 notes", "3 BPM changes", "1 effect", "2 notes"] {
        assert!(lost.contains(&what), "{what}: {lost:?}");
    }
}

#[test]
fn time_signatures_go_with_the_bpm() {
    let signatures = |map: &Map| -> Vec<u8> {
        map.chart
            .timing_points
            .iter()
            .filter_map(|tp| match tp {
                rox::TimingPoint::Bpm { signature, .. } => Some(*signature),
                rox::TimingPoint::Sv { .. } => None,
            })
            .collect()
    };
    let at_change = malody(|chart| {
        chart["effect"] = json!([{ "beat": [16, 0, 1], "sign": 3 }]);
    });
    assert_eq!(signatures(&at_change), [4, 3, 3]);
    assert!(at_change.losses.is_empty(), "{:?}", at_change.losses);
    let between = malody(|chart| {
        chart["effect"] = json!([{ "beat": [18, 0, 1], "sign": 3.0 }]);
    });
    assert_eq!(signatures(&between), [4, 4, 3]);
    assert_eq!(losses(&between), ["1 time signature"]);
}

#[test]
fn other_modes_are_refused_with_their_name() {
    let ring = reason(|chart| chart["meta"]["mode"] = json!(6));
    assert!(ring.contains("Ring") && ring.contains("Key"), "{ring}");
    assert!(reason(|chart| chart["meta"]["mode"] = json!(42)).contains("42"));
    assert!(reason(|chart| chart["meta"]["mode_ext"] = json!({})).contains("keys"));
    assert!(reason(|chart| chart["meta"]["mode_ext"]["column"] = json!(12)).contains("12K"));
    assert!(reason(|chart| chart["time"] = json!([])).contains("BPM"));
    let broken = read("x.mc", b"{\"meta\":");
    assert!(broken.skipped[0].reason.contains("Malody"));
}

/// The file as JSON, what Watari reads from it, and the result.
fn to_malody(map: &Map) -> (Value, Map, WriteResult) {
    let (out, result) = convert(map, Game::Malody);
    (
        serde_json::from_str(&result.files[0].text).unwrap(),
        out,
        result,
    )
}

#[test]
fn every_game_and_key_count_can_become_malody() {
    for keys in 1..=10 {
        let mut maps = vec![
            one("x.osu", &osu(keys, &song(keys, false))),
            one("x.qua", &qua(keys, &song(keys, false))),
        ];
        if ETTERNA_KEYS.contains(&keys) {
            maps.push(one("x.ssc", &ssc(keys, &song(keys, true))));
        }
        for map in maps {
            let (file, out, result) = to_malody(&map);
            let song = song(keys, map.game == Game::Etterna);
            assert_same(&notes(&out), &expected(&song, Game::Malody), 1.51);
            for ms in [1500.0, 8000.0, 9100.0, 12300.0] {
                assert!((speed(&out, ms) - speed(&map, ms)).abs() < 0.01, "{ms}");
            }
            // Sixteenths stay sixteenths, although osu! and Quaver round their times.
            for note in file["note"].as_array().unwrap() {
                assert_eq!(4 % note["beat"][2].as_i64().unwrap(), 0, "{note}");
            }
            let (was, is) = (map.summary(), out.summary());
            assert_eq!(
                (was.keys, was.name, was.audio),
                (is.keys, is.name, is.audio)
            );
            assert_eq!(
                (was.title, was.title_original),
                (is.title, is.title_original)
            );
            assert_eq!((was.creator, was.background), (is.creator, is.background));
            assert_eq!(out.preview_us, Some(4_321_000));
            let mines = result.report.iter().any(|item| item.what.contains("mine"));
            assert_eq!(mines, map.game == Game::Etterna);
        }
    }
}

/// An osu! map of 4K with these lines.
fn lines(points: &[&str], objects: &[&str]) -> Map {
    let text = osu(4, &[]);
    let head = &text[..text.find("[TimingPoints]").unwrap()];
    let (points, objects) = (points.join("\n"), objects.join("\n"));
    let text = format!("{head}[TimingPoints]\n{points}\n\n[HitObjects]\n{objects}\n");
    one("x.osu", &text)
}

#[test]
fn beats_start_with_the_music_as_in_maps_of_malody() {
    // The first BPM point is at 1000 ms, and a note comes before it.
    let map = lines(&["1000,400,3,1,0,60,1,0"], &["64,192,200,1,0,0:0:0:0:"]);
    let (file, out, _) = to_malody(&map);
    let song = file["note"].as_array().unwrap().last().unwrap();
    // One measure of three beats before it is at -200 ms.
    assert_eq!((&song["type"], &song["offset"]), (&json!(1), &json!(200)));
    assert_eq!(file["time"], json!([{ "beat": [0, 0, 1], "bpm": 150.0 }]));
    assert_eq!(file["effect"], json!([{ "beat": [0, 0, 1], "sign": 3 }]));
    assert_eq!(file["note"][0]["beat"], json!([1, 0, 1]));
    assert_eq!(notes(&out), notes(&map));
}

#[test]
fn unsnapped_maps_stay_close_and_do_not_drift() {
    let mut most = 0.0_f64;
    for seed in 1..=150 {
        let map = one("x.osu", &random_osu(seed).0);
        let (_, out, _) = to_malody(&map);
        // 1 ms for the BPM change, 1 for the note and half a one for the offset.
        assert_same(&notes(&out), &notes(&map), 2.51);
        for (a, b) in notes(&out).iter().zip(notes(&map)) {
            most = most.max((a.0 - b.0).abs());
        }
    }
    println!("worst error: {most:.3} ms");
}

#[test]
fn notes_do_not_fall_onto_each_other() {
    let map = lines(
        &["0,400,4,1,0,60,1,0"],
        &[
            "64,192,400,1,0,0:0:0:0:",
            "64,192,401,1,0,0:0:0:0:",
            "192,192,800,128,0,801:0:0:0:0:",
        ],
    );
    let (_, out, _) = to_malody(&map);
    assert_same(&notes(&out), &notes(&map), 1.01);
}

#[test]
fn keysounds_go_along_and_hit_sounds_are_reported() {
    let map = lines(
        &["0,400,4,1,0,60,1,0"],
        &[
            "64,192,400,1,2,0:0:0:70:kick.wav",
            "192,192,800,1,0,0:0:0:0:",
        ],
    );
    let maps = [map];
    let mut request = request(Game::Malody, &maps);
    request.charts[0].sounds = [("kick.wav".to_string(), "kick.wav".to_string())].into();
    let result = watari_maps::write(&maps, &request).unwrap();
    let file: Value = serde_json::from_str(&result.files[0].text).unwrap();
    assert_eq!(file["note"][0]["sound"], "kick.wav");
    assert_eq!(file["note"][0]["vol"], 70);
    assert!(file["note"][1].get("sound").is_none());
    assert!(
        result
            .report
            .iter()
            .any(|item| item.what == "Hit sounds of 1 note")
    );
}

#[test]
fn a_map_without_music_keeps_its_times() {
    let maps = [lines(
        &["1000,400,4,1,0,60,1,0"],
        &["64,192,1400,1,0,0:0:0:0:"],
    )];
    let mut request = request(Game::Malody, &maps);
    request.charts[0].audio = None;
    let result = watari_maps::write(&maps, &request).unwrap();
    assert_eq!(notes(&one("x.mc", &result.files[0].text)), notes(&maps[0]));
}
