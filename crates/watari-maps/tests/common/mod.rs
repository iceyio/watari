//! Source maps written by hand, not by ROX, and what they should become.
#![allow(dead_code)] // each test file uses its own part
use std::fmt::Write;

use watari_maps::{Game, Map, Request, WriteResult, read, write};

/// Start ms, length ms (0 for a tap), column, kind: `n`ote (or hold), `r`oll, `m`ine.
pub type N = (f64, f64, u8, char);

/// The key counts Etterna has a mode for that Watari writes, and their step types.
pub const ETTERNA_KEYS: std::ops::RangeInclusive<u8> = 4..=8;
pub const STEP_TYPES: [&str; 5] = [
    "dance-single",
    "pump-single",
    "dance-solo",
    "kb7-single",
    "dance-double",
];

pub const BPMS: [(f64, f64); 3] = [(1000.0, 150.0), (7400.0, 200.0), (12200.0, 93.75)];

/// Notes on sixteenths of the BPMs above: taps, holds, chords, and rolls and mines if asked.
pub fn song(keys: u8, etterna: bool) -> Vec<N> {
    let mut notes = Vec::new();
    for (section, (start, bpm)) in BPMS.iter().enumerate() {
        let sixteenth = 15_000.0 / bpm;
        for i in 0..60_u8 {
            let time = start + f64::from(i) * sixteenth;
            let column = (i * 3 + u8::try_from(section).unwrap()) % keys;
            match i % 10 {
                3 => notes.push((time, sixteenth, column, 'n')),
                6 if etterna => notes.push((time, sixteenth, column, 'r')),
                8 if etterna => notes.push((time, 0.0, column, 'm')),
                5 => {
                    notes.push((time, 0.0, column, 'n'));
                    if keys > 1 {
                        notes.push((time, 0.0, (column + 1) % keys, 'n'));
                    }
                }
                _ => notes.push((time, 0.0, column, 'n')),
            }
        }
    }
    notes
}

pub fn osu(keys: u8, notes: &[N]) -> String {
    let mut out = format!(
        "osu file format v14\r\n\r\n[General]\r\nAudioFilename: song.mp3\r\nPreviewTime: 4321\r\nMode: 3\r\n\r\n[Metadata]\r\nTitle:Watari\r\nTitleUnicode:渡り\r\nArtist:Someone\r\nArtistUnicode:誰か\r\nCreator:Mapper\r\nVersion:{keys}K Hard\r\n\r\n[Difficulty]\r\nHPDrainRate:8\r\nCircleSize:{keys}\r\nOverallDifficulty:8\r\n\r\n[Events]\r\n0,0,\"bg.jpg\",0,0\r\n\r\n[TimingPoints]\r\n"
    );
    for (time, bpm) in BPMS {
        let _ = write!(out, "{time},{},4,1,0,60,1,0\r\n", 60_000.0 / bpm);
    }
    out += "9000,-50,4,1,0,60,0,0\r\n\r\n[HitObjects]\r\n";
    for (time, length, column, _) in notes {
        let x = (512 * u32::from(*column) + 256) / u32::from(keys);
        let time = time.round();
        if *length > 0.0 {
            let _ = write!(
                out,
                "{x},192,{time},128,2,{}:0:0:0:0:\r\n",
                (time + length).round()
            );
        } else {
            let _ = write!(out, "{x},192,{time},1,0,0:0:0:0:\r\n");
        }
    }
    out
}

pub fn qua(keys: u8, notes: &[N]) -> String {
    let mut out = format!(
        "AudioFile: song.mp3\nSongPreviewTime: 4321\nBackgroundFile: bg.jpg\nBannerFile: banner.png\nMapId: 5\nMapSetId: 6\nMode: Keys{keys}\nTitle: 渡り\nArtist: 誰か\nSource: ''\nTags: ''\nCreator: Mapper\nDifficultyName: {keys}K Hard\nTimingPoints:\n"
    );
    for (time, bpm) in BPMS {
        let _ = write!(out, "- StartTime: {time}\n  Bpm: {bpm}\n");
    }
    out += "SliderVelocities:\n- StartTime: 9000\n  Multiplier: 2\nHitObjects:\n";
    for (time, length, column, kind) in notes {
        let time = time.round();
        let _ = write!(out, "- StartTime: {time}\n  Lane: {}\n", column + 1);
        if *length > 0.0 {
            let _ = writeln!(out, "  EndTime: {}", (time + length).round());
        }
        if *kind == 'm' {
            out += "  Type: Mine\n";
        }
        out += "  KeySounds: []\n";
    }
    out
}

/// The sections above are whole measures long: 4 measures of 150, 4 of 200, then 93.75 BPM.
pub fn ssc(keys: u8, notes: &[N]) -> String {
    let kind = STEP_TYPES[usize::from(keys) - 4];
    let columns = usize::from(keys);
    let mut out = format!(
        "#VERSION:0.83;\n#TITLE:渡り;\n#ARTIST:誰か;\n#TITLETRANSLIT:Watari;\n#ARTISTTRANSLIT:Someone;\n#CREDIT:Mapper;\n#MUSIC:song.mp3;\n#BACKGROUND:bg.jpg;\n#BANNER:banner.png;\n#OFFSET:-1.000;\n#SAMPLESTART:4.321;\n#BPMS:0=150,16=200,32=93.75;\n#STOPS:;\n#NOTEDATA:;\n#STEPSTYPE:{kind};\n#CHARTNAME:{keys}K Hard;\n#DESCRIPTION:;\n#DIFFICULTY:Challenge;\n#METER:12;\n#SCROLLS:0=1,21.333333=2,32=1;\n#NOTES:\n"
    );
    let row = |time: f64| {
        let section = BPMS
            .iter()
            .rposition(|(start, _)| time + 0.01 >= *start)
            .unwrap();
        let (start, bpm) = BPMS[section];
        let rows = section as f64 * 64.0 + (time - start) / (15_000.0 / bpm);
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let row = rows.round() as usize;
        assert!((rows - rows.round()).abs() < 1e-6);
        row
    };
    let mut rows = vec![vec!['0'; columns]; 17 * 16];
    for (time, length, column, kind) in notes {
        let column = usize::from(*column);
        rows[row(*time)][column] = match (kind, *length > 0.0) {
            ('m', _) => 'M',
            ('r', _) => '4',
            (_, true) => '2',
            _ => '1',
        };
        if *length > 0.0 {
            rows[row(time + length)][column] = '3';
        }
    }
    for (i, cells) in rows.iter().enumerate() {
        if i > 0 && i % 16 == 0 {
            out += ",\n";
        }
        out.extend(cells);
        out.push('\n');
    }
    out + ";\n"
}

pub fn one(name: &str, text: &str) -> Map {
    let mut result = read(name, text.as_bytes());
    assert!(result.skipped.is_empty(), "{:?}\n{text}", result.skipped);
    assert_eq!(result.maps.len(), 1);
    result.maps.remove(0)
}

pub fn request(target: Game, maps: &[Map]) -> Request {
    let song = maps[0].summary();
    let charts: Vec<_> = maps
        .iter()
        .enumerate()
        .map(|(id, map)| {
            let map = map.summary();
            serde_json::json!({
                "id": id, "name": map.name, "creator": map.creator, "audio": map.audio,
                "background": map.background, "banner": map.banner,
            })
        })
        .collect();
    serde_json::from_value(serde_json::json!({
        "target": target, "charts": charts,
        "title": song.title, "titleOriginal": song.title_original,
        "artist": song.artist, "artistOriginal": song.artist_original,
    }))
    .unwrap()
}

pub fn extension(game: Game) -> &'static str {
    match game {
        Game::Osu => "x.osu",
        Game::Quaver => "x.qua",
        Game::Etterna => "x.ssc",
        Game::Malody => "x.mc",
    }
}

pub fn convert(map: &Map, target: Game) -> (Map, WriteResult) {
    let maps = [map.clone()];
    let result = write(&maps, &request(target, &maps)).unwrap();
    assert_eq!(result.files.len(), 1);
    (one(extension(target), &result.files[0].text), result)
}

/// `(start, end, column, kind)` in ms, sorted.
pub fn notes(map: &Map) -> Vec<(f64, f64, u8, char)> {
    let mut notes: Vec<_> = map
        .chart
        .notes
        .iter()
        .map(|note| {
            let kind = match note.note_type {
                rox::NoteType::Tap => 'n',
                rox::NoteType::Hold { .. } => 'h',
                rox::NoteType::Burst { .. } => 'r',
                rox::NoteType::Mine => 'm',
            };
            (
                note.time_us as f64 / 1e3,
                note.end_time_us() as f64 / 1e3,
                note.column,
                kind,
            )
        })
        .collect();
    notes.sort_by(|a, b| a.2.cmp(&b.2).then(a.0.total_cmp(&b.0)));
    notes
}

pub fn expected(song: &[N], target: Game) -> Vec<(f64, f64, u8, char)> {
    let mut notes: Vec<_> = song
        .iter()
        .filter(|(_, _, _, kind)| *kind != 'm' || !matches!(target, Game::Osu | Game::Malody))
        .map(|(time, length, column, kind)| {
            let kind = match kind {
                'r' if target == Game::Etterna => 'r',
                'm' => 'm',
                _ if *length > 0.0 => 'h',
                _ => 'n',
            };
            (*time, time + length, *column, kind)
        })
        .collect();
    notes.sort_by(|a, b| a.2.cmp(&b.2).then(a.0.total_cmp(&b.0)));
    notes
}

pub fn assert_same(got: &[(f64, f64, u8, char)], want: &[(f64, f64, u8, char)], limit: f64) {
    assert_eq!(got.len(), want.len());
    for (got, want) in got.iter().zip(want) {
        assert_eq!((got.2, got.3), (want.2, want.3), "{got:?} {want:?}");
        let error = (got.0 - want.0).abs().max((got.1 - want.1).abs());
        assert!(error <= limit, "{error} ms: {got:?} {want:?}");
    }
}

/// The scroll velocity in force at a time, times the BPM there: what the player sees.
pub fn speed(map: &Map, ms: f64) -> f64 {
    let mut bpm = map
        .chart
        .timing_points
        .iter()
        .find_map(rox::TimingPoint::bpm_value)
        .map_or(0.0, f64::from);
    let mut sv = 1.0;
    for tp in &map.chart.timing_points {
        if tp.time_us() as f64 / 1e3 <= ms {
            bpm = tp.bpm_value().map_or(bpm, f64::from);
            sv = tp.scroll_speed().map_or(sv, f64::from);
        }
    }
    bpm * sv
}

/// A small generator (xorshift), so that a failure can be repeated from its seed.
pub struct Random(pub u64);

impl Random {
    pub fn below(&mut self, limit: u64) -> u32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        u32::try_from(self.0 % limit).unwrap()
    }
}

/// A chart that no grid was made for, and its slowest BPM as Etterna gets it.
pub fn random_osu(seed: u64) -> (String, f64) {
    let mut random = Random(seed * 0x9E37_79B9);
    let keys = if random.below(2) == 0 { 4_u8 } else { 7 };
    let mut text = osu(keys, &[]);
    // BPM points at odd times, as short as 40 ms, from 30 to 1200 BPM.
    let (mut points, mut time) = (String::new(), 0);
    let mut slowest = f64::MAX;
    for _ in 0..=random.below(40) {
        let bpm = 30.0 + f64::from(random.below(11_700)) / 10.0;
        slowest = slowest.min(match bpm {
            ..60.0 => bpm * 2.0,
            60.0..=1000.0 => bpm,
            _ => bpm / 2.0,
        });
        let _ = writeln!(points, "{time},{},4,1,0,60,1,0", 60_000.0 / bpm);
        time += 40 + random.below(4000);
    }
    text = text.replace("9000,-50,4,1,0,60,0,0\r\n", "");
    let start = text.find("[TimingPoints]\r\n").unwrap() + "[TimingPoints]\r\n".len();
    let end = text.find("[HitObjects]").unwrap();
    text.replace_range(start..end, &points);
    let mut at = [0_u32; 7];
    for _ in 0..200 {
        let column = random.below(u64::from(keys));
        let x = (512 * column + 256) / u32::from(keys);
        let time = &mut at[column as usize];
        // Far enough apart for the coarsest grid, so that nothing has to move.
        *time += 60 + random.below(700);
        if random.below(4) == 0 {
            let end = *time + 60 + random.below(500);
            let _ = writeln!(text, "{x},192,{time},128,0,{end}:0:0:0:0:");
            *time = end;
        } else {
            let _ = writeln!(text, "{x},192,{time},1,0,0:0:0:0:");
        }
    }
    (text, slowest)
}
