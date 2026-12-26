use rox::formats::osu::decoder::OsuDecodeOptions;
use rox::formats::{OsuDecoder, OsuEncoder};
use rox::model::{Hitsound, Note, NoteType, RoxChart, TimingPoint};
use rox::{Decoder, Encoder};

fn file(version: u8, keys: &str, general: &str, objects: &str) -> String {
    format!(
        "osu file format v{version}\n\n[General]\n{general}Mode: 3\n\n[Difficulty]\nCircleSize:{keys}\n\n[TimingPoints]\n0,500,4,1,0,100,1,0\n\n[HitObjects]\n{objects}"
    )
}

fn chart(notes: Vec<Note>) -> RoxChart {
    let mut chart = RoxChart::new(4);
    chart.timing_points.push(TimingPoint::bpm(0, 120.0));
    chart.notes = notes;
    chart
}

#[test]
fn a_mine_never_becomes_a_playable_note() {
    let bytes = OsuEncoder::encode(&chart(vec![Note::tap(0, 0), Note::mine(500_000, 1)])).unwrap();
    let read = OsuDecoder::decode(&bytes).unwrap();
    assert_eq!(read.notes, [Note::tap(0, 0)]);
}

#[test]
fn times_are_rounded_to_the_nearest_millisecond() {
    let bytes = OsuEncoder::encode(&chart(vec![
        Note::tap(1_600, 0),
        Note::hold(10_600, 5_000, 1),
    ]))
    .unwrap();
    let read = OsuDecoder::decode(&bytes).unwrap();
    assert_eq!(
        read.notes,
        [Note::tap(2_000, 0), Note::hold(11_000, 5_000, 1)]
    );
}

#[test]
fn a_hold_shorter_than_a_millisecond_keeps_a_length() {
    let bytes = OsuEncoder::encode(&chart(vec![Note::hold(10_000, 300, 1)])).unwrap();
    assert_eq!(
        OsuDecoder::decode(&bytes).unwrap().notes,
        [Note::hold(10_000, 1_000, 1)]
    );
}

#[test]
fn a_first_note_before_the_first_bpm_moves_it_back_by_whole_measures() {
    let data = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/assets/osu/mania_4K_50K_notes.osu"
    ))
    .unwrap();
    let options = OsuDecodeOptions {
        re_arrange_bpm: true,
    };
    let chart = OsuDecoder::decode_with_options(&data, &options).unwrap();
    assert_eq!(chart.notes[0].time_us, 7_139_000);
    // 200 BPM: a measure lasts 1.2 s, so the grid of 7.140 s also passes through 5.940 s.
    assert_eq!(chart.timing_points[0].time_us(), 5_940_000);
}

#[test]
fn columns_are_clamped_and_the_key_count_is_rounded() {
    let text = file(
        14,
        "4.0",
        "",
        "-10,192,0,1,0,0:0:0:0:\n512,192,0,1,0,0:0:0:0:\n",
    );
    let read = OsuDecoder::decode(text.as_bytes()).unwrap();
    assert_eq!(
        read.notes.iter().map(|n| n.column).collect::<Vec<_>>(),
        [0, 3]
    );
    let text = file(14, "6.9999", "", "500,192,0,1,0,0:0:0:0:\n");
    assert_eq!(OsuDecoder::decode(text.as_bytes()).unwrap().key_count, 7);
}

#[test]
fn formats_before_5_run_24_milliseconds_late() {
    let read = OsuDecoder::decode(file(4, "4", "", "64,192,1000,1,0\n").as_bytes()).unwrap();
    assert_eq!(read.notes[0].time_us, 1_024_000);
    assert_eq!(read.timing_points[0].time_us(), 24_000);
}

#[test]
fn a_byte_order_mark_does_not_hide_the_version() {
    let text = format!("\u{feff}{}", file(4, "4", "", "64,192,1000,1,0\n"));
    assert_eq!(
        OsuDecoder::decode(text.as_bytes()).unwrap().notes[0].time_us,
        1_024_000
    );
}

#[test]
fn audio_lead_in_is_not_an_offset() {
    let read =
        OsuDecoder::decode(file(14, "4", "AudioLeadIn: 2000\n", "64,192,1000,1,0\n").as_bytes())
            .unwrap();
    assert_eq!(read.metadata.audio_offset_us, 0);
    assert_eq!(read.notes[0].time_us, 1_000_000);
}

#[test]
fn keysounds_are_written() {
    let mut chart = chart(vec![Note::tap(0, 0), Note::hold(500_000, 250_000, 1)]);
    chart.hitsounds = vec![Hitsound::with_volume("a.wav", 40), Hitsound::new("b.wav")];
    chart.notes[0].hitsound_index = Some(0);
    chart.notes[1].hitsound_index = Some(1);
    let read = OsuDecoder::decode(&OsuEncoder::encode(&chart).unwrap()).unwrap();
    assert_eq!(read.hitsounds, chart.hitsounds);
    assert_eq!(read.notes, chart.notes);
}

#[test]
fn a_line_break_in_the_metadata_can_not_add_lines() {
    let mut chart = chart(vec![Note::tap(0, 0)]);
    chart.metadata.title = "a\n[HitObjects]\n64,192,5,1,0".into();
    chart.metadata.background_file = Some("b\"\n.jpg".into());
    let read = OsuDecoder::decode(&OsuEncoder::encode(&chart).unwrap()).unwrap();
    assert_eq!(read.notes.len(), 1);
    assert_eq!(read.metadata.background_file.as_deref(), Some("b .jpg"));
}

#[test]
fn hostile_numbers_do_not_overflow() {
    let text = file(
        14,
        "4",
        "",
        "2147483647,0,-2147483648,128,0,2147483647:0:0:0:0:\n",
    );
    let _ = OsuDecoder::decode(text.as_bytes());
    let chart = chart(vec![Note {
        time_us: i64::MAX,
        column: 0,
        note_type: NoteType::Tap,
        hitsound_index: None,
    }]);
    let _ = OsuEncoder::encode(&chart);
}

#[test]
fn one_keysound_at_two_volumes_stays_two() {
    let objects = "64,192,0,1,0,0:0:0:40:a.wav\n64,192,500,1,0,0:0:0:80:a.wav\n";
    let read = OsuDecoder::decode(file(14, "4", "", objects).as_bytes()).unwrap();
    assert_eq!(
        read.hitsounds,
        [Hitsound::with_volume("a.wav", 40), Hitsound::with_volume("a.wav", 80)]
    );
}

#[test]
fn early_timing_lines_without_uninherited_field_keep_their_bpm() {
    let two_field = "osu file format v3\n\n[General]\nMode: 3\n\n[Difficulty]\nCircleSize:4\n\n[TimingPoints]\n1000,500\n\n[HitObjects]\n64,192,1000,1,0\n";
    let read = OsuDecoder::decode(two_field.as_bytes()).unwrap();
    assert_eq!(read.timing_points.len(), 1);
    assert_eq!(read.timing_points[0].bpm_value(), Some(120.0));

    let six_field = "osu file format v5\n\n[General]\nMode: 3\n\n[Difficulty]\nCircleSize:4\n\n[TimingPoints]\n1000,333.333,4,1,0,100\n2000,-50,4,1,0,100\n\n[HitObjects]\n64,192,1000,1,0\n";
    let read = OsuDecoder::decode(six_field.as_bytes()).unwrap();
    let bpms: Vec<_> = read
        .timing_points
        .iter()
        .filter_map(TimingPoint::bpm_value)
        .collect();
    assert_eq!(bpms.len(), 1);
    assert!((bpms[0] - 180.0).abs() < 0.01);
    let svs: Vec<_> = read
        .timing_points
        .iter()
        .filter_map(TimingPoint::scroll_speed)
        .collect();
    assert_eq!(svs.len(), 1);
    assert!((svs[0] - 2.0).abs() < 0.01);
}
