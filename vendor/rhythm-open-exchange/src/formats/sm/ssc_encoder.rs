#![warn(clippy::pedantic)]
#[cfg(not(feature = "std"))]
use alloc::vec::Vec;

use rox::codec::Encoder;
use rox::error::RoxResult;
use rox::model::RoxChart;

use super::encoder::steps;
use super::writer::{Song, write_ssc};

/// Writes one chart as an `.ssc` file. [`write_ssc`] writes several into one file.
pub struct SscEncoder;
crate::impl_format!(SscEncoder, ["ssc"]);

impl Encoder for SscEncoder {
    fn encode_inner(chart: &RoxChart) -> RoxResult<Vec<u8>> {
        write_ssc(&Song::of(chart), &[steps(chart)?]).map(Into::into)
    }
}
