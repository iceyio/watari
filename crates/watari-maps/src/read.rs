use std::collections::{BTreeMap, BTreeSet};

use rox::formats::sm::types::{SmChart, SmFile};
use rox::formats::{osu, qua, sm};
use rox::model::{NoteType, RoxChart, TimingPoint};
use serde::Serialize;

use crate::malody::read_mc;
use crate::model::{Game, Item, Level, Map, count};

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

pub(crate) const ON_TOP: &str = "On top of another note of the same column.";

pub(crate) fn dropped(what: impl Into<String>, why: &str) -> Item {
    Item::new(Level::Dropped, what, why)
}

/// Repairs what would make a chart invalid in some game, and says so.
#[allow(clippy::float_cmp)] // a clamped value that is the same needed no clamping
fn clean(map: &mut Map) {
    let keys = map.chart.key_count;
    let mut seen = BTreeSet::new();
    let before = map.chart.notes.len();
    map.chart.notes.sort_by_key(|note| note.time_us);
    map.chart.notes.retain(|note| note.column < keys);
    let outside = before - map.chart.notes.len();
    map.chart
        .notes
        .retain(|note| seen.insert((note.time_us, note.column)));
    let double = before - outside - map.chart.notes.len();
    let mut short = 0;
    for note in &mut map.chart.notes {
        if let NoteType::Hold { duration_us } | NoteType::Burst { duration_us } = note.note_type
            && duration_us <= 0
        {
            note.note_type = NoteType::Tap;
            short += 1;
        }
    }
    let points = &mut map.chart.timing_points;
    points.retain(|tp| match tp {
        TimingPoint::Bpm { bpm, .. } => bpm.is_finite() && *bpm > 0.0,
        TimingPoint::Sv { scroll_speed, .. } => scroll_speed.is_finite(),
    });
    let mut clamped = 0;
    for tp in points.iter_mut() {
        if let TimingPoint::Bpm { bpm, .. } = tp {
            // osu! itself reads beats from 6 ms to 60 s.
            let limited = bpm.clamp(1.0, 10_000.0);
            clamped += usize::from(limited != *bpm);
            *bpm = limited;
        }
    }
    let losses = &mut map.losses;
    if outside > 0 {
        losses.push(dropped(
            count(outside, "note"),
            "Outside the columns of the chart.",
        ));
    }
    if double > 0 {
        losses.push(dropped(count(double, "note"), ON_TOP));
    }
    if short > 0 {
        losses.push(Item::new(
            Level::Approximated,
            count(short, "hold"),
            "Without a length, so written as a normal note.",
        ));
    }
    if clamped > 0 {
        losses.push(Item::new(
            Level::Approximated,
            count(clamped, "BPM change"),
            "Limited to 1 to 10000 BPM, as osu! does.",
        ));
    }
    if !map.chart.timing_points.iter().any(TimingPoint::is_bpm) {
        let start = map.chart.notes.first().map_or(0, |note| note.time_us);
        map.chart
            .timing_points
            .insert(0, TimingPoint::bpm(start, 60.0));
        map.chart.timing_points.sort_by_key(TimingPoint::time_us);
        losses.push(Item::new(
            Level::Approximated,
            "BPM",
            "The chart has none. 60 BPM was added, the default of osu!.",
        ));
    }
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
    let shift = if (1..5).contains(&map.format_version) {
        24_000
    } else {
        0
    };
    let hit_sounds = map
        .hit_objects
        .iter()
        .filter(|ho| ho.hit_sound & 0b1110 != 0)
        .map(|ho| {
            let time = i64::from(ho.time) * 1000 + shift;
            ((time, ho.column(chart.key_count)), ho.hit_sound & 0b1110)
        })
        .collect();
    let mut losses = osu_event_losses(&text);
    if map.timing_points.iter().any(|tp| tp.sample_index > 0) {
        losses.push(dropped(
            "Custom hit sound sets",
            "Only osu! picks sounds by number.",
        ));
    }
    if map.timing_points.iter().any(|tp| tp.effects & 1 != 0) {
        losses.push(dropped("Kiai time", "Only osu! has it."));
    }
    losses.push(dropped(
        format!(
            "Judgement settings (OD {}, HP {})",
            map.difficulty.overall_difficulty, map.difficulty.hp_drain_rate
        ),
        "The other games set these for the player, not for the map.",
    ));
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
        banner: None,
        preview_us: (preview >= 0).then(|| i64::from(preview) * 1000 + shift),
        hit_sounds,
        losses,
        chart,
    })
}

/// What `[Events]` holds besides the background.
fn osu_event_losses(text: &str) -> Vec<Item> {
    let (mut video, mut storyboard, mut samples, mut breaks) = (0, 0, 0, 0);
    let events = text
        .lines()
        .skip_while(|line| line.trim() != "[Events]")
        .skip(1)
        .take_while(|line| !line.starts_with('['));
    for line in events.filter(|line| !line.starts_with([' ', '_', '/'])) {
        match line.split(',').next().unwrap_or("").trim() {
            "1" | "Video" => video += 1,
            "2" | "Break" => breaks += 1,
            "4" | "Sprite" | "5" | "Sample" | "6" | "Animation" => {
                if line.starts_with(['5']) || line.starts_with("Sample") {
                    samples += 1;
                } else {
                    storyboard += 1;
                }
            }
            _ => {}
        }
    }
    let mut losses = Vec::new();
    if video > 0 {
        losses.push(dropped("Video", "Watari does not convert videos."));
    }
    if storyboard > 0 {
        losses.push(dropped(
            count(storyboard, "storyboard element"),
            "Only osu! has storyboards.",
        ));
    }
    if samples > 0 {
        losses.push(dropped(
            count(samples, "storyboard sound"),
            "Sounds that are not tied to a note are not converted, so a keysounded map can miss some.",
        ));
    }
    if breaks > 0 {
        losses.push(dropped(
            count(breaks, "break"),
            "The other games find breaks on their own.",
        ));
    }
    losses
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
            #[allow(clippy::cast_possible_truncation)] // a float to int cast saturates
            let time = (ho.start_time * 1000.0).round() as i64;
            ((time, ho.lane.saturating_sub(1)), ho.hit_sound.0 & 0b1110)
        })
        .collect();
    let mut losses = Vec::new();
    let grouped = map
        .hit_objects
        .iter()
        .filter(|ho| {
            ho.timing_group
                .as_deref()
                .is_some_and(|group| !group.starts_with('$'))
        })
        .count();
    if grouped > 0 {
        losses.push(Item::new(
            Level::Approximated,
            format!("Scroll speed of {}", count(grouped, "note")),
            "They are in a timing group. Only Quaver can scroll notes apart, so they follow the main scroll velocity.",
        ));
    }
    if map.has_scratch_key {
        losses.push(Item::new(
            Level::Approximated,
            "Scratch lane",
            "The other games have no such lane. It is written as a normal column, the last one.",
        ));
    }
    if !map.scroll_speed_factors.is_empty() {
        losses.push(dropped(
            count(map.scroll_speed_factors.len(), "scroll speed factor"),
            "The other games have no equal of it.",
        ));
    }
    if !map.sound_effects.is_empty() {
        losses.push(dropped(
            count(map.sound_effects.len(), "sound effect"),
            "Sounds that are not tied to a note are not converted.",
        ));
    }
    let extra: usize = map
        .hit_objects
        .iter()
        .map(|ho| ho.key_sounds.len().saturating_sub(1))
        .sum();
    if extra > 0 {
        losses.push(dropped(
            count(extra, "keysound"),
            "Only the first sound of a note is kept.",
        ));
    }
    let same = |text: &str| text.to_string();
    Ok(Map {
        game: Game::Quaver,
        title_original: same(&map.title),
        artist_original: same(&map.artist),
        banner: map.banner_file.as_deref().and_then(some),
        preview_us: (map.preview_time > 0).then(|| i64::from(map.preview_time) * 1000),
        hit_sounds,
        losses,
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
    let lost = &source.left_out;
    let mut losses = Vec::new();
    if lost.lifts > 0 {
        losses.push(Item::new(
            Level::Approximated,
            count(lost.lifts, "lift"),
            "Only Etterna has them. Written as normal notes.",
        ));
    }
    for (n, what, why) in [
        (
            lost.fakes,
            "fake note",
            "They are not played in Etterna and would be elsewhere.",
        ),
        (
            lost.warped,
            "note",
            "Inside a warp, where Etterna does not play them either.",
        ),
        (
            lost.keysounds,
            "automatic keysound",
            "The other games have no equal of it.",
        ),
        (
            lost.open_holds,
            "hold",
            "They have no end in the file, or another note before it.",
        ),
    ] {
        if n > 0 {
            losses.push(dropped(count(n, what), why));
        }
    }
    if lost.speeds {
        losses.push(dropped(
            "Scroll speed changes (#SPEEDS)",
            "The other games have no equal of it.",
        ));
    }
    #[allow(clippy::cast_possible_truncation)] // a float to int cast saturates
    let preview = (meta.sample_start * 1_000_000.0) as i64;
    Map {
        game: Game::Etterna,
        title_original: subtitled(&meta.title),
        artist_original: meta.artist.clone(),
        banner: some(&meta.banner),
        preview_us: (preview > 0).then_some(preview),
        hit_sounds: BTreeMap::new(),
        losses,
        chart,
    }
}
