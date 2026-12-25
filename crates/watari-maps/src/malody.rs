//! Malody maps (`.mc`), which are JSON. Every place in them is a beat, `[whole, part, parts]`.
//! The song is a note of its own, of type 1, and its `offset` puts beat 0 at `-offset` ms.
use std::collections::{BTreeMap, HashMap, HashSet};

use rox::model::{Hitsound, Note, RoxChart, TimingPoint};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::model::{Game, Item, Level, Map, count};
use crate::read::{dropped, some};

type Beat = [f64; 3];

#[derive(Deserialize)]
struct File {
    meta: Meta,
    time: Option<Vec<Bpm>>,
    effect: Option<Vec<Effect>>,
    note: Option<Vec<Entry>>,
}

#[derive(Deserialize)]
struct Meta {
    creator: Option<String>,
    background: Option<String>,
    version: Option<String>,
    preview: Option<f64>,
    mode: Option<i64>,
    #[serde(default)]
    song: Song,
    #[serde(default)]
    mode_ext: ModeExt,
}

#[derive(Default, Deserialize)]
struct Song {
    title: Option<String>,
    titleorg: Option<String>,
    artist: Option<String>,
    artistorg: Option<String>,
}

#[derive(Default, Deserialize)]
struct ModeExt {
    column: Option<i64>,
}

#[derive(Deserialize)]
struct Bpm {
    beat: Option<Beat>,
    bpm: Option<f64>,
}

#[derive(Deserialize)]
struct Effect {
    beat: Option<Beat>,
    scroll: Option<f64>,
    sign: Option<f64>,
}

/// A note, or with a type a sound that plays on its own.
#[derive(Deserialize)]
struct Entry {
    beat: Option<Beat>,
    endbeat: Option<Beat>,
    column: Option<i64>,
    #[serde(rename = "type", default)]
    kind: i64,
    sound: Option<String>,
    vol: Option<f64>,
    offset: Option<f64>,
}

/// From here to the next one the BPM is the same.
struct Section {
    beat: f64,
    ms: f64,
    bpm: f64,
}

const MODES: [&str; 10] = [
    "Key", "Step", "DJ", "Catch", "Pad", "Taiko", "Ring", "Slide", "Live", "Cube",
];

pub(crate) fn read_mc(data: &[u8]) -> Result<Map, String> {
    let data = data.strip_prefix(b"\xef\xbb\xbf").unwrap_or(data);
    let file: File = serde_json::from_slice(data)
        .map_err(|e| format!("This is not a readable Malody map: {e}"))?;
    let meta = file.meta;
    let mode = meta.mode.unwrap_or(0);
    if mode != 0 {
        let name = usize::try_from(mode).ok().and_then(|mode| MODES.get(mode));
        let name = name.map_or_else(|| mode.to_string(), ToString::to_string);
        return Err(format!(
            "This is a Malody map for the mode {name}. Only maps for the mode Key can be converted."
        ));
    }
    let keys = meta
        .mode_ext
        .column
        .ok_or("The map does not say how many keys it has.")?;
    let mut chart = RoxChart::new(u8::try_from(keys).unwrap_or(u8::MAX));
    let mut losses = Vec::new();

    let entries = file.note.unwrap_or_default();
    let named = |entry: &Entry| {
        entry
            .sound
            .as_deref()
            .is_some_and(|sound| !sound.is_empty())
    };
    let song = entries
        .iter()
        .position(|entry| entry.kind == 1 && named(entry))
        .or_else(|| entries.iter().position(|entry| entry.kind == 1));
    let start = song.and_then(|at| entries[at].offset).map_or(0.0, |ms| -ms);
    let sections = sections(file.time.unwrap_or_default(), start, &mut losses)?;
    add_timing(
        &mut chart,
        &sections,
        file.effect.unwrap_or_default(),
        &mut losses,
    );
    add_notes(&mut chart, &sections, &entries, song, &mut losses);

    // A map can have only one of the two titles.
    let titles = |latin: Option<String>, original: Option<String>| {
        let latin = latin.as_deref().and_then(some);
        let original = original.as_deref().and_then(some);
        let either = latin.clone().or(original.clone()).unwrap_or_default();
        (
            latin.unwrap_or_else(|| either.clone()),
            original.unwrap_or(either),
        )
    };
    let (title, title_original) = titles(meta.song.title, meta.song.titleorg);
    let (artist, artist_original) = titles(meta.song.artist, meta.song.artistorg);
    let details = &mut chart.metadata;
    details.title = title.into();
    details.artist = artist.into();
    details.creator = meta.creator.unwrap_or_default().into();
    details.difficulty_name = meta.version.unwrap_or_default().into();
    details.audio_file = song
        .and_then(|at| entries[at].sound.clone())
        .unwrap_or_default()
        .into();
    details.background_file = meta.background.as_deref().and_then(some).map(Into::into);
    Ok(Map {
        game: Game::Malody,
        title_original,
        artist_original,
        banner: None,
        preview_us: meta.preview.and_then(us).filter(|time| *time > 0),
        hit_sounds: BTreeMap::new(),
        losses,
        chart,
    })
}

fn beats([whole, part, parts]: Beat) -> Option<f64> {
    let beat = whole + part / parts;
    beat.is_finite().then_some(beat)
}

/// None for what no song is long enough for.
fn us(ms: f64) -> Option<i64> {
    #[allow(clippy::cast_possible_truncation)] // in range
    (ms.abs() <= f64::from(i32::MAX)).then(|| (ms * 1000.0).round() as i64)
}

fn sections(points: Vec<Bpm>, start: f64, losses: &mut Vec<Item>) -> Result<Vec<Section>, String> {
    let before = points.len();
    let mut points: Vec<(f64, f64)> = points
        .into_iter()
        .filter_map(|point| Some((beats(point.beat?)?, point.bpm?)))
        .filter(|(_, bpm)| *bpm > 0.0)
        .collect();
    let lost = before - points.len();
    if lost > 0 {
        losses.push(dropped(
            count(lost, "BPM change"),
            "They have no place in the map or no BPM above 0.",
        ));
    }
    points.sort_by(|a, b| a.0.total_cmp(&b.0));
    let &(_, first) = points
        .first()
        .ok_or("The map has no BPM, so its notes have no time.")?;
    let (mut ms, mut place, mut tempo) = (start, 0.0, first);
    Ok(points
        .into_iter()
        .map(|(beat, bpm)| {
            ms += (beat - place) * 60_000.0 / tempo;
            (place, tempo) = (beat, bpm);
            Section { beat, ms, bpm }
        })
        .collect())
}

fn time_us(sections: &[Section], beat: f64) -> Option<i64> {
    let after = sections.partition_point(|section| section.beat <= beat);
    let section = &sections[after.saturating_sub(1)];
    us(section.ms + (beat - section.beat) * 60_000.0 / section.bpm)
}

/// The BPM points with their time signature, and the scroll velocities. A velocity holds until the next
/// one, as in the model.
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // a float cast saturates
fn add_timing(
    chart: &mut RoxChart,
    sections: &[Section],
    effects: Vec<Effect>,
    losses: &mut Vec<Item>,
) {
    let (mut signs, mut unknown, mut scrolls) = (Vec::new(), 0, 0);
    for effect in effects {
        let beat = effect.beat.and_then(beats);
        let place = beat.and_then(|beat| Some((beat, time_us(sections, beat)?)));
        let sign = effect.sign.filter(|sign| *sign >= 1.0);
        let Some((beat, time)) = place.filter(|_| sign.is_some() || effect.scroll.is_some()) else {
            unknown += 1;
            continue;
        };
        signs.extend(sign.map(|sign| (beat, sign as u8)));
        if let Some(scroll) = effect.scroll {
            scrolls += 1;
            chart
                .timing_points
                .push(TimingPoint::sv(time, scroll as f32));
        }
    }
    signs.sort_by(|a, b| a.0.total_cmp(&b.0));
    for section in sections {
        let after = signs.partition_point(|(beat, _)| *beat <= section.beat);
        if let Some(time_us) = us(section.ms) {
            chart.timing_points.push(TimingPoint::Bpm {
                time_us,
                bpm: section.bpm as f32,
                signature: after.checked_sub(1).map_or(4, |at| signs[at].1),
            });
        }
    }
    // The BPM first where both are at the same time.
    chart
        .timing_points
        .sort_by_key(|point| (point.time_us(), point.is_sv()));
    let mut signature = 4;
    let moved = signs
        .iter()
        .filter(|(beat, sign)| {
            let changes = std::mem::replace(&mut signature, *sign) != *sign;
            changes
                && sections
                    .binary_search_by(|s| s.beat.total_cmp(beat))
                    .is_err()
        })
        .count();
    if moved > 0 {
        losses.push(Item::new(
            Level::Approximated,
            count(moved, "time signature"),
            "Only written where the BPM changes too, so it starts at the next change or is lost.",
        ));
    }
    if scrolls > 0 {
        losses.push(Item::new(
            Level::Approximated,
            "Scroll velocity",
            "Copied as Malody has it. How it looks was not compared with Malody itself.",
        ));
    }
    if unknown > 0 {
        losses.push(dropped(
            count(unknown, "effect"),
            "Only scroll velocities and time signatures are converted.",
        ));
    }
}

fn add_notes(
    chart: &mut RoxChart,
    sections: &[Section],
    entries: &[Entry],
    song: Option<usize>,
    losses: &mut Vec<Item>,
) {
    let mut sounds = HashMap::new();
    let (mut lost, mut alone) = (0, 0);
    for (at, entry) in entries.iter().enumerate() {
        if entry.kind != 0 {
            alone += usize::from(Some(at) != song);
            continue;
        }
        let time = |beat: Option<Beat>| time_us(sections, beats(beat?)?);
        let (Some(start), Some(end)) = (time(entry.beat), time(entry.endbeat.or(entry.beat)))
        else {
            lost += 1;
            continue;
        };
        // No column of a chart. `clean` counts and removes it.
        let column = entry.column.and_then(|column| u8::try_from(column).ok());
        let column = column.unwrap_or(u8::MAX);
        let mut note = match entry.endbeat {
            Some(_) => Note::hold(start, end - start, column),
            None => Note::tap(start, column),
        };
        if let Some(sound) = entry.sound.as_deref().filter(|sound| !sound.is_empty()) {
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // clamped
            let volume = entry.vol.unwrap_or(100.0).clamp(1.0, 100.0) as u8;
            let known = sounds.get(&(sound, volume)).copied();
            note.hitsound_index = known.or_else(|| {
                let index = u16::try_from(chart.hitsounds.len()).ok()?;
                chart.hitsounds.push(Hitsound::with_volume(sound, volume));
                sounds.insert((sound, volume), index);
                Some(index)
            });
        }
        chart.notes.push(note);
    }
    if lost > 0 {
        losses.push(dropped(
            count(lost, "note"),
            "They have no readable place in the map.",
        ));
    }
    if alone > 0 {
        losses.push(dropped(
            count(alone, "sound"),
            "Sounds that are not tied to a note are not converted.",
        ));
    }
}

/// Whole beats, and a part of the next one.
type Fraction = [i64; 3];

#[derive(Serialize)]
struct WrittenBpm {
    beat: Fraction,
    bpm: f32,
}

#[derive(Serialize)]
struct WrittenEffect {
    beat: Fraction,
    #[serde(skip_serializing_if = "Option::is_none")]
    scroll: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sign: Option<u8>,
}

#[derive(Serialize)]
struct WrittenNote<'a> {
    beat: Fraction,
    #[serde(skip_serializing_if = "Option::is_none")]
    endbeat: Option<Fraction>,
    column: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    sound: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    vol: Option<u8>,
}

/// What a chart does not say itself.
pub(crate) struct Details<'a> {
    pub title_original: &'a str,
    pub artist_original: &'a str,
    pub preview_us: Option<i64>,
}

pub(crate) struct Output {
    pub text: String,
    /// The most a note is off, in ms.
    pub error_ms: f64,
    /// Beat 0 is whole measures before the first BPM point.
    pub moved: bool,
    /// Holds too short for a beat of their own.
    pub short: usize,
}

/// The parts of a beat that maps are made of, the plain ones first.
const SNAPS: [f64; 11] = [1.0, 2.0, 3.0, 4.0, 6.0, 8.0, 12.0, 16.0, 24.0, 32.0, 48.0];
/// osu! and Quaver store whole milliseconds, cut or rounded.
const SNAP_MS: f64 = 1.0;

fn value(beat: Fraction) -> f64 {
    beat[0] as f64 + beat[1] as f64 / beat[2] as f64
}

fn fraction(beat: f64, parts: f64) -> Fraction {
    #[allow(clippy::cast_possible_truncation)] // a float cast saturates
    let (count, parts) = ((beat * parts).round() as i64, parts as i64);
    match count.rem_euclid(parts) {
        0 => [count / parts, 0, 1],
        part => [count.div_euclid(parts), part, parts],
    }
}

fn snapped(beat: f64, beat_ms: f64) -> Option<Fraction> {
    SNAPS
        .iter()
        .map(|parts| fraction(beat, *parts))
        .find(|found| (value(*found) - beat).abs() * beat_ms <= SNAP_MS)
}

/// Within half a millisecond, for what is on no snap.
fn unsnapped(beat: f64, beat_ms: f64) -> Fraction {
    fraction(beat, beat_ms.ceil().max(1920.0))
}

/// A BPM as it is written, and where the map has it.
struct Tempo {
    beat: Fraction,
    beat_ms: f64,
    written_ms: f64,
    ms: f64,
}

impl Tempo {
    fn beat_at(&self, ms: f64) -> f64 {
        value(self.beat) + (ms - self.written_ms) / self.beat_ms
    }

    fn ms_at(&self, beat: Fraction) -> f64 {
        self.written_ms + (value(beat) - value(self.beat)) * self.beat_ms
    }

    /// Counted from where the BPM is written, so that errors do not add up. A note can also be on a
    /// snap counted from where the map has the BPM, if that is off the beat itself.
    fn snapped(&self, ms: f64) -> Option<Fraction> {
        snapped(self.beat_at(ms), self.beat_ms)
            .or_else(|| snapped(self.beat_at(ms - self.ms + self.written_ms), self.beat_ms))
            .filter(|beat| value(*beat) >= value(self.beat))
    }

    fn unsnapped(&self, ms: f64) -> Fraction {
        let beat = unsnapped(self.beat_at(ms), self.beat_ms);
        if value(beat) < value(self.beat) {
            self.beat
        } else {
            beat
        }
    }

    fn place(&self, ms: f64) -> Fraction {
        self.snapped(ms).unwrap_or_else(|| self.unsnapped(ms))
    }
}

fn tempo_at(tempos: &[Tempo], ms: f64) -> &Tempo {
    let after = tempos.partition_point(|tempo| tempo.ms <= ms);
    &tempos[after.saturating_sub(1)]
}

/// The BPM changes (ms, BPM, time signature) on their beats, with the first one at `start`, and the
/// scroll velocities and time signatures.
fn place_timing(
    chart: &RoxChart,
    bpms: &[(f64, f32, u8)],
    start: f64,
) -> (Vec<WrittenBpm>, Vec<WrittenEffect>, Vec<Tempo>) {
    let mut time: Vec<WrittenBpm> = Vec::new();
    let mut effect: Vec<WrittenEffect> = Vec::new();
    let mut tempos: Vec<Tempo> = Vec::new();
    let mut sign = 4;
    for (index, &(at, bpm, signature)) in bpms.iter().enumerate() {
        let at = if index == 0 { start } else { at };
        let (beat, written_ms) = tempos.last().map_or(([0, 0, 1], start), |last| {
            let beat = last.place(at);
            (beat, last.ms_at(beat))
        });
        if tempos.last().is_some_and(|last| last.beat == beat) {
            tempos.pop();
            time.pop();
        }
        tempos.push(Tempo {
            beat,
            beat_ms: 60_000.0 / f64::from(bpm),
            written_ms,
            ms: at,
        });
        time.push(WrittenBpm { beat, bpm });
        if signature != sign {
            sign = signature;
            effect.push(WrittenEffect {
                beat,
                scroll: None,
                sign: Some(sign),
            });
        }
    }
    for point in &chart.timing_points {
        if let TimingPoint::Sv {
            time_us,
            scroll_speed,
        } = point
        {
            let at = (*time_us as f64 / 1000.0).max(start);
            let beat = tempo_at(&tempos, at).place(at);
            // Of several at one place the last counts.
            if effect
                .last()
                .is_some_and(|last| last.scroll.is_some() && last.beat == beat)
            {
                effect.pop();
            }
            effect.push(WrittenEffect {
                beat,
                scroll: Some(*scroll_speed),
                sign: None,
            });
        }
    }
    effect.sort_by(|a, b| value(a.beat).total_cmp(&value(b.beat)));
    (time, effect, tempos)
}

pub(crate) fn write_mc(chart: &RoxChart, details: &Details) -> Result<Output, String> {
    let ms = |us: i64| us as f64 / 1000.0;
    let bpms: Vec<(f64, f32, u8)> = chart
        .timing_points
        .iter()
        .filter_map(|point| match point {
            TimingPoint::Bpm {
                time_us,
                bpm,
                signature,
            } => Some((ms(*time_us), *bpm, (*signature).max(1))),
            TimingPoint::Sv { .. } => None,
        })
        .collect();
    let &(first_ms, first_bpm, first_sign) = bpms.first().ok_or("The map has no BPM.")?;

    // In Malody's own maps beat 0 is never after the start of the song. Whole measures keep the
    // beats where they were.
    let earliest = chart.notes.iter().map(|note| ms(note.time_us));
    let earliest = earliest.fold(0.0, f64::min);
    let measure = 60_000.0 / f64::from(first_bpm) * f64::from(first_sign);
    let measures = ((first_ms - earliest) / measure).ceil().max(0.0);
    let start = first_ms - measures * measure;
    #[allow(clippy::cast_possible_truncation)] // a float cast saturates
    let offset = (-start).round() as i64;

    let (time, effect, tempos) = place_timing(chart, &bpms, start);
    let (mut error_ms, mut short) = (0.0_f64, 0);
    let mut taken = HashSet::new();
    let mut note = Vec::new();
    // What the rounding of the offset does to every note.
    let shift = -(offset as f64) - start;
    for from in &chart.notes {
        let (at, until) = (ms(from.time_us), ms(from.end_time_us()));
        let tempo = tempo_at(&tempos, at);
        let snapped = tempo.snapped(at);
        let beat = snapped
            .filter(|beat| !taken.contains(&(from.column, *beat)))
            .unwrap_or_else(|| tempo.unsnapped(at));
        taken.insert((from.column, beat));
        let mut error = (tempo.ms_at(beat) + shift - at).abs();
        let mut endbeat = None;
        if from.duration_us() > 0 {
            let tempo = tempo_at(&tempos, until);
            endbeat = [tempo.place(until), tempo.unsnapped(until)]
                .into_iter()
                .find(|end| value(*end) > value(beat));
            match endbeat {
                Some(end) => error = error.max((tempo.ms_at(end) + shift - until).abs()),
                None => short += 1,
            }
        }
        error_ms = error_ms.max(error);
        let sound = from
            .hitsound_index
            .and_then(|index| chart.hitsounds.get(usize::from(index)));
        note.push(WrittenNote {
            beat,
            endbeat,
            column: from.column,
            sound: sound.map(|sound| sound.file.as_str()),
            vol: sound.map(|sound| sound.volume.unwrap_or(100)),
        });
    }

    let meta = &chart.metadata;
    let mut song = json!({ "title": meta.title, "artist": meta.artist, "id": 0 });
    if details.title_original != meta.title {
        song["titleorg"] = json!(details.title_original);
    }
    if details.artist_original != meta.artist {
        song["artistorg"] = json!(details.artist_original);
    }
    let mut note = json!(note);
    if let Some(note) = note.as_array_mut() {
        note.push(json!({
            "beat": [0, 0, 1], "type": 1, "sound": meta.audio_file, "vol": 100, "offset": offset,
        }));
    }
    let file = json!({
        "meta": {
            "$ver": 0,
            "creator": meta.creator,
            "background": meta.background_file.as_deref().unwrap_or(""),
            "version": meta.difficulty_name,
            "preview": details.preview_us.unwrap_or(0) / 1000,
            "id": 0,
            "mode": 0,
            "time": 0,
            "song": song,
            "mode_ext": { "column": chart.key_count, "bar_begin": 0 },
        },
        "time": rounded(&time)?,
        "effect": rounded(&effect)?,
        "note": note,
        "extra": { "test": { "divide": 4, "speed": 100, "save": 0, "lock": 0, "edit_mode": 0 } },
    });
    Ok(Output {
        text: file.to_string(),
        error_ms,
        moved: measures > 0.0,
        short,
    })
}

/// `json!` makes `f64` of every `f32`, and `0.1` would become `0.10000000149011612`.
fn rounded(list: &impl Serialize) -> Result<serde_json::Value, String> {
    let text = serde_json::to_string(list).map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}
