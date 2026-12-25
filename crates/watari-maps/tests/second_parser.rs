//! The output as the games' own code reads it: Etterna's C++ parser and Quaver's map library.
//! Needs `tools/etterna-check` and `tools/quaver-check` built, their paths in `ETTERNA_CHECK` and
//! `QUAVER_CHECK`, and `--include-ignored`. The maps of Malody are real ones that may not be in this
//! repository: `MALODY_SAMPLES` is a folder with `.mc` files.
mod common;

use std::path::PathBuf;
use std::process::Command;

use common::*;
use serde_json::Value;
use watari_maps::{Game, Map, write};

/// One JSON value per chart that the checker finds in the files.
fn check(variable: &str, folder: &str, files: &[(String, String)]) -> Vec<Value> {
    let program = std::env::var(variable).unwrap_or_else(|_| panic!("{variable} is not set"));
    let folder = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(folder);
    std::fs::create_dir_all(&folder).unwrap();
    let mut command = Command::new(program);
    for (name, text) in files {
        std::fs::write(folder.join(name), text).unwrap();
        command.arg(folder.join(name));
    }
    let output = command.output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

fn seen(chart: &Value) -> Vec<(f64, f64, u8, char)> {
    let mut notes: Vec<_> = chart["notes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|note| {
            (
                note[0].as_f64().unwrap(),
                note[1].as_f64().unwrap(),
                u8::try_from(note[2].as_u64().unwrap()).unwrap(),
                note[3].as_str().unwrap().chars().next().unwrap(),
            )
        })
        .collect();
    notes.sort_by(|a, b| a.2.cmp(&b.2).then(a.0.total_cmp(&b.0)));
    notes
}

fn worst(got: &[(f64, f64, u8, char)], want: &[(f64, f64, u8, char)]) -> f64 {
    got.iter()
        .zip(want)
        .map(|(a, b)| (a.0 - b.0).abs().max((a.1 - b.1).abs()))
        .fold(0.0, f64::max)
}

/// Every source game in every key count.
fn sources() -> Vec<(Game, u8, Map)> {
    let mut maps = Vec::new();
    for keys in 1..=10 {
        maps.push((
            Game::Osu,
            keys,
            one("x.osu", &osu(keys, &song(keys, false))),
        ));
        maps.push((
            Game::Quaver,
            keys,
            one("x.qua", &qua(keys, &song(keys, false))),
        ));
        if ETTERNA_KEYS.contains(&keys) {
            maps.push((
                Game::Etterna,
                keys,
                one("x.ssc", &ssc(keys, &song(keys, true))),
            ));
        }
    }
    maps
}

#[test]
#[ignore = "needs tools/etterna-check"]
fn etterna_reads_the_same_notes() {
    let sources: Vec<_> = sources()
        .into_iter()
        .filter(|s| s.0 != Game::Etterna && ETTERNA_KEYS.contains(&s.1))
        .collect();
    let mut files = Vec::new();
    for (i, (_, _, map)) in sources.iter().enumerate() {
        files.push((
            format!("{i}.ssc"),
            convert(map, Game::Etterna).1.files[0].text.clone(),
        ));
    }
    let charts = check("ETTERNA_CHECK", "etterna", &files);
    assert_eq!(charts.len(), sources.len());
    for (chart, (game, keys, map)) in charts.iter().zip(&sources) {
        assert_eq!(chart["stepstype"], STEP_TYPES[usize::from(*keys) - 4]);
        assert_same(
            &seen(chart),
            &expected(&song(*keys, false), Game::Etterna),
            1.01,
        );
        let tags = &chart["tags"];
        assert_eq!(tags["TITLE"], "渡り");
        assert_eq!(
            tags["TITLETRANSLIT"],
            if *game == Game::Osu { "Watari" } else { "" }
        );
        assert_eq!(tags["CHARTNAME"], map.summary().name);
        assert_eq!(tags["MUSIC"], "song.mp3");
        assert_eq!(tags["BACKGROUND"], "bg.jpg");
        assert_eq!(tags["CREDIT"], "Mapper");
        // ×2 from 9 s to the BPM change at 12.2 s.
        let scrolls = chart["scrolls"].as_array().unwrap();
        assert!(
            scrolls
                .iter()
                .any(|s| (s[0].as_f64().unwrap() - 9000.0).abs() < 4.0 && s[1] == 2.0),
            "{scrolls:?}"
        );
    }
}

#[test]
#[ignore = "needs tools/etterna-check"]
fn etterna_reads_unsnapped_charts_within_the_limit() {
    let mut sources = Vec::new();
    let mut files = Vec::new();
    for seed in 1..=150 {
        let (text, slowest) = random_osu(seed);
        let map = one("x.osu", &text);
        files.push((
            format!("{seed}.ssc"),
            convert(&map, Game::Etterna).1.files[0].text.clone(),
        ));
        sources.push((map, slowest));
    }
    let charts = check("ETTERNA_CHECK", "unsnapped", &files);
    assert_eq!(charts.len(), sources.len());
    let mut most = 0.0_f64;
    for (chart, (map, slowest)) in charts.iter().zip(&sources) {
        // The game counts in 32-bit floats: 0.1 ms more.
        assert_same(&seen(chart), &notes(map), 1.05 * 625.0 / slowest + 0.6);
        most = most.max(worst(&seen(chart), &notes(map)));
    }
    println!("worst error: {most:.3} ms");
}

/// `.sm` against `.ssc`, on what only one of them can hold.
#[test]
#[ignore = "needs tools/etterna-check"]
fn sm_loses_what_ssc_keeps() {
    use rox::Encoder;
    let map = one("x.osu", &osu(4, &song(4, false)));
    let sm = String::from_utf8(rox::formats::SmEncoder::encode(&map.chart).unwrap()).unwrap();
    let ssc = String::from_utf8(rox::formats::SscEncoder::encode(&map.chart).unwrap()).unwrap();
    let charts = check(
        "ETTERNA_CHECK",
        "formats",
        &[("a.sm".into(), sm), ("a.ssc".into(), ssc)],
    );
    assert_same(&seen(&charts[0]), &seen(&charts[1]), 0.01);
    assert_eq!(charts[0]["scrolls"].as_array().unwrap().len(), 1);
    assert!(charts[1]["scrolls"].as_array().unwrap().len() > 1);
}

#[test]
#[ignore = "needs tools/quaver-check"]
fn quaver_reads_the_same_notes() {
    let mut files = Vec::new();
    let mut wanted = Vec::new();
    for (i, (game, keys, map)) in sources().into_iter().enumerate() {
        for (target, extension) in [(Game::Quaver, "qua"), (Game::Osu, "osu")] {
            if game != target {
                let text = convert(&map, target).1.files[0].text.clone();
                files.push((format!("{i}.{extension}"), text));
                wanted.push((game, target, keys));
            }
        }
    }
    let charts = check("QUAVER_CHECK", "quaver", &files);
    assert_eq!(charts.len(), wanted.len());
    for (chart, (game, target, keys)) in charts.iter().zip(wanted) {
        assert_eq!(
            chart["errors"].as_array().unwrap().len(),
            0,
            "{:?}",
            chart["errors"]
        );
        assert_eq!(chart["valid"], true);
        assert_eq!(chart["keys"], keys);
        // Quaver has no rolls either, so its reading of both is the same.
        let song = song(keys, game == Game::Etterna);
        assert_same(&seen(chart), &expected(&song, target), 1.01);
        assert_eq!(chart["preview"], 4321);
        assert_eq!(chart["audio"], "song.mp3");
        assert_eq!(chart["background"], "bg.jpg");
        assert_eq!(chart["normalised"], false);
        let bpms = chart["bpms"].as_array().unwrap();
        for ((start, bpm), read) in BPMS.iter().zip(bpms) {
            assert!((read[0].as_f64().unwrap() - start).abs() < 0.01, "{bpms:?}");
            assert!((read[1].as_f64().unwrap() - bpm).abs() < 0.001, "{bpms:?}");
        }
        let svs = chart["svs"].as_array().unwrap();
        assert!(
            svs.iter()
                .any(|sv| (sv[0].as_f64().unwrap() - 9000.0).abs() < 1.0 && sv[1] == 2.0),
            "{svs:?}"
        );
    }
}

#[test]
#[ignore = "needs tools/quaver-check"]
fn quaver_reads_unsnapped_charts_exactly() {
    let mut maps = Vec::new();
    let mut files = Vec::new();
    for seed in 1..=60 {
        let map = one("x.osu", &random_osu(seed).0);
        let (quaver, result) = convert(&map, Game::Quaver);
        files.push((format!("{seed}.qua"), result.files[0].text.clone()));
        files.push((
            format!("{seed}.osu"),
            convert(&quaver, Game::Osu).1.files[0].text.clone(),
        ));
        maps.push(map);
    }
    let charts = check("QUAVER_CHECK", "exact", &files);
    for (pair, map) in charts.chunks(2).zip(&maps) {
        assert_eq!(seen(&pair[0]), notes(map));
        assert_eq!(seen(&pair[1]), notes(map));
    }
}

#[test]
#[ignore = "needs both checkers"]
fn awkward_text_reaches_the_games_unchanged() {
    let text = "a: b; c // d \\ #e \"f\" 'g' {h} [i] & * ! | > % @ 渡り 🎵";
    let maps = [one("x.osu", &osu(4, &song(4, false)))];
    let ask = |target| {
        let mut request = request(target, &maps);
        request.title = text.into();
        request.title_original = text.into();
        request.artist = "- no".into();
        request.charts[0].name = "yes".into();
        write(&maps, &request).unwrap().files.remove(0).text
    };
    let etterna = check(
        "ETTERNA_CHECK",
        "text",
        &[("a.ssc".into(), ask(Game::Etterna))],
    );
    assert_eq!(etterna[0]["tags"]["TITLE"], text);
    let quaver = check(
        "QUAVER_CHECK",
        "text",
        &[("a.qua".into(), ask(Game::Quaver))],
    );
    assert_eq!(quaver[0]["title"], text);
    assert_eq!(quaver[0]["artist"], "- no");
    assert_eq!(quaver[0]["name"], "yes");
}

/// Real maps of the mode Key, as they are and as Watari reads them.
fn malody_samples() -> Vec<(String, Map)> {
    let folder = std::env::var("MALODY_SAMPLES").expect("MALODY_SAMPLES is not set");
    let mut samples = Vec::new();
    for entry in std::fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|extension| extension == "mc") {
            let text = std::fs::read_to_string(path).unwrap();
            let maps = watari_maps::read("x.mc", text.as_bytes()).maps;
            samples.extend(maps.into_iter().map(|map| (text.clone(), map)));
        }
    }
    assert!(!samples.is_empty());
    samples
}

/// Quaver has an importer for Malody of its own. It cuts each BPM change and each note to whole
/// milliseconds, and counts beats in 32-bit floats.
#[test]
#[ignore = "needs tools/quaver-check and samples"]
fn malody_maps_are_read_as_quaver_does() {
    let samples = malody_samples();
    let files: Vec<_> = samples
        .iter()
        .enumerate()
        .map(|(i, (text, _))| (format!("{i}.mc"), text.clone()))
        .collect();
    let charts = check("QUAVER_CHECK", "malody", &files);
    assert_eq!(charts.len(), samples.len());
    for (chart, (_, map)) in charts.iter().zip(&samples) {
        let song = map.summary();
        assert_eq!(chart["keys"], song.keys);
        assert_eq!(chart["audio"], song.audio);
        assert_eq!(chart["title"], song.title);
        assert_eq!(chart["creator"], song.creator);
        assert_eq!(chart["name"], song.name);
        let bpms = map.chart.timing_points.iter().filter(|tp| tp.is_bpm());
        let bpms = bpms.count();
        println!(
            "{} {}: {} notes, {bpms} BPM points, {} ms apart",
            song.title,
            song.name,
            song.notes,
            worst(&seen(chart), &notes(map))
        );
        assert_same(&seen(chart), &notes(map), bpms as f64 + 1.1);
        let svs: Vec<_> = map
            .chart
            .timing_points
            .iter()
            .filter_map(rox::TimingPoint::scroll_speed)
            .collect();
        let theirs = chart["svs"].as_array().unwrap();
        assert_eq!(theirs.len(), svs.len());
        for (theirs, sv) in theirs.iter().zip(svs) {
            assert!((theirs[1].as_f64().unwrap() - f64::from(sv)).abs() < 1e-3);
        }
    }
}

#[test]
#[ignore = "needs tools/etterna-check and samples"]
fn etterna_reads_malody_maps_within_the_limit() {
    let samples = malody_samples();
    let files: Vec<_> = samples
        .iter()
        .enumerate()
        .map(|(i, (_, map))| {
            let text = convert(map, Game::Etterna).1.files[0].text.clone();
            (format!("{i}.ssc"), text)
        })
        .collect();
    let charts = check("ETTERNA_CHECK", "malody", &files);
    assert_eq!(charts.len(), samples.len());
    for (chart, (_, map)) in charts.iter().zip(&samples) {
        let slowest = f64::from(map.summary().bpm_min).max(60.0);
        assert_same(&seen(chart), &notes(map), 1.05 * 625.0 / slowest + 0.6);
        println!("{} ms", worst(&seen(chart), &notes(map)));
    }
}

/// What Watari writes for Malody, read by Quaver's importer: made-up maps of every game, and real ones
/// that went through osu! and back.
#[test]
#[ignore = "needs tools/quaver-check and samples"]
fn quaver_reads_what_is_written_for_malody() {
    let real = malody_samples();
    let real = real.iter().map(|(_, map)| convert(map, Game::Osu).0);
    let maps: Vec<Map> = sources()
        .into_iter()
        .map(|source| source.2)
        .chain(real)
        .collect();
    let files: Vec<_> = maps
        .iter()
        .enumerate()
        .map(|(i, map)| {
            let text = convert(map, Game::Malody).1.files[0].text.clone();
            (format!("{i}.mc"), text)
        })
        .collect();
    let charts = check("QUAVER_CHECK", "to-malody", &files);
    assert_eq!(charts.len(), maps.len());
    let mut most = 0.0_f64;
    for (chart, map) in charts.iter().zip(&maps) {
        assert_eq!(chart["errors"].as_array().unwrap().len(), 0);
        assert_eq!(chart["keys"], map.summary().keys);
        let wanted: Vec<_> = notes(map)
            .into_iter()
            .filter(|note| note.3 != 'm')
            .map(|note| {
                (
                    note.0,
                    note.1,
                    note.2,
                    if note.3 == 'r' { 'h' } else { note.3 },
                )
            })
            .collect();
        let bpms = map.chart.timing_points.iter().filter(|tp| tp.is_bpm());
        // Its importer loses up to 1 ms at each BPM change and note.
        assert_same(&seen(chart), &wanted, bpms.count() as f64 + 2.6);
        most = most.max(worst(&seen(chart), &wanted));
    }
    println!("worst error: {most:.3} ms");
}
