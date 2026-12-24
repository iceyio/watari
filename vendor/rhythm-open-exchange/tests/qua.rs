use rox::formats::{QuaDecoder, QuaEncoder};
use rox::model::{Hitsound, Note, RoxChart, TimingPoint};
use rox::{Decoder, Encoder};

fn chart(keys: u8, notes: Vec<Note>) -> RoxChart {
    let mut chart = RoxChart::new(keys);
    chart.timing_points.push(TimingPoint::bpm(0, 120.0));
    chart.notes = notes;
    chart
}

fn encode(chart: &RoxChart) -> String {
    String::from_utf8(QuaEncoder::encode(chart).unwrap()).unwrap()
}

#[test]
fn the_mode_is_the_key_count() {
    for keys in 1..=10 {
        let text = encode(&chart(keys, vec![Note::tap(0, keys - 1)]));
        assert!(text.contains(&format!("Mode: Keys{keys}\n")), "{text}");
        assert_eq!(QuaDecoder::decode(text.as_bytes()).unwrap().key_count, keys);
    }
}

#[test]
fn a_key_count_quaver_does_not_have_is_an_error() {
    assert!(QuaEncoder::encode(&chart(12, vec![Note::tap(0, 0)])).is_err());
}

#[test]
fn note_times_are_whole_numbers() {
    // Quaver reads StartTime and EndTime as `int`: `1000.0` makes it reject the whole map.
    let text = encode(&chart(
        4,
        vec![Note::tap(1_600, 0), Note::hold(10_600, 5_000, 1)],
    ));
    assert!(text.contains("- StartTime: 2\n"), "{text}");
    assert!(
        text.contains("- StartTime: 11\n") && text.contains("EndTime: 16\n"),
        "{text}"
    );
}

#[test]
fn mines_stay_mines() {
    let notes = vec![Note::tap(0, 0), Note::mine(500_000, 1)];
    let text = encode(&chart(4, notes.clone()));
    assert!(
        text.contains("Type: Mine") && text.contains("QuaVersion: 1"),
        "{text}"
    );
    assert_eq!(QuaDecoder::decode(text.as_bytes()).unwrap().notes, notes);
    assert!(!encode(&chart(4, vec![Note::tap(0, 0)])).contains("Type:"));
}

#[test]
fn a_map_not_on_the_server_has_no_ids() {
    let text = encode(&chart(4, vec![Note::tap(0, 0)]));
    assert!(
        text.contains("MapId: -1\n") && text.contains("MapSetId: -1\n"),
        "{text}"
    );
}

#[test]
fn the_time_signature_is_kept() {
    let mut chart = chart(4, vec![Note::tap(0, 0)]);
    chart.timing_points = vec![TimingPoint::Bpm {
        time_us: 0,
        bpm: 120.0,
        signature: 3,
    }];
    assert_eq!(
        QuaDecoder::decode(encode(&chart).as_bytes())
            .unwrap()
            .timing_points,
        chart.timing_points
    );
}

#[test]
fn keysounds_are_kept() {
    let mut chart = chart(4, vec![Note::tap(0, 0), Note::tap(500_000, 1)]);
    chart.hitsounds = vec![Hitsound::with_volume("a.wav", 40)];
    chart.notes[1].hitsound_index = Some(0);
    let read = QuaDecoder::decode(encode(&chart).as_bytes()).unwrap();
    assert_eq!(read.hitsounds, chart.hitsounds);
    assert_eq!(read.notes, chart.notes);
}

#[test]
fn what_quaver_itself_writes_is_read() {
    // Nulls, numbers as text, enum values as numbers, an EndTime of 0 and a scratch lane.
    let text = "AudioFile: a.mp3\nBackgroundFile: \nTitle: 123\nArtist:\nSource: null\nTags: \nMode: 1\nHasScratchKey: true\nTimingPoints:\n- StartTime: 0\n  Bpm: 120\n  Signature: 0\nSliderVelocities:\nTimingGroups:\n  a: !ScrollGroup\n    InitialScrollVelocity: 1\n    ScrollVelocities: []\nHitObjects:\n- StartTime: 10\n  Lane: 1\n  EndTime: 0\n  HitSound: Whistle, Clap\n  KeySounds: []\n- StartTime: 20\n  Lane: 5\n  Type: 1\n  TimingGroup: a\n";
    let read = QuaDecoder::decode(text.as_bytes()).unwrap();
    assert_eq!(read.metadata.title, "123");
    assert_eq!(read.metadata.artist, "");
    assert_eq!(read.key_count, 5);
    assert_eq!(read.notes, [Note::tap(10_000, 0), Note::mine(20_000, 4)]);
}
