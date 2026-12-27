import type { Point } from './mui.ts';

/** One picture of an atlas, in pixels. `width` and `height` are those of the picture the right way up. */
export interface Frame {
	x: number;
	y: number;
	width: number;
	height: number;
	/** It lies on its side in the atlas, turned clockwise. */
	rotated: boolean;
	/** Transparent edges are cut off. This is how far its middle was from that of the whole picture. */
	offset: Point;
	source: { width: number; height: number };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** The property list of cocos2d. Workers have no parser for XML, and this much of it is simple. */
export function parsePlist(text: string): {
	image: string | undefined;
	frames: Map<string, Frame>;
} {
	const sections: string[] = [];
	const entries = new Map<string, Map<string, string>>();
	let image: string | undefined;
	let key = '';
	for (const [, close, tag = '', attrs = '', raw = ''] of text.matchAll(
		/<(\/?)(\w+)\b([^<>]*)>([^<]*)/g
	)) {
		const selfClose = attrs.trimEnd().endsWith('/');
		const value = raw
			.replace(/&(\w+);/g, (all, name: string) =>
				Object.hasOwn(ENTITIES, name) ? (ENTITIES[name] ?? all) : all
			)
			.trim();
		if (close) {
			if (tag === 'dict') sections.pop();
		} else if (tag === 'key') key = value;
		else if (tag === 'dict' && !selfClose) sections.push(key);
		else if (sections.length === 3 && sections[1] === 'frames') {
			const name = sections[2] ?? '';
			const entry = entries.get(name) ?? new Map<string, string>();
			entries.set(name, entry.set(key, tag === 'true' ? 'true' : value));
		} else if (sections[1] === 'metadata' && /^(realT|t)extureFileName$/.test(key)) image ??= value;
	}
	const ok = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n);
	const pos = (n: number | undefined): n is number => ok(n) && n >= 1;
	const frames = new Map<string, Frame>();
	for (const [name, entry] of entries) {
		const list = (...keys: string[]) => {
			const found = keys.map((key) => entry.get(key)).find((value) => value !== undefined);
			return found?.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
		};
		const [x, y, width, height] = list('frame', 'textureRect');
		if (!ok(x) || !ok(y) || !pos(width) || !pos(height)) continue;
		const [across = 0, up = 0] = list('offset', 'spriteOffset');
		const [w = width, h = height] = list('sourceSize', 'spriteSourceSize');
		if (!ok(across) || !ok(up) || !pos(w) || !pos(h)) continue;
		const rotated = (entry.get('rotated') ?? entry.get('textureRotated')) === 'true';
		const source = { width: w, height: h };
		frames.set(name, { x, y, width, height, rotated, offset: { x: across, y: up }, source });
	}
	return { image, frames };
}
