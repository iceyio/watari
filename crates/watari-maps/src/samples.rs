//! Sounds that an osu! map brings along: files that notes name, and those for hit sounds, such as
//! `soft-hitclap2.wav`.
use std::collections::BTreeMap;

use rox::formats::osu::types::{OsuBeatmap, OsuHitObject, OsuTimingPoint};
use rox::model::Hitsound;

/// By start time and column of the note: files, and the bit of the hit sound that each of them
/// replaces. The one that matters most is first, for games with one sound per note.
pub type Samples = BTreeMap<(i64, u8), Vec<(u8, Hitsound)>>;

pub const NORMAL: u8 = 1;
/// A timing point counts for notes that are this much earlier.
const LENIENCY_MS: f64 = 5.0;

pub fn of(map: &OsuBeatmap, shift_us: i64, keys: u8) -> Samples {
    let mut points: Vec<&OsuTimingPoint> = map.timing_points.iter().collect();
    points.sort_by(|a, b| a.time.total_cmp(&b.time));
    map.hit_objects
        .iter()
        .filter_map(|note| {
            let sounds = sounds(note, &points, map.general.sample_set);
            let time = i64::from(note.time) * 1000 + shift_us;
            (!sounds.is_empty()).then(|| ((time, note.column(keys)), sounds))
        })
        .collect()
}

fn sounds(note: &OsuHitObject, points: &[&OsuTimingPoint], default: u8) -> Vec<(u8, Hitsound)> {
    // osu! takes the point at the end of a hold.
    let time = f64::from(note.end_time.unwrap_or(note.time)) + LENIENCY_MS;
    let after = points.partition_point(|point| point.time <= time);
    let point = points.get(after.saturating_sub(1));

    // The set, the set of all but the normal sound, the number, the volume and a file in place of the
    // normal one. Before them, a hold has its end.
    let mut parts = note.extras.split(':').skip(usize::from(note.is_hold()));
    let mut number = || {
        let part = parts
            .next()
            .and_then(|part| part.trim().parse::<u32>().ok());
        part.filter(|value| *value > 0)
    };
    let (set, other, index, volume) = (number(), number(), number(), number());
    let file = parts.next().map_or("", str::trim);

    let volume = volume.or(point.map(|point| point.volume.into()));
    let volume = u8::try_from(volume.unwrap_or(100).min(100)).unwrap_or(100);
    let mut sounds = Vec::new();
    if !file.is_empty() {
        sounds.push((NORMAL, Hitsound::with_volume(file, volume)));
    }
    // Without a number the others are those of the skin.
    let index = index.or(point.map(|point| point.sample_index));
    let Some(index @ 1..) = index else {
        return sounds;
    };
    let suffix = if index > 1 {
        index.to_string()
    } else {
        String::new()
    };
    let of_point = point.map(|point| point.sample_set).filter(|set| *set > 0);
    let set = set.unwrap_or_else(|| of_point.unwrap_or(default).into());
    let name = |set: u32| match set {
        2 => "soft",
        3 => "drum",
        _ => "normal",
    };
    for (bit, kind) in [(8, "clap"), (4, "finish"), (2, "whistle")] {
        if note.hit_sound & bit != 0 {
            let file = format!("{}-hit{kind}{suffix}.wav", name(other.unwrap_or(set)));
            sounds.push((bit, Hitsound::with_volume(file, volume)));
        }
    }
    if file.is_empty() && (note.hit_sound & 0b1110 == 0 || note.hit_sound & NORMAL != 0) {
        let file = format!("{}-hitnormal{suffix}.wav", name(set));
        sounds.push((NORMAL, Hitsound::with_volume(file, volume)));
    }
    sounds
}
