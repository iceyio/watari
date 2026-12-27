/** Protocol Buffers without a schema: fields are asked for by number. */
export class ProtoError extends Error {}

// A skin has a few thousand fields, a few levels deep. More is a broken or hostile file.
const MAX_FIELDS = 100_000;
const MAX_DEPTH = 16;

/** A varint as its low 32 bits, or the bytes of any other wire type. */
type Value = { wire: 0; value: number } | { wire: 1 | 2 | 5; value: Uint8Array };

/**
 * `size` is the whole number, to check lengths with, and is not exact above 2^53. `int` is its low
 * 32 bits, signed, and always exact.
 */
function varint(data: Uint8Array, start: number) {
	let size = 0;
	let int = 0;
	for (let i = 0; i < 10; i++) {
		const byte = data[start + i];
		if (byte === undefined) throw new ProtoError('The data ends inside a number.');
		size += (byte & 0x7f) * 2 ** (7 * i);
		if (i < 5) int |= (byte & 0x7f) << (7 * i);
		if (byte < 0x80) return { size, int, end: start + i + 1 };
	}
	throw new ProtoError('A number is longer than 10 bytes.');
}

/** Fields by number. The last value wins; a missing one is 0, '' or empty. */
export class Message {
	private fields = new Map<number, Value[]>();
	private children = new Map<Uint8Array, Message>();
	// Shared with every message inside this one.
	private count: { fields: number };
	private depth: number;

	constructor(data: Uint8Array, count = { fields: 0 }, depth = 0) {
		this.count = count;
		this.depth = depth;
		if (depth > MAX_DEPTH) throw new ProtoError('The messages are nested too deeply.');
		for (let at = 0; at < data.length;) {
			if (++count.fields > MAX_FIELDS) throw new ProtoError('There are too many fields.');
			const tag = varint(data, at);
			if (tag.size > 0xffff_ffff) throw new ProtoError('A field tag is too large.');
			const wire = tag.int & 7;
			at = tag.end;
			let value: Value;
			if (wire === 0) {
				const number = varint(data, at);
				value = { wire, value: number.int };
				at = number.end;
			} else if (wire === 1 || wire === 2 || wire === 5) {
				let length = wire === 1 ? 8 : 4;
				if (wire === 2) ({ size: length, end: at } = varint(data, at));
				if (length > data.length - at) throw new ProtoError('A field ends after the data.');
				value = { wire, value: data.subarray(at, at + length) };
				at += length;
			} else {
				throw new ProtoError(`Wire type ${wire} is not supported.`);
			}
			const number = tag.int >>> 3;
			const values = this.fields.get(number);
			if (values) values.push(value);
			else this.fields.set(number, [value]);
		}
	}

	has(field: number): boolean {
		return this.fields.has(field);
	}

	/** Signed 32 bit. */
	int(field: number): number {
		const last = this.last(field);
		return last?.wire === 0 ? last.value : 0;
	}

	/** A float or a double, by the wire type. */
	float(field: number): number {
		const last = this.last(field);
		if (last?.wire !== 1 && last?.wire !== 5) return 0;
		const view = new DataView(last.value.buffer, last.value.byteOffset, last.value.length);
		return last.wire === 1 ? view.getFloat64(0, true) : view.getFloat32(0, true);
	}

	text(field: number): string {
		const last = this.last(field);
		return last?.wire === 2 ? new TextDecoder().decode(last.value) : '';
	}

	message(field: number): Message {
		const last = this.last(field);
		return last?.wire === 2 ? this.child(last.value) : new Message(new Uint8Array());
	}

	messages(field: number): Message[] {
		return (this.fields.get(field) ?? []).flatMap((v) =>
			v.wire === 2 ? [this.child(v.value)] : []
		);
	}

	/** A list, packed or not. */
	ints(field: number): number[] {
		const ints: number[] = [];
		for (const v of this.fields.get(field) ?? []) {
			if (v.wire === 0) ints.push(v.value);
			if (v.wire !== 2) continue;
			for (let at = 0; at < v.value.length;) {
				if (ints.length >= MAX_FIELDS) throw new ProtoError('A list is too long.');
				const number = varint(v.value, at);
				ints.push(number.int);
				at = number.end;
			}
		}
		return ints;
	}

	private last(field: number): Value | undefined {
		return this.fields.get(field)?.at(-1);
	}

	// Kept, so that asking twice does not count the fields twice.
	private child(data: Uint8Array): Message {
		let child = this.children.get(data);
		if (!child) {
			child = new Message(data, this.count, this.depth + 1);
			this.children.set(data, child);
		}
		return child;
	}
}

/** One field as written. */
export type Field = Uint8Array;

// A negative number is written with all 64 bits, as protobuf does for int32.
function encode(value: number): number[] {
	let rest = BigInt.asUintN(64, BigInt(value));
	const bytes: number[] = [];
	for (; rest > 0x7fn; rest >>= 7n) bytes.push(Number(rest & 0x7fn) | 0x80);
	bytes.push(Number(rest));
	return bytes;
}

function join(parts: Field[]): Uint8Array {
	const data = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		data.set(part, at);
		at += part.length;
	}
	return data;
}

const tag = (field: number, wire: number) => encode(field * 8 + wire);

const delimited = (field: number, data: Uint8Array): Field =>
	join([new Uint8Array([...tag(field, 2), ...encode(data.length)]), data]);

export const write = {
	int: (field: number, value: number): Field =>
		new Uint8Array([...tag(field, 0), ...encode(value)]),
	float(field: number, value: number): Field {
		const data = new Uint8Array(4);
		new DataView(data.buffer).setFloat32(0, value, true);
		return join([new Uint8Array(tag(field, 5)), data]);
	},
	text: (field: number, value: string): Field => delimited(field, new TextEncoder().encode(value)),
	message: (field: number, parts: Field[]): Field => delimited(field, join(parts)),
	ints: (field: number, values: number[]): Field =>
		delimited(field, new Uint8Array(values.flatMap(encode))),
	join
};
