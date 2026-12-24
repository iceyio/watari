#![warn(clippy::pedantic)]
//! The parts of a `.qua` file ROX reads and writes. Quaver leaves out default values, writes empty
//! ones as null, and accepts enum values as names or numbers, so every field takes all of those.
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_yaml::Value;

/// A missing or null value is the default one.
fn or_default<'de, D: Deserializer<'de>, T: Deserialize<'de> + Default>(
    deserializer: D,
) -> Result<T, D::Error> {
    Ok(Option::deserialize(deserializer)?.unwrap_or_default())
}

/// An enum value by name or number.
fn named<'de, D: Deserializer<'de>, T: Copy>(
    deserializer: D,
    values: &[(&str, u64, T)],
) -> Result<T, D::Error> {
    let value = Value::deserialize(deserializer)?;
    let found =
        |test: &dyn Fn(&(&str, u64, T)) -> bool| values.iter().find(|v| test(v)).map(|v| v.2);
    match &value {
        Value::Null => found(&|_| true),
        Value::Number(number) => found(&|v| number.as_u64() == Some(v.1)),
        Value::String(name) => found(&|v| name.trim().eq_ignore_ascii_case(v.0)),
        _ => None,
    }
    .ok_or_else(|| serde::de::Error::custom(format!("unknown value {value:?}")))
}

/// Quaver reads these as `int`: `1000.0` makes it reject the file.
#[allow(clippy::trivially_copy_pass_by_ref)] // serde passes a reference
fn whole<S: Serializer>(value: &f64, serializer: S) -> Result<S::Ok, S::Error> {
    #[allow(clippy::cast_possible_truncation)] // a float to int cast saturates
    serializer.serialize_i32(value.round() as i32)
}

fn whole_option<S: Serializer>(value: &Option<f64>, serializer: S) -> Result<S::Ok, S::Error> {
    whole(&value.unwrap_or(0.0), serializer)
}

/// `Mode`: the number of lanes, a scratch lane not counted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct QuaMode(u8);

/// Names and numbers of Quaver's `GameMode`.
const MODES: [(&str, u64, QuaMode); 10] = [
    ("Keys4", 1, QuaMode(4)),
    ("Keys7", 2, QuaMode(7)),
    ("Keys1", 3, QuaMode(1)),
    ("Keys2", 4, QuaMode(2)),
    ("Keys3", 5, QuaMode(3)),
    ("Keys5", 6, QuaMode(5)),
    ("Keys6", 7, QuaMode(6)),
    ("Keys8", 8, QuaMode(8)),
    ("Keys9", 9, QuaMode(9)),
    ("Keys10", 10, QuaMode(10)),
];

impl QuaMode {
    /// The mode of a key count, `None` when Quaver has none (it goes from 1 to 10).
    #[must_use]
    pub fn from_key_count(keys: u8) -> Option<Self> {
        MODES.iter().map(|mode| mode.2).find(|mode| mode.0 == keys)
    }

    #[must_use]
    pub const fn key_count(&self) -> u8 {
        self.0
    }
}

impl Default for QuaMode {
    fn default() -> Self {
        Self(4)
    }
}

impl Serialize for QuaMode {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(&format_args!("Keys{}", self.0))
    }
}

impl<'de> Deserialize<'de> for QuaMode {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        named(deserializer, &MODES)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
pub enum TimeSignature {
    #[default]
    Quadruple,
    Triple,
}

impl TimeSignature {
    #[must_use]
    pub const fn beats(&self) -> u8 {
        match self {
            Self::Quadruple => 4,
            Self::Triple => 3,
        }
    }
}

impl<'de> Deserialize<'de> for TimeSignature {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        named(
            deserializer,
            &[
                ("Quadruple", 4, Self::Quadruple),
                ("Quadruple", 0, Self::Quadruple),
                ("Triple", 3, Self::Triple),
            ],
        )
    }
}

/// `Type` of a hit object.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
pub enum QuaHitObjectType {
    #[default]
    Normal,
    Mine,
}

impl QuaHitObjectType {
    #[allow(clippy::trivially_copy_pass_by_ref)] // serde passes a reference
    fn is_normal(&self) -> bool {
        *self == Self::Normal
    }
}

impl<'de> Deserialize<'de> for QuaHitObjectType {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        named(
            deserializer,
            &[("Normal", 0, Self::Normal), ("Mine", 1, Self::Mine)],
        )
    }
}

/// `HitSound` flags, with the bits osu! uses too.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct QuaHitSounds(pub u8);

const HIT_SOUNDS: [(&str, u8); 4] = [("Normal", 1), ("Whistle", 2), ("Finish", 4), ("Clap", 8)];

impl QuaHitSounds {
    #[allow(clippy::trivially_copy_pass_by_ref)] // serde passes a reference
    fn is_none(&self) -> bool {
        self.0 & 15 == 0
    }
}

impl Serialize for QuaHitSounds {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let names: Vec<&str> = HIT_SOUNDS
            .iter()
            .filter(|(_, bit)| self.0 & bit != 0)
            .map(|(name, _)| *name)
            .collect();
        serializer.serialize_str(&names.join(", "))
    }
}

impl<'de> Deserialize<'de> for QuaHitSounds {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let bits = match Value::deserialize(deserializer)? {
            Value::Number(number) => number.as_u64().unwrap_or(0) & 15,
            Value::String(names) => names
                .split(',')
                .filter_map(|name| HIT_SOUNDS.iter().find(|(known, _)| *known == name.trim()))
                .fold(0, |bits, (_, bit)| bits | u64::from(*bit)),
            _ => 0,
        };
        #[allow(clippy::cast_possible_truncation)] // four bits
        Ok(Self(bits as u8))
    }
}

#[allow(clippy::trivially_copy_pass_by_ref)] // serde passes a reference
fn is_zero(value: &i32) -> bool {
    *value == 0
}

#[allow(clippy::trivially_copy_pass_by_ref)] // serde passes a reference
fn is_false(value: &bool) -> bool {
    !value
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "PascalCase")]
pub struct QuaChart {
    /// 1 when the map needs it (mines), 0 otherwise.
    #[serde(deserialize_with = "or_default", skip_serializing_if = "is_zero")]
    pub qua_version: i32,
    #[serde(deserialize_with = "or_default")]
    pub audio_file: String,
    #[serde(rename = "SongPreviewTime", deserialize_with = "or_default")]
    pub preview_time: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub background_file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub banner_file: Option<String>,
    pub map_id: i32,
    pub map_set_id: i32,
    pub mode: QuaMode,
    #[serde(deserialize_with = "or_default")]
    pub title: String,
    #[serde(deserialize_with = "or_default")]
    pub artist: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<String>,
    #[serde(deserialize_with = "or_default")]
    pub creator: String,
    #[serde(deserialize_with = "or_default")]
    pub difficulty_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub genre: Option<String>,
    /// Whether one more lane, the last, is a scratch lane.
    #[serde(deserialize_with = "or_default", skip_serializing_if = "is_false")]
    pub has_scratch_key: bool,
    #[serde(
        rename = "BPMDoesNotAffectScrollVelocity",
        deserialize_with = "or_default",
        skip_serializing_if = "is_false"
    )]
    pub bpm_does_not_affect_sv: bool,
    /// The velocity before the first point; only counts with `bpm_does_not_affect_sv`.
    pub initial_scroll_velocity: f32,
    #[serde(deserialize_with = "or_default", skip_serializing_if = "Vec::is_empty")]
    pub custom_audio_samples: Vec<QuaAudioSample>,
    /// Sounds not tied to a note: read, never written.
    #[serde(deserialize_with = "or_default", skip_serializing)]
    pub sound_effects: Vec<Value>,
    #[serde(deserialize_with = "or_default")]
    pub timing_points: Vec<QuaTimingPoint>,
    #[serde(deserialize_with = "or_default")]
    pub slider_velocities: Vec<QuaSliderVelocity>,
    /// Smooth scroll speed changes: read, never written.
    #[serde(deserialize_with = "or_default", skip_serializing)]
    pub scroll_speed_factors: Vec<Value>,
    /// Groups of notes that scroll on their own: read, never written.
    #[serde(deserialize_with = "or_default", skip_serializing)]
    pub timing_groups: serde_yaml::Mapping,
    #[serde(deserialize_with = "or_default")]
    pub hit_objects: Vec<QuaHitObject>,
}

impl Default for QuaChart {
    fn default() -> Self {
        Self {
            qua_version: 0,
            audio_file: String::new(),
            preview_time: 0,
            background_file: None,
            banner_file: None,
            map_id: -1,
            map_set_id: -1,
            mode: QuaMode::default(),
            title: String::new(),
            artist: String::new(),
            source: None,
            tags: None,
            creator: String::new(),
            difficulty_name: String::new(),
            genre: None,
            has_scratch_key: false,
            bpm_does_not_affect_sv: false,
            initial_scroll_velocity: 1.0,
            custom_audio_samples: Vec::new(),
            sound_effects: Vec::new(),
            timing_points: Vec::new(),
            slider_velocities: Vec::new(),
            scroll_speed_factors: Vec::new(),
            timing_groups: serde_yaml::Mapping::new(),
            hit_objects: Vec::new(),
        }
    }
}

impl QuaChart {
    /// The number of lanes, a scratch lane included.
    #[must_use]
    pub fn key_count(&self) -> u8 {
        self.mode.key_count() + u8::from(self.has_scratch_key)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "PascalCase")]
pub struct QuaAudioSample {
    #[serde(deserialize_with = "or_default")]
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "PascalCase")]
pub struct QuaTimingPoint {
    pub start_time: f64,
    pub bpm: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signature: Option<TimeSignature>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "PascalCase")]
pub struct QuaSliderVelocity {
    pub start_time: f64,
    pub multiplier: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "PascalCase")]
pub struct QuaHitObject {
    #[serde(serialize_with = "whole")]
    pub start_time: f64,
    pub lane: u8,
    #[serde(
        serialize_with = "whole_option",
        skip_serializing_if = "Option::is_none"
    )]
    pub end_time: Option<f64>,
    #[serde(rename = "Type", skip_serializing_if = "QuaHitObjectType::is_normal")]
    pub kind: QuaHitObjectType,
    #[serde(skip_serializing_if = "QuaHitSounds::is_none")]
    pub hit_sound: QuaHitSounds,
    #[serde(deserialize_with = "or_default", skip_serializing_if = "Vec::is_empty")]
    pub key_sounds: Vec<QuaKeySound>,
    /// The timing group of the note; read, never written.
    #[serde(skip_serializing)]
    pub timing_group: Option<String>,
}

impl QuaHitObject {
    /// Whether the note is held: Quaver writes an `EndTime` of 0 for one that is not.
    #[must_use]
    pub fn hold_end(&self) -> Option<f64> {
        self.end_time.filter(|end| *end > 0.0)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "PascalCase")]
pub struct QuaKeySound {
    /// The number of the sample in `CustomAudioSamples`, from 1.
    pub sample: usize,
    /// 1 to 100.
    pub volume: i32,
}

impl Default for QuaKeySound {
    fn default() -> Self {
        Self {
            sample: 0,
            volume: 100,
        }
    }
}
