use std::collections::{BTreeMap, BTreeSet};

use rox::formats::osu::encoder::{to_beatmap, write_beatmap};
use rox::formats::qua::encoder::{to_qua, write_qua};
use rox::formats::qua::types::QuaHitSounds;
use rox::formats::sm::layout::{Layout, TOLERANCE_US};
use rox::formats::sm::writer::{Song, Steps, write_ssc};
use rox::model::{Hitsound, NoteType, RoxChart, TimingPoint};
use serde::{Deserialize, Serialize};

use crate::malody::{Details, write_mc};
use crate::model::{Game, Item, Level, Map, count};
use crate::read::{ON_TOP, dropped};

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
    pub report: Vec<Item>,
}

/// A chart ready to be written: edits applied, its report begun.
struct Job<'a> {
    map: &'a Map,
    request: &'a ChartRequest,
    chart: RoxChart,
    name: String,
    offset_us: i64,
    items: Vec<Item>,
}

impl Job<'_> {
    fn say(&mut self, level: Level, what: impl Into<String>, why: impl Into<String>) {
        self.items.push(Item::new(level, what, why));
    }

    fn preview_us(&self) -> Option<i64> {
        self.map
            .preview_us
            .map(|time| (time + self.offset_us).max(0))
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
    let mut song_items = Vec::new();
    let files = match request.target {
        Game::Osu => jobs
            .iter_mut()
            .map(|job| Ok(write_osu(job, request)))
            .collect(),
        Game::Quaver => jobs
            .iter_mut()
            .map(write_quaver)
            .collect::<Result<Vec<_>, _>>(),
        Game::Etterna => write_etterna(&mut jobs, request, &mut song_items).map(|file| vec![file]),
        Game::Malody => jobs
            .iter_mut()
            .map(|job| write_malody(job, request))
            .collect::<Result<Vec<_>, _>>(),
    }?;
    if request.target == Game::Quaver
        && (request.title != request.title_original || request.artist != request.artist_original)
    {
        song_items.push(Item::new(
            Level::Dropped,
            format!("Original title: {} - {}", request.artist_original, request.title_original),
            "Quaver maps have one title and one artist. The romanised ones are used, as Quaver's own importer does.",
        ));
    }
    let mut report = song_items;
    for job in jobs {
        let id = Some(job.request.id);
        report.extend(job.items.into_iter().map(|item| Item { chart: id, ..item }));
    }
    Ok(WriteResult { files, report })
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
    let offset_us = i64::from(request.offset_ms) * 1000;
    let mut rox = map.chart.clone();
    for note in &mut rox.notes {
        note.time_us += offset_us;
    }
    for tp in &mut rox.timing_points {
        let (TimingPoint::Bpm { time_us, .. } | TimingPoint::Sv { time_us, .. }) = tp;
        *time_us += offset_us;
    }
    // The others have whole milliseconds or hardly more. Etterna has rows, and moves a note to the next.
    let mut seen = BTreeSet::new();
    let before = rox.notes.len();
    if request.target != Game::Etterna {
        rox.notes.retain(|note| {
            let ms = (note.time_us + 500).div_euclid(1000);
            seen.insert((ms, note.column, note.is_mine()))
        });
    }
    let double = before - rox.notes.len();
    let early = rox
        .notes
        .iter()
        .filter(|note| note.time_us < 0 && note.time_us >= offset_us)
        .count();
    let meta = &mut rox.metadata;
    meta.title = request.title.as_str().into();
    meta.artist = request.artist.as_str().into();
    meta.creator = chart.creator.as_str().into();
    meta.difficulty_name = name.as_str().into();
    meta.audio_file = chart.audio.as_deref().unwrap_or("").into();
    meta.background_file = chart.background.as_deref().map(Into::into);
    meta.chart_id = None;
    meta.chartset_id = None;
    meta.difficulty_value = None;
    let mut items = vec![Item::new(Level::Converted, contents(&rox), "")];
    items.extend(map.losses.iter().cloned());
    if double > 0 {
        items.push(dropped(count(double, "note"), ON_TOP));
    }
    if early > 0 {
        items.push(Item::new(
            Level::Approximated,
            format!("{} before the music", count(early, "note")),
            format!(
                "The offset of {} ms moves them to before 0:00, where there is no music yet.",
                request.offset_ms
            ),
        ));
    }
    let lost = connect_sounds(&mut rox, &chart.sounds);
    if lost > 0 {
        items.push(Item::new(
            Level::Dropped,
            format!("Keysounds of {}", count(lost, "note")),
            "Their files are missing.",
        ));
    }
    if name != chart.name.trim() {
        items.push(Item::new(
            Level::Approximated,
            format!("Difficulty name: {name}"),
            "Changed because another difficulty has the same name.",
        ));
    }
    Job {
        map,
        request: chart,
        chart: rox,
        name,
        offset_us,
        items,
    }
}

/// Gives keysounds the names of their files in the output and removes those without one. Returns
/// how many notes lose theirs.
fn connect_sounds(chart: &mut RoxChart, files: &BTreeMap<String, String>) -> usize {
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
    let mut lost = 0;
    for note in &mut chart.notes {
        if let Some(index) = note.hitsound_index {
            note.hitsound_index = indices.get(usize::from(index)).copied().flatten();
            lost += usize::from(note.hitsound_index.is_none());
        }
    }
    chart.hitsounds = kept;
    lost
}

/// `312 notes, 40 holds, 2 BPM changes`.
fn contents(chart: &RoxChart) -> String {
    let notes = |kind: fn(&NoteType) -> bool| {
        chart
            .notes
            .iter()
            .filter(|note| kind(&note.note_type))
            .count()
    };
    [
        (notes(|kind| matches!(kind, NoteType::Tap)), "note"),
        (notes(|kind| matches!(kind, NoteType::Hold { .. })), "hold"),
        (notes(|kind| matches!(kind, NoteType::Burst { .. })), "roll"),
        (notes(|kind| matches!(kind, NoteType::Mine)), "mine"),
        (
            chart.timing_points.iter().filter(|tp| tp.is_bpm()).count(),
            "BPM point",
        ),
        (
            chart.timing_points.iter().filter(|tp| tp.is_sv()).count(),
            "scroll velocity",
        ),
    ]
    .iter()
    .filter(|(n, _)| *n > 0)
    .map(|(n, what)| match *what {
        "scroll velocity" if *n > 1 => format!("{n} scroll velocities"),
        what => count(*n, what),
    })
    .collect::<Vec<_>>()
    .join(", ")
}

/// The hit sound flags of a note in the source map.
fn flags(job: &Job, time_us: i64, column: u8) -> u8 {
    job.map
        .hit_sounds
        .get(&(time_us - job.offset_us, column))
        .copied()
        .unwrap_or(0)
}

fn report_rolls(job: &mut Job) {
    let rolls = job.map.rolls();
    if rolls > 0 {
        job.say(
            Level::Approximated,
            count(rolls, "roll"),
            "Only Etterna has rolls. Written as holds of the same length.",
        );
    }
}

fn write_osu(job: &mut Job, request: &Request) -> Written {
    report_rolls(job);
    let mines = job.map.mines();
    if mines > 0 {
        job.say(
            Level::Dropped,
            count(mines, "mine"),
            "osu!mania has no mines.",
        );
    }
    let beyond = job
        .chart
        .timing_points
        .iter()
        .filter_map(TimingPoint::scroll_speed)
        .filter(|sv| !(0.01..=10.0).contains(sv))
        .count();
    if beyond > 0 {
        job.say(
            Level::Approximated,
            if beyond == 1 {
                "1 scroll velocity".into()
            } else {
                format!("{beyond} scroll velocities")
            },
            "osu! only has 0.01 to 10, so they were limited to that.",
        );
    }
    let (od, hp) = (request.od.clamp(0.0, 10.0), request.hp.clamp(0.0, 10.0));
    job.say(
        Level::Approximated,
        format!("Judgement settings: OD {od}, HP {hp}"),
        "Maps of the other games have none, so these are the ones chosen in Watari.",
    );
    let mut beatmap = to_beatmap(&job.chart);
    beatmap.difficulty.overall_difficulty = od;
    beatmap.difficulty.hp_drain_rate = hp;
    beatmap.metadata.title_unicode = Some(request.title_original.clone());
    beatmap.metadata.artist_unicode = Some(request.artist_original.clone());
    beatmap.general.preview_time = job
        .preview_us()
        .and_then(|time| i32::try_from(time / 1000).ok())
        .unwrap_or(-1);
    // `to_beatmap` leaves the mines out and keeps the order of the rest.
    let notes = job.chart.notes.iter().filter(|note| !note.is_mine());
    for (object, note) in beatmap.hit_objects.iter_mut().zip(notes) {
        object.hit_sound = flags(job, note.time_us, note.column);
    }
    Written {
        text: write_beatmap(&beatmap),
        name: job.name.clone(),
        creator: job.request.creator.clone(),
    }
}

fn write_quaver(job: &mut Job) -> Result<Written, String> {
    report_rolls(job);
    let mut map = to_qua(&job.chart).map_err(|e| e.to_string())?;
    map.banner_file.clone_from(&job.request.banner);
    map.preview_time = job
        .preview_us()
        .and_then(|time| i32::try_from(time / 1000).ok())
        .unwrap_or(0);
    for (object, note) in map.hit_objects.iter_mut().zip(&job.chart.notes) {
        object.hit_sound = QuaHitSounds(flags(job, note.time_us, note.column));
    }
    let text = write_qua(&map).map_err(|e| e.to_string())?;
    Ok(Written {
        text: String::from_utf8(text).map_err(|e| e.to_string())?,
        name: job.name.clone(),
        creator: job.request.creator.clone(),
    })
}

fn write_malody(job: &mut Job, request: &Request) -> Result<Written, String> {
    report_rolls(job);
    let mines = job.map.mines();
    if mines > 0 {
        job.say(
            Level::Dropped,
            count(mines, "mine"),
            "Malody has no mines in its mode Key.",
        );
        job.chart.notes.retain(|note| !note.is_mine());
    }
    report_hit_sounds(job, "Malody only has sounds from files.");
    let output = write_mc(
        &job.chart,
        &Details {
            title_original: &request.title_original,
            artist_original: &request.artist_original,
            preview_us: job.preview_us(),
        },
    )?;
    if output.moved {
        job.say(
            Level::Converted,
            "First BPM point",
            "Moved back by whole measures, because the beats of Malody start with the music. They stay where they were.",
        );
    }
    if output.error_ms >= 0.05 {
        job.say(
            Level::Approximated,
            format!("Note times, by up to {:.1} ms", output.error_ms),
            "Malody counts in beats. Notes next to a common snap are put onto it.",
        );
    }
    if output.short > 0 {
        job.say(
            Level::Approximated,
            count(output.short, "hold"),
            "Shorter than a millisecond, so written as a normal note.",
        );
    }
    Ok(Written {
        text: output.text,
        name: job.name.clone(),
        creator: job.request.creator.clone(),
    })
}

fn report_hit_sounds(job: &mut Job, why: &str) {
    let sounds = job.map.hit_sounds.len();
    if sounds > 0 {
        job.say(
            Level::Dropped,
            format!("Hit sounds of {}", count(sounds, "note")),
            why,
        );
    }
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
            let length_ms = (end - start) / 1000;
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

fn write_etterna(
    jobs: &mut [Job],
    request: &Request,
    song_items: &mut Vec<Item>,
) -> Result<Written, String> {
    let slots = slots(jobs);
    let music = jobs[0].request.audio.clone().unwrap_or_default();
    let background = jobs.iter().find_map(|job| job.request.background.clone());
    let banner = jobs.iter().find_map(|job| job.request.banner.clone());
    let preview = jobs.iter().find_map(Job::preview_us);
    let mut steps = Vec::new();
    for (job, slot) in jobs.iter_mut().zip(&slots) {
        let sounds = job
            .chart
            .notes
            .iter()
            .filter(|note| note.hitsound_index.is_some())
            .count();
        if sounds > 0 {
            job.say(
                Level::Dropped,
                format!("Keysounds of {}", count(sounds, "note")),
                "Etterna can not play a sound per note from a map like this.",
            );
        }
        report_hit_sounds(job, "Etterna has no hit sounds in maps.");
        if job.request.background.is_some() && job.request.background != background {
            job.say(
                Level::Dropped,
                "Background of this difficulty",
                "An Etterna song has one background for all its difficulties.",
            );
        }
        if job.request.banner.is_some() && job.request.banner != banner {
            job.say(
                Level::Dropped,
                "Banner of this difficulty",
                "An Etterna song has one banner for all its difficulties.",
            );
        }
        if job.preview_us().is_some() && job.preview_us() != preview {
            job.say(
                Level::Dropped,
                "Preview point of this difficulty",
                "An Etterna song has one preview point for all its difficulties.",
            );
        }
        if job.chart.extend_first_bpm() {
            job.say(
                Level::Converted,
                "First BPM point",
                "Moved back by whole measures, because notes come before it. The beats stay where they were.",
            );
        }
        report_game_type(job);
        let layout = Layout::new(&job.chart).map_err(|e| format!("{}: {e}", job.name))?;
        report_layout(job, &layout);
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
    song_items.push(Item::new(
        Level::Approximated,
        "Difficulty levels",
        "Etterna sorts charts into Beginner to Challenge and Edit. They are assigned by notes per second, and the names are kept.",
    ));
    let translit = |latin: &str, original: &str| {
        if latin == original {
            String::new()
        } else {
            latin.to_string()
        }
    };
    let song = Song {
        title: request.title_original.clone(),
        artist: request.artist_original.clone(),
        title_translit: translit(&request.title, &request.title_original),
        artist_translit: translit(&request.artist, &request.artist_original),
        credit: jobs[0].request.creator.clone(),
        banner: banner.unwrap_or_default(),
        background: background.unwrap_or_default(),
        music,
        sample_start_us: preview,
        // Without a length Etterna takes 25 s, and ignores a start closer than that to the end.
        sample_length_us: 12_000_000,
        ..Song::default()
    };
    Ok(Written {
        text: write_ssc(&song, &steps).map_err(|e| e.to_string())?,
        name: String::new(),
        creator: jobs[0].request.creator.clone(),
    })
}

/// `GameManager.cpp`: each game type lists the step types of its own styles only.
fn report_game_type(job: &mut Job) {
    let keys = job.chart.key_count;
    let game = match keys {
        5 => "pump",
        6 => "solo",
        7 => "kb7",
        _ => return,
    };
    job.say(
        Level::Converted,
        format!("{keys}K in Etterna"),
        format!("Etterna lists it only while its game type is \"{game}\"."),
    );
}

fn report_layout(job: &mut Job, layout: &Layout) {
    let error = layout.max_error_us / 1000.0;
    if error >= 0.05 {
        job.say(
            Level::Approximated,
            format!("Note times, by up to {error:.1} ms"),
            format!(
                "Etterna puts notes on 48 rows per beat. The most this can shift a note is half a row plus {} ms.",
                TOLERANCE_US / 1000.0
            ),
        );
    }
    if layout.moved > 0 {
        job.say(
            Level::Approximated,
            format!("{} one row or more later", count(layout.moved, "note")),
            "Another note of the same column is closer than one row of Etterna's grid.",
        );
    }
    if layout.shortened > 0 {
        job.say(
            Level::Approximated,
            count(layout.shortened, "hold"),
            "Shortened, because the next note of the same column starts before they end.",
        );
    }
    if !layout.scrolls.is_empty() {
        job.say(
            Level::Converted,
            "Scroll velocities",
            "Etterna ignores them if you play with a constant speed (CMod).",
        );
    }
}
