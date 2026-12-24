#!/usr/bin/env bash
# Builds crates/watari-maps for the browser into packages/convert/wasm.
# Needs a Rust toolchain with the wasm32-unknown-unknown target and wasm-bindgen-cli of the version in
# Cargo.lock. A toolchain in .toolchain is used if there.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -x .toolchain/rust/bin/cargo ]; then
	export PATH="$PWD/.toolchain/rust/bin:$PATH" RUSTC="$PWD/.toolchain/rust/bin/rustc"
fi
if [ -x .toolchain/bin/wasm-bindgen ]; then
	export PATH="$PWD/.toolchain/bin:$PATH"
fi
cargo build --locked --release --target wasm32-unknown-unknown -p watari-maps
wasm-bindgen --target web --out-dir packages/convert/wasm \
	target/wasm32-unknown-unknown/release/watari_maps.wasm
