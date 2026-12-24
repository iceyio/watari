//! Scroll velocities of formats where a BPM point sets the velocity back to 1 (osu!, and Quaver
//! maps where BPM affects scrolling), to and from ROX points, which hold until the next one.
#[cfg(not(feature = "std"))]
use alloc::vec::Vec;

use crate::model::TimingPoint;

/// Sorts `points` by time and adds the resets that BPM points imply. At one time the BPM points
/// come first and the last scroll point wins, as in the games.
#[must_use]
pub fn from_resetting(points: Vec<TimingPoint>) -> Vec<TimingPoint> {
    by_time(points, |current, scroll| {
        scroll.or((current != 1.0).then_some(1.0))
    })
}

/// The reverse of [`from_resetting`]: repeats the velocity in force after every BPM point.
#[must_use]
pub fn to_resetting(points: Vec<TimingPoint>) -> Vec<TimingPoint> {
    by_time(points, |current, scroll| {
        let next = scroll.unwrap_or(current);
        (next != 1.0).then_some(next)
    })
}

/// Rebuilds `points` time by time. Where there is a BPM point, `at_bpm` picks the scroll point to
/// write from the velocity in force and the one set at that time.
#[allow(clippy::float_cmp)] // velocities are copied, never computed
fn by_time(
    mut points: Vec<TimingPoint>,
    at_bpm: impl Fn(f32, Option<f32>) -> Option<f32>,
) -> Vec<TimingPoint> {
    points.sort_by_key(TimingPoint::time_us);
    let mut result = Vec::with_capacity(points.len());
    let mut current = 1.0;
    for group in points.chunk_by(|a, b| a.time_us() == b.time_us()) {
        let scroll = group.iter().rev().find_map(TimingPoint::scroll_speed);
        let bpms = result.len();
        result.extend(group.iter().filter(|tp| tp.is_bpm()).cloned());
        let written = if result.len() > bpms {
            at_bpm(current, scroll)
        } else {
            scroll
        };
        current = scroll.or(written).unwrap_or(current);
        result.extend(written.map(|sv| TimingPoint::sv(group[0].time_us(), sv)));
    }
    result
}
