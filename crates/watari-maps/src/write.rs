use std::collections::{BTreeMap, BTreeSet, HashMap};

use rox::formats::osu::encoder::{to_beatmap, write_beatmap};
use rox::formats::qua::encoder::{to_qua, write_qua};
use rox::formats::qua::types::{QuaAudioSample, QuaHitSounds, QuaKeySound};
use rox::formats::sm::layout::Layout;
use rox::formats::sm::writer::{Song, Steps, write_ssc};
use rox::model::{Hitsound, RoxChart, TimingPoint};
use serde::{Deserialize, Deserializer, Serialize};

use crate::malody::{Details, extend_first_bpm as extend_malody_bpm, write_mc};
use crate::model::{Game, Map};
use crate::read::{one_per_place, some};

/// How scroll velocity changes are written.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SvMode {
    #[default]
    Sv,
    Const,
}

/// Which hit sounds and keysounds are kept in the output.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SoundMode {
    #[default]
    Both,
    Hitsounds,
    Keysounds,
    None,
}

impl SoundMode {
    fn keep_hitsounds(self) -> bool {
        matches!(self, Self::Both | Self::Hitsounds)
    }

    fn keep_keysounds(self) -> bool {
        matches!(self, Self::Both | Self::Keysounds)
    }
}

/// Deserialises a tri-state field: omitted is `None`, explicit `null` is `Some(None)`, value is `Some(Some(v))`.
#[allow(clippy::option_option)]
fn some_option<'de, T: Deserialize<'de>, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(deserializer).map(Some)
}

/// Charts of one song to write for a game, with the edits of the user.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub target: Game,
    pub charts: Vec<ChartRequest>,
    /// In Latin letters.
    pub title: String,
    pub title_original: String,
    pub artist: String,
    pub artist_original: String,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub tags: Option<String>,
    #[serde(default)]
    pub genre: Option<String>,
    #[serde(default)]
    pub subtitle: Option<String>,
    /// Song-level preview point in ms. `None` keeps each map's own, `Some(None)` clears it.
    #[allow(clippy::option_option)]
    #[serde(default, deserialize_with = "some_option")]
    pub preview_ms: Option<Option<i32>>,
    /// Audio lead-in for osu! in ms.
    #[serde(default)]
    pub audio_lead_in_ms: i32,
    #[serde(default)]
    pub sv_mode: SvMode,
    #[serde(default)]
    pub sound_mode: SoundMode,
    /// Added to every time. Positive makes the notes later.
    #[serde(default)]
    pub offset_ms: i32,
    /// Judgement settings for osu!, which the other games do not have.
    #[serde(default = "eight")]
    pub od: f32,
    #[serde(default = "eight")]
    pub hp: f32,
}

const fn eight() -> f32 {
    8.0
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartRequest {
    pub id: usize,
    pub name: String,
    pub creator: String,
    /// Media under the names they have in the output; `None` when missing.
    pub audio: Option<String>,
    pub background: Option<String>,
    pub banner: Option<String>,
    /// The keysound files that exist, by the name the map gives them.
    #[serde(default)]
    pub sounds: BTreeMap<String, String>,
    /// Per-difficulty overrides.
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub tags: Option<String>,
    #[serde(default)]
    pub genre: Option<String>,
    #[serde(default)]
    pub od: Option<f32>,
    #[serde(default)]
    pub hp: Option<f32>,
    #[serde(default)]
    pub offset_ms: Option<i32>,
    #[allow(clippy::option_option)]
    #[serde(default, deserialize_with = "some_option")]
    pub preview_ms: Option<Option<i32>>,
}

/// A map file of the output.
#[derive(Debug, Clone, Serialize)]
pub struct Written {
    pub text: String,
    /// The difficulty name, empty for a file that holds all of them.
    pub name: String,
    pub creator: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct WriteResult {
    pub files: Vec<Written>,
}

/// A chart ready to be written with edits applied.
struct Job<'a> {
    map: &'a Map,
    request: &'a ChartRequest,
    chart: RoxChart,
    name: String,
    offset_us: i64,
}

impl Job<'_> {
    fn preview_us(&self, request: &Request) -> Option<i64> {
        if let Some(override_ms) = self.request.preview_ms {
            return override_ms
                .filter(|&ms| ms >= 0)
                .map(|ms| i64::from(ms) * 1000);
        }
        if let Some(song_ms) = request.preview_ms {
            return song_ms.filter(|&ms| ms >= 0).map(|ms| i64::from(ms) * 1000);
        }
        // The offset moves the notes against the audio, and this is a place in the audio.
        self.map.preview_us
    }
}

pub fn write(maps: &[Map], request: &Request) -> Result<WriteResult, String> {
    let names = unique(request.charts.iter().map(|chart| chart.name.trim()));
    let mut jobs = Vec::new();
    for (chart, name) in request.charts.iter().zip(names) {
        let map = maps.get(chart.id).ok_or("unknown chart")?;
        if map.game == request.target {
            return Err("The map is already for this game.".to_string());
        }
        jobs.push(job(map, chart, name, request));
    }
    if jobs.is_empty() {
        return Err("No difficulty is selected.".to_string());
    }
    let files = match request.target {
        Game::Osu => jobs.iter().map(|job| Ok(write_osu(job, request))).collect(),
        Game::Quaver => jobs
            .iter()
            .map(|job| write_quaver(job, request))
            .collect::<Result<Vec<_>, _>>(),
        Game::Etterna => write_etterna(&mut jobs, request).map(|file| vec![file]),
        Game::Malody => jobs
            .iter_mut()
            .map(|job| write_malody(job, request))
            .collect::<Result<Vec<_>, _>>(),
    }?;
    Ok(WriteResult { files })
}

/// Names that differ from each other, as the games and the file system need them to.
fn unique<'a>(names: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut used = BTreeSet::new();
    names
        .map(|name| {
            let name = if name.is_empty() { "Normal" } else { name };
            let mut candidate = name.to_string();
            let mut number = 2;
            while !used.insert(candidate.to_lowercase()) {
                candidate = format!("{name} ({number})");
                number += 1;
            }
            candidate
        })
        .collect()
}

fn job<'a>(map: &'a Map, chart: &'a ChartRequest, name: String, request: &Request) -> Job<'a> {
    let offset_us = i64::from(chart.offset_ms.unwrap_or(request.offset_ms)) * 1000;
    let mut rox = map.chart.clone();
    for note in &mut rox.notes {
        note.time_us = note.time_us.saturating_add(offset_us);
    }
    for tp in &mut rox.timing_points {
        let (TimingPoint::Bpm { time_us, .. } | TimingPoint::Sv { time_us, .. }) = tp;
        *time_us = time_us.saturating_add(offset_us);
    }
    // The others have whole milliseconds or hardly more. Etterna has rows, and moves a note to the next.
    if request.target != Game::Etterna {
        one_per_place(&mut rox.notes, |note| {
            let ms = note.time_us.saturating_add(500).div_euclid(1000);
            (ms, note.column, note.is_mine())
        });
    }
    if request.target == Game::Etterna {
        rox.extend_first_bpm();
    } else if request.target == Game::Malody && request.sv_mode == SvMode::Const {
        extend_malody_bpm(&mut rox);
    }
    if request.sv_mode == SvMode::Const {
        flatten_sv(&mut rox);
    }
    let meta = &mut rox.metadata;
    meta.title = request.title.as_str().into();
    meta.artist = request.artist.as_str().into();
    if let Some(source) = chart.source.as_ref().or(request.source.as_ref()) {
        meta.source = some(source).map(Into::into);
    }
    if let Some(tags) = chart.tags.as_ref().or(request.tags.as_ref()) {
        meta.tags = tags.split_whitespace().map(Into::into).collect();
    }
    if let Some(genre) = chart.genre.as_ref().or(request.genre.as_ref()) {
        meta.genre = some(genre).map(Into::into);
    }
    meta.creator = chart.creator.as_str().into();
    meta.difficulty_name = name.as_str().into();
    meta.audio_file = chart.audio.as_deref().unwrap_or("").into();
    meta.background_file = chart.background.as_deref().map(Into::into);
    meta.chart_id = None;
    meta.chartset_id = None;
    meta.difficulty_value = None;
    let keep_keysounds = request.sound_mode.keep_keysounds();
    if keep_keysounds {
        connect_sounds(&mut rox, &chart.sounds);
    } else {
        rox.hitsounds.clear();
        for note in &mut rox.notes {
            note.hitsound_index = None;
        }
    }
    let mut job = Job {
        map,
        request: chart,
        chart: rox,
        name,
        offset_us,
    };
    if keep_keysounds && request.target == Game::Malody {
        one_sample_each(&mut job);
    }
    job
}

/// Replaces scroll velocity changes with ones that cancel BPM changes, so notes scroll at one speed.
fn flatten_sv(chart: &mut RoxChart) {
    let base = common_bpm(chart);
    let earliest_note = chart
        .notes
        .iter()
        .map(|note| note.time_us)
        .min()
        .unwrap_or(0);
    let mut bpms: Vec<TimingPoint> = chart
        .timing_points
        .iter()
        .filter(|tp| tp.is_bpm())
        .cloned()
        .collect();
    bpms.sort_by_key(TimingPoint::time_us);
    let mut flattened = Vec::with_capacity(bpms.len() * 2);
    let mut current_sv = 1.0_f32;
    for (index, tp) in bpms.into_iter().enumerate() {
        let Some(bpm) = tp.bpm_value() else {
            continue;
        };
        let time_us = tp.time_us();
        let sv = if (bpm - base).abs() < 1e-4 {
            1.0
        } else {
            base / bpm
        };
        if index == 0 {
            let sv_time = time_us.min(earliest_note).min(0);
            if sv_time < time_us {
                if (sv - current_sv).abs() > 1e-6 {
                    flattened.push(TimingPoint::sv(sv_time, sv));
                    current_sv = sv;
                }
                flattened.push(tp);
                continue;
            }
        }
        flattened.push(tp);
        if (sv - current_sv).abs() > 1e-6 {
            flattened.push(TimingPoint::sv(time_us, sv));
            current_sv = sv;
        }
    }
    chart.timing_points = flattened;
}

/// The BPM that lasts longest up to the last note; the first seen breaks ties.
fn common_bpm(chart: &RoxChart) -> f32 {
    let end = chart
        .notes
        .iter()
        .map(rox::Note::end_time_us)
        .max()
        .unwrap_or(0);
    let mut points: Vec<(i64, f32)> = chart
        .timing_points
        .iter()
        .filter_map(|tp| {
            let bpm = tp.bpm_value()?;
            (bpm.is_finite() && bpm > 0.0).then_some((tp.time_us(), bpm))
        })
        .collect();
    points.sort_by_key(|point| point.0);
    let mut lengths: HashMap<u32, (usize, f32, i64)> = HashMap::new();
    for (index, &(time, bpm)) in points.iter().enumerate() {
        let start = if index == 0 { 0 } else { time };
        let next = points.get(index + 1).map_or(end, |point| point.0.min(end));
        let length = next.saturating_sub(start).max(0);
        let entry = lengths.entry(bpm.to_bits()).or_insert((index, bpm, 0));
        entry.2 = entry.2.saturating_add(length);
    }
    lengths
        .values()
        .max_by_key(|&&(first, _, length)| (length, core::cmp::Reverse(first)))
        .map_or(120.0, |&(_, bpm, _)| bpm)
}

/// Gives keysounds the names of their files in the output and removes those without one.
fn connect_sounds(chart: &mut RoxChart, files: &BTreeMap<String, String>) {
    let mut kept = Vec::new();
    let indices: Vec<Option<u16>> = chart
        .hitsounds
        .iter()
        .map(|sound| {
            let file = files.get(sound.file.as_str())?;
            kept.push(Hitsound {
                file: file.as_str().into(),
                ..sound.clone()
            });
            u16::try_from(kept.len() - 1).ok()
        })
        .collect();
    for note in &mut chart.notes {
        if let Some(index) = note.hitsound_index {
            note.hitsound_index = indices.get(usize::from(index)).copied().flatten();
        }
    }
    chart.hitsounds = kept;
}

/// The sounds of a note that an osu! map brings along, with the hit sound that each of them replaces.
fn samples(job: &Job, time_us: i64, column: u8) -> Vec<(u8, Hitsound)> {
    let found = job
        .map
        .samples
        .get(&(time_us.saturating_sub(job.offset_us), column));
    found
        .into_iter()
        .flatten()
        .filter_map(|(bit, sound)| {
            let file = job.request.sounds.get(sound.file.as_str())?.as_str().into();
            Some((
                *bit,
                Hitsound {
                    file,
                    ..sound.clone()
                },
            ))
        })
        .collect()
}

/// Notes of Malody have one sound.
fn one_sample_each(job: &mut Job) {
    let mut known = BTreeMap::new();
    for i in 0..job.chart.notes.len() {
        let note = &job.chart.notes[i];
        let Some((_, sound)) = samples(job, note.time_us, note.column).into_iter().next() else {
            continue;
        };
        let sounds = &mut job.chart.hitsounds;
        let index = known
            .entry((sound.file.clone(), sound.volume))
            .or_insert_with(|| {
                sounds.push(sound);
                sounds.len() - 1
            });
        job.chart.notes[i].hitsound_index = u16::try_from(*index).ok();
    }
}

/// The hit sound flags of a note in the source map.
fn flags(job: &Job, time_us: i64, column: u8) -> u8 {
    job.map
        .hit_sounds
        .get(&(time_us.saturating_sub(job.offset_us), column))
        .copied()
        .unwrap_or(0)
}

fn write_osu(job: &Job, request: &Request) -> Written {
    let od = job.request.od.unwrap_or(request.od).clamp(0.0, 10.0);
    let hp = job.request.hp.unwrap_or(request.hp).clamp(0.0, 10.0);
    let mut beatmap = to_beatmap(&job.chart);
    beatmap.difficulty.overall_difficulty = od;
    beatmap.difficulty.hp_drain_rate = hp;
    beatmap.general.audio_lead_in = request.audio_lead_in_ms.max(0);
    beatmap.metadata.title_unicode = Some(request.title_original.clone());
    beatmap.metadata.artist_unicode = Some(request.artist_original.clone());
    beatmap.general.preview_time = job
        .preview_us(request)
        .and_then(|time| i32::try_from(time / 1000).ok())
        .unwrap_or(-1);
    // `to_beatmap` leaves the mines out and keeps the order of the rest.
    let keep_hitsounds = request.sound_mode.keep_hitsounds();
    let notes = job.chart.notes.iter().filter(|note| !note.is_mine());
    for (object, note) in beatmap.hit_objects.iter_mut().zip(notes) {
        object.hit_sound = if keep_hitsounds {
            flags(job, note.time_us, note.column)
        } else {
            0
        };
    }
    Written {
        text: write_beatmap(&beatmap),
        name: job.name.clone(),
        creator: job.request.creator.clone(),
    }
}

fn write_quaver(job: &Job, request: &Request) -> Result<Written, String> {
    let mut map = to_qua(&job.chart).map_err(|e| e.to_string())?;
    map.banner_file.clone_from(&job.request.banner);
    map.preview_time = job
        .preview_us(request)
        .and_then(|time| i32::try_from(time / 1000).ok())
        .unwrap_or(0);
    if request.sv_mode == SvMode::Const {
        map.bpm_does_not_affect_sv = true;
        map.initial_scroll_velocity = 1.0;
        map.slider_velocities.clear();
    }
    let keep_hitsounds = request.sound_mode.keep_hitsounds();
    let keep_keysounds = request.sound_mode.keep_keysounds();
    let mut known = BTreeMap::new();
    for (object, note) in map.hit_objects.iter_mut().zip(&job.chart.notes) {
        let mut flags = if keep_hitsounds {
            flags(job, note.time_us, note.column)
        } else {
            0
        };
        if keep_keysounds {
            for (bit, sound) in samples(job, note.time_us, note.column) {
                // The skin would play it too. It always plays the normal one if nothing else is left.
                flags &= !bit;
                let files = &mut map.custom_audio_samples;
                let sample = *known.entry(sound.file.clone()).or_insert_with(|| {
                    let path = sound.file.to_string();
                    files.push(QuaAudioSample { path });
                    files.len()
                });
                let volume = sound.volume.unwrap_or(100).into();
                object.key_sounds.push(QuaKeySound { sample, volume });
            }
        }
        object.hit_sound = QuaHitSounds(flags);
    }
    let text = write_qua(&map).map_err(|e| e.to_string())?;
    Ok(Written {
        text: String::from_utf8(text).map_err(|e| e.to_string())?,
        name: job.name.clone(),
        creator: job.request.creator.clone(),
    })
}

fn write_malody(job: &mut Job, request: &Request) -> Result<Written, String> {
    job.chart.notes.retain(|note| !note.is_mine());
    let text = write_mc(
        &job.chart,
        &Details {
            title_original: &request.title_original,
            artist_original: &request.artist_original,
            preview_us: job.preview_us(request),
        },
    )?;
    Ok(Written {
        text,
        name: job.name.clone(),
        creator: job.request.creator.clone(),
    })
}

/// Difficulty slots, hardest last. Etterna moves charts that share a slot to Edit by itself, but
/// in the order of the file.
const SLOTS: [&str; 5] = ["Beginner", "Easy", "Medium", "Hard", "Challenge"];

/// A slot for every chart: the hardest (most notes per second) of a key count is Challenge, the
/// next Hard and so on; those beyond five are Edit.
fn slots(jobs: &[Job]) -> Vec<&'static str> {
    let densities: Vec<f64> = jobs
        .iter()
        .map(|job| {
            let notes = &job.map.chart.notes;
            let start = notes.iter().map(|note| note.time_us).min().unwrap_or(0);
            let end = notes.iter().map(rox::Note::end_time_us).max().unwrap_or(0);
            let length_ms = end.saturating_sub(start) / 1000;
            notes.len() as f64 / length_ms.max(1000) as f64
        })
        .collect();
    jobs.iter()
        .enumerate()
        .map(|(index, job)| {
            let own = densities[index];
            let harder = jobs
                .iter()
                .enumerate()
                .filter(|(_, other)| other.chart.key_count == job.chart.key_count)
                .filter(|(i, _)| {
                    let other = densities[*i];
                    other > own || ((other - own).abs() < f64::EPSILON && *i > index)
                })
                .count();
            SLOTS.iter().rev().nth(harder).copied().unwrap_or("Edit")
        })
        .collect()
}

fn write_etterna(jobs: &mut [Job], request: &Request) -> Result<Written, String> {
    let slots = slots(jobs);
    let music = jobs[0].request.audio.clone().unwrap_or_default();
    let background = jobs.iter().find_map(|job| job.request.background.clone());
    let banner = jobs.iter().find_map(|job| job.request.banner.clone());
    let preview = jobs.iter().find_map(|job| job.preview_us(request));
    let mut steps = Vec::new();
    for (job, slot) in jobs.iter_mut().zip(&slots) {
        let layout = Layout::new(&job.chart).map_err(|e| format!("{}: {e}", job.name))?;
        let audio = job.request.audio.clone().unwrap_or_default();
        steps.push(Steps {
            key_count: job.chart.key_count,
            layout,
            difficulty: (*slot).to_string(),
            meter: 1,
            name: job.name.clone(),
            credit: job.request.creator.clone(),
            music: (audio != music).then_some(audio),
        });
    }
    let translit = |latin: &str, original: &str| {
        if latin == original {
            String::new()
        } else {
            latin.to_string()
        }
    };
    let song = Song {
        title: request.title_original.clone(),
        subtitle: request
            .subtitle
            .as_deref()
            .unwrap_or(&jobs[0].map.subtitle)
            .to_string(),
        artist: request.artist_original.clone(),
        title_translit: translit(&request.title, &request.title_original),
        artist_translit: translit(&request.artist, &request.artist_original),
        genre: jobs[0]
            .chart
            .metadata
            .genre
            .as_deref()
            .unwrap_or("")
            .to_string(),
        credit: jobs[0].request.creator.clone(),
        banner: banner.unwrap_or_default(),
        background: background.unwrap_or_default(),
        music,
        sample_start_us: preview,
        // Without a length Etterna takes 25 s, and ignores a start closer than that to the end.
        sample_length_us: 12_000_000,
    };
    Ok(Written {
        text: write_ssc(&song, &steps).map_err(|e| e.to_string())?,
        name: String::new(),
        creator: jobs[0].request.creator.clone(),
    })
}
