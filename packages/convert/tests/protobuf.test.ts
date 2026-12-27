import { describe, expect, it } from 'vitest';
import { Message, ProtoError, write } from '../src/skin/protobuf.ts';

const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex.replaceAll(' ', ''), 'hex'));
const read = (hex: string) => new Message(bytes(hex));
const hex = (data: Uint8Array) => Buffer.from(data).toString('hex');

describe('protobuf', () => {
	it('writes the usual bytes', () => {
		expect(hex(write.int(1, 150))).toBe('089601');
		expect(hex(write.text(2, 'testing'))).toBe('120774657374696e67');
		expect(hex(write.float(1, 1.5))).toBe('0d0000c03f');
		expect(hex(write.ints(4, [3, 270]))).toBe('2203038e02');
		expect(hex(write.message(3, [write.int(1, 150)]))).toBe('1a03089601');
		expect(hex(write.join([write.int(1, 1), write.int(2, 2)]))).toBe('08011002');
	});

	it('keeps all 32 bits of a signed int', () => {
		expect(write.int(1, -441)).toHaveLength(11);
		for (const value of [0, -1, -441, 2147483647, -2147483648, -2147483647]) {
			expect(new Message(write.int(1, value)).int(1)).toBe(value);
		}
	});

	it('reads floats, doubles and text', () => {
		const message = read('0d 0000c03f 11 000000000000f8bf 1a 02 c3a9 22 01 ff');
		expect(message.float(1)).toBe(1.5);
		expect(message.float(2)).toBe(-1.5);
		expect(message.text(3)).toBe('é');
		expect(message.text(4)).toBe('\ufffd');
	});

	it('reads nested messages and lists, packed or not', () => {
		const message = new Message(
			write.join([
				write.message(1, [write.int(1, 7)]),
				write.message(1, [write.int(1, 8)]),
				write.ints(2, [3, -4]),
				write.int(2, 5)
			])
		);
		expect(message.messages(1).map((child) => child.int(1))).toEqual([7, 8]);
		expect(message.message(1).int(1)).toBe(8);
		expect(message.ints(2)).toEqual([3, -4, 5]);
	});

	it('takes the last value and skips fields nobody asks for', () => {
		const message = read('08 01 f8 3f 05 ca 3e 01 00 08 02');
		expect(message.int(1)).toBe(2);
		expect(message.has(1)).toBe(true);
	});

	it('gives 0 or nothing for a missing field or another type', () => {
		const message = read('08 01 12 01 41');
		expect(message.has(9)).toBe(false);
		expect([message.int(9), message.float(9), message.text(9)]).toEqual([0, 0, '']);
		expect([message.int(2), message.float(1), message.text(1)]).toEqual([0, 0, '']);
		expect(message.message(9).has(1)).toBe(false);
		expect(message.messages(1)).toEqual([]);
		expect(message.ints(9)).toEqual([]);
	});

	it.each([
		['a cut-off varint', '08 96'],
		['a cut-off tag', '80'],
		['a cut-off float', '0d 0000'],
		['a cut-off double', '09 00000000'],
		['a length past the end', '12 05 41'],
		['a length above 32 bits', '12 81 80 80 80 10 41'],
		['a varint of 11 bytes', '08 ffffffffffffffffffff 01'],
		['a tag above 32 bits', '87 80 80 80 80 80 80 80 80 01 00'],
		['wire type 3', '0b'],
		['wire type 4', '0c']
	])('refuses %s', (_, data) => {
		expect(() => read(data)).toThrow(ProtoError);
	});

	it('refuses nesting deeper than 16', () => {
		const nested = (depth: number) => {
			let parts = [write.int(2, 1)];
			for (let i = 0; i < depth; i++) parts = [write.message(1, parts)];
			return new Message(write.join(parts));
		};
		const down = (depth: number) => {
			let message = nested(depth);
			for (let i = 0; i < depth; i++) message = message.message(1);
			return message.int(2);
		};
		expect(down(16)).toBe(1);
		expect(() => down(17)).toThrow(ProtoError);
	});

	it('refuses more than 100,000 fields in all', () => {
		const fields = (count: number) => Array(count).fill(write.int(1, 1));
		expect(() => new Message(write.join(fields(100_000)))).not.toThrow();
		expect(() => new Message(write.join(fields(100_001)))).toThrow(ProtoError);

		const half = write.message(2, fields(50_000));
		const message = new Message(write.join([half, half]));
		expect(() => message.messages(2)).toThrow(ProtoError);
	});

	it('refuses a packed list of more than 100,000 numbers', () => {
		const list = (count: number) => new Message(write.ints(1, Array(count).fill(0)));
		expect(list(100_000).ints(1)).toHaveLength(100_000);
		expect(list(100_000).ints(1)).toHaveLength(100_000);
		expect(() => list(100_001).ints(1)).toThrow(ProtoError);
	});

	it('counts a nested message once however often it is asked for', () => {
		const message = new Message(write.message(2, Array(60_000).fill(write.int(1, 1))));
		message.message(2);
		expect(message.message(2).int(1)).toBe(1);
	});
});
