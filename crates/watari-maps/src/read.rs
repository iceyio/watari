use std::collections::{BTreeMap, BTreeSet};

use rox::formats::sm::types::{SmChart, SmFile};
use rox::formats::{osu, qua, sm};
use rox::model::{Note, NoteType, RoxChart, TimingPoint};
use serde::Serialize;

use crate::malody::read_mc;
use crate::model::{Game, Map};
use crate::samples;

/// A chart that can not be converted, and why.
#[derive(Debug, Clone, Serialize)]
pub struct Skipped {
    pub name: String,
    pub reason: String,
}

#[derive(Debug, Default)]
pub struct ReadResult {
    pub maps: Vec<Map>,
    pub skipped: Vec<Skipped>,
}

/// Every chart of a map file. Never fails as a whole: what can not be used is in `skipped`.
pub fn read(name: &str, data: &[u8]) -> ReadResult {
    let extension = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let mut result = ReadResult::default();
    let mut skip = |name: &str, reason: String| {
        result.skipped.push(Skipped {
            name: name.to_string(),
            reason,
        });
    };
    let charts = match extension.as_str() {
        "osu" => read_osu(data).map(|map| vec![map]),
        "qua" => read_qua(data).map(|map| vec![map]),
        "sm" => sm::parser::parse(data)
            .map_err(|e| e.to_string())
            .map(|f| read_sm(&f, &mut skip)),
        "ssc" => sm::ssc_parser::parse(data)
            .map_err(|e| e.to_string())
            .map(|f| read_sm(&f, &mut skip)),
        "mc" => read_mc(data).map(|map| vec![map]),
        _ => Err("not a .osu, .qua, .sm, .ssc or .mc file".to_string()),
    };
    match charts {
        Err(reason) => skip(name, reason),
        Ok(charts) => {
            for mut map in charts {
                clean(&mut map);
                let label = map.chart.metadata.difficulty_name.to_string();
                let label = if label.is_empty() { name } else { &label };
                match map.chart.key_count {
                    1..=10 if map.chart.notes.is_empty() => {
                        skip(label, "The chart has no notes.".to_string());
                    }
                    1..=10 => result.maps.push(map),
                    keys => skip(
                        label,
                        format!("{keys}K charts are not supported, only 1K to 10K."),
                    ),
                }
            }
        }
    }
    result
}

/// Repairs what would make a chart invalid in some game.
fn clean(map: &mut Map) {
    let keys = map.chart.key_count;
    map.chart.notes.sort_by_key(|note| note.time_us);
    map.chart.notes.retain(|note| note.column < keys);
    one_per_place(&mut map.chart.notes, |note| (note.time_us, note.column));
    for note in &mut map.chart.notes {
        if let NoteType::Hold { duration_us } | NoteType::Burst { duration_us } = note.note_type
            && duration_us <= 0
        {
            note.note_type = NoteType::Tap;
        }
    }
    let points = &mut map.chart.timing_points;
    points.retain(|tp| match tp {
        TimingPoint::Bpm { bpm, .. } => bpm.is_finite() && *bpm > 0.0,
        TimingPoint::Sv { scroll_speed, .. } => scroll_speed.is_finite(),
    });
    for tp in points.iter_mut() {
        if let TimingPoint::Bpm { bpm, .. } = tp {
            // osu! itself reads beats from 6 ms to 60 s.
            *bpm = bpm.clamp(1.0, 10_000.0);
        }
    }
    if !map.chart.timing_points.iter().any(TimingPoint::is_bpm) {
        let start = map.chart.notes.first().map_or(0, |note| note.time_us);
        map.chart
            .timing_points
            .insert(0, TimingPoint::bpm(start, 60.0));
        map.chart.timing_points.sort_by_key(TimingPoint::time_us);
    }
}

/// Leaves one note at each place: the first hold there, or else the first note.
pub(crate) fn one_per_place<P: Ord>(notes: &mut Vec<Note>, place: impl Fn(&Note) -> P) {
    let is_hold = |note: &Note| note.duration_us() > 0;
    let held: BTreeSet<P> = notes
        .iter()
        .filter(|note| is_hold(note))
        .map(&place)
        .collect();
    let mut seen = BTreeSet::new();
    notes.retain(|note| {
        let here = place(note);
        (is_hold(note) || !held.contains(&here)) && seen.insert(here)
    });
}

pub(crate) fn some(text: &str) -> Option<String> {
    (!text.trim().is_empty()).then(|| text.to_string())
}

fn read_osu(data: &[u8]) -> Result<Map, String> {
    let text = String::from_utf8_lossy(data);
    if !text
        .trim_start_matches('\u{feff}')
        .trim_start()
        .starts_with("osu file format")
    {
        return Err("This is not an osu! map: its first line is missing.".to_string());
    }
    let map = osu::parser::parse(text.as_bytes()).map_err(|e| e.to_string())?;
    match map.general.mode {
        3 => {}
        0 => {
            return Err(
                "This is an osu! standard map. Only osu!mania maps can be converted.".into(),
            );
        }
        1 => return Err("This is an osu!taiko map. Only osu!mania maps can be converted.".into()),
        2 => return Err("This is an osu!catch map. Only osu!mania maps can be converted.".into()),
        mode => {
            return Err(format!(
                "Unknown osu! mode {mode}. Only osu!mania maps can be converted."
            ));
        }
    }
    let mut chart = osu::decoder::from_beatmap(&map);
    chart.metadata.title = map.metadata.title.as_str().into();
    chart.metadata.artist = map.metadata.artist.as_str().into();
    // They are in `samples`.
    chart.hitsounds.clear();
    for note in &mut chart.notes {
        note.hitsound_index = None;
    }
    let shift = if (1..5).contains(&map.format_version) {
        24_000
    } else {
        0
    };
    let hit_sounds = map
        .hit_objects
        .iter()
        .filter(|ho| ho.hit_sound & 0b1110 != 0)
        // Native osu!mania beatmaps do not layer the normal hit sound under whistle, finish or clap.
        .map(|ho| {
            let time = i64::from(ho.time) * 1000 + shift;
            ((time, ho.column(chart.key_count)), ho.hit_sound & 0b1111)
        })
        .collect();
    let original = |unicode: &Option<String>, plain: &str| {
        unicode
            .as_deref()
            .and_then(some)
            .unwrap_or_else(|| plain.to_string())
    };
    let preview = map.general.preview_time;
    Ok(Map {
        game: Game::Osu,
        title_original: original(&map.metadata.title_unicode, &map.metadata.title),
        artist_original: original(&map.metadata.artist_unicode, &map.metadata.artist),
        subtitle: String::new(),
        banner: None,
        preview_us: (preview >= 0).then(|| i64::from(preview) * 1000 + shift),
        audio_lead_in_ms: map.general.audio_lead_in.max(0),
        od: Some(map.difficulty.overall_difficulty),
        hp: Some(map.difficulty.hp_drain_rate),
        hit_sounds,
        samples: samples::of(&map, shift, chart.key_count),
        chart,
    })
}

fn read_qua(data: &[u8]) -> Result<Map, String> {
    let text = String::from_utf8_lossy(data);
    let map = qua::parser::parse(text.trim_start_matches('\u{feff}').as_bytes())
        .map_err(|e| format!("This is not a readable Quaver map: {e}"))?;
    let chart = qua::decoder::from_qua(&map);
    let hit_sounds = map
        .hit_objects
        .iter()
        .filter(|ho| ho.hit_sound.0 & 0b1110 != 0)
        .map(|ho| {
            let time = qua::decoder::us(ho.start_time);
            ((time, ho.lane.saturating_sub(1)), ho.hit_sound.0 & 0b1111)
        })
        .collect();
    let same = |text: &str| text.to_string();
    Ok(Map {
        game: Game::Quaver,
        title_original: same(&map.title),
        artist_original: same(&map.artist),
        subtitle: String::new(),
        banner: map.banner_file.as_deref().and_then(some),
        preview_us: (map.preview_time > 0).then(|| i64::from(map.preview_time) * 1000),
        audio_lead_in_ms: 0,
        od: None,
        hp: None,
        hit_sounds,
        samples: BTreeMap::new(),
        chart,
    })
}

fn read_sm(file: &SmFile, skip: &mut impl FnMut(&str, String)) -> Vec<Map> {
    for reason in &file.skipped {
        let (chart, reason) = reason.split_once(": ").unwrap_or(("chart", reason));
        skip(chart, reason.to_string());
    }
    file.charts
        .iter()
        .map(|chart| sm_map(file, chart))
        .collect()
}

fn sm_map(file: &SmFile, source: &SmChart) -> Map {
    let mut chart: RoxChart = sm::decoder::from_chart(file, source);
    let meta = &file.metadata;
    let name = [&source.chart_name, &source.description, &source.difficulty]
        .into_iter()
        .find(|name| !name.trim().is_empty());
    chart.metadata.difficulty_name = name.map_or("", String::as_str).into();
    // A meter is not an overall difficulty.
    chart.metadata.difficulty_value = None;
    let subtitled = |title: &str| {
        if meta.subtitle.is_empty() {
            title.to_string()
        } else {
            format!("{title} {}", meta.subtitle)
        }
    };
    let latin = |translit: &str, original: &str| {
        if translit.is_empty() {
            original.to_string()
        } else {
            translit.to_string()
        }
    };
    chart.metadata.title = subtitled(&latin(&meta.title_translit, &meta.title)).into();
    chart.metadata.artist = latin(&meta.artist_translit, &meta.artist).into();
    let preview = chart.metadata.preview_time_us;
    Map {
        game: Game::Etterna,
        title_original: subtitled(&meta.title),
        artist_original: meta.artist.clone(),
        subtitle: meta.subtitle.clone(),
        banner: some(&meta.banner),
        preview_us: (preview > 0).then_some(preview),
        audio_lead_in_ms: 0,
        od: None,
        hp: None,
        hit_sounds: BTreeMap::new(),
        samples: BTreeMap::new(),
        chart,
    }
}
