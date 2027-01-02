import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { LuaError, readLua, Table, UNKNOWN, type Host, type Value } from '../src/skin/lua.ts';
import { readInit } from '../src/skin/lua-init.ts';

setFlagsFromString('--expose-gc');
const collect = runInNewContext('gc') as () => void;
const heap = () => {
	collect();
	return process.memoryUsage().heapUsed;
};

/** Answers like the reader of a skin in which every module is 7.2 wide. */
class Game implements Host {
	readonly modules = new Map<string, Table>();
	readonly asked: string[] = [];
	vars = {};
	#left: number;
	constructor(limit = 1e5) {
		this.#left = limit;
	}
	metric = () => undefined;
	spend = (work: number) => {
		this.#left -= work;
		if (this.#left < 0) throw new Error('too much');
	};
	ask = (object: string, method: string, [name]: Value[]): Value => {
		this.asked.push(`${object}:${method}`);
		if (object === 'Game' && method === 'Width') return 1920;
		if (object !== 'Module' || method !== 'Find' || typeof name !== 'string') return UNKNOWN;
		return this.module(name);
	};
	module(name: string): Table {
		let module = this.modules.get(name);
		if (!module) {
			module = new Table();
			module.entries.set('Width', 7.2);
			this.modules.set(name, module);
		}
		return module;
	}
	width = (name: string) => this.module(name).entries.get('Width');
}

function read(source: string): Game {
	const game = new Game();
	readInit(source, game);
	return game;
}
const init = (code: string) =>
	read(`function Init()\nm = Module:Find('m') n = Module:Find('n')\n${code}\nend`);
const width = (code: string) => init(code).width('m');

describe('the Init of a script', () => {
	it('goes through loops with known numbers', () => {
		const game = init(`for i = 1, 3 do Module:Find('key' .. i).Width = i * 10 end`);
		expect(['key1', 'key2', 'key3'].map(game.width)).toEqual([10, 20, 30]);
		const nested = init(
			`for i = 1, 2 do for j = 4, 0, -2 do Module:Find(i .. '-' .. j).Width = i * 10 + j end end`
		);
		expect(['1-4', '1-2', '1-0', '2-4', '2-2', '2-0'].map(nested.width)).toEqual([
			14, 12, 10, 24, 22, 20
		]);
		expect(width('for i = 3, 1 do m.Width = i end')).toBe(7.2);
	});

	it.each<[string, number]>([
		['m.Width = 7 // 2', 3],
		['m.Width = -7 // 2', -4],
		['m.Width = m.Width * 0.5', 3.6],
		['m.Width = -5 % 3', 1],
		['m.Width = 5.5 % -2', -0.5],
		['m.Width = 1 % 0.1', 0.09999999999999995],
		['m.Width = 2 * math.floor(3.7) + math.max(1, 4, 2) - math.pi', 10 - Math.PI],
		['local t = { 5, 6 } m.Width = #t + t[2]', 8],
		['local t = {} for i = 1, 3 do t[i] = i * 2 end m.Width = t[1] + t[3]', 8],
		['local t = {} table.insert(t, 4) table.insert(t, 9) m.Width = t[#t]', 9],
		['local i, t = 1, {} i, t[i] = 2, 5 m.Width = t[1]', 5],
		['if not ({})[1] then m.Width = 5 end', 5],
		['--[[ text ]] m.Width = 5 // 1 -- text', 5]
	])('works out %s', (code, value) => {
		expect(width(code)).toBe(value);
	});

	it('takes the known branch', () => {
		const code = (least: number) =>
			`if Game:Width() >= ${least} then m.Width = 1 elseif Game:Width() == 1920 then m.Width = 2 else m.Width = 3 end`;
		expect(width(code(1680))).toBe(1);
		expect(width(code(2000))).toBe(2);
	});

	it.each([
		'if Game:Mod() then m.Width = 5 end',
		'if Game:Mod() then m.Width = 5 else m.Width = 6 end',
		'if Game:Mod() then local k = m k.Width = 5 end',
		'local k = n if Game:Mod() then k = m end k.Width = 5',
		'local w = 5 if Game:Mod() then w = 6 end m.Width = w',
		'if Game:Width() == 1 then elseif Game:Mod() then else m.Width = 5 end',
		'while Game:Mod() do m.Width = m.Width + 1 end',
		'repeat m.Width = m.Width + 1 until Game:Mod()',
		'for k, v in pairs({ 1, 2 }) do m.Width = v end',
		'for i = 1, 3 do m.Width = i if i == 2 then break end end',
		'for i = 1, 3 do if i == 2 then return end end m.Width = 5',
		'for i = 1, Game:Mod() do m.Width = 5 end',
		'local x = Game:Mod() or 5 m.Width = x',
		'local x = Game:Mod() and 5 m.Width = x',
		'm.Width = m.Height',
		'm.Width = math.random(4)',
		'm.Width = 1 / 0',
		'm.Width = tonumber("5")',
		'm.Width = ("reverse"):find("reverse")'
	])('does not know the width after %s', (code) => {
		expect(width(code)).toBe(UNKNOWN);
	});

	it('does not know what follows an uncertain return', () => {
		const game = init(
			'm.Width = 1 if Game:Mod() then return end n.Width = 5 local k = m k.Width = 6'
		);
		expect(game.width('n')).toBe(UNKNOWN);
		expect(game.width('m')).toBe(UNKNOWN);
		expect(width('m.Width = 1 do return end m.Width = 2')).toBe(1);
		const top = read(
			`if Game:Mod() then return end function Init() Module:Find('m').Width = 5 end`
		);
		expect(top.modules.size).toBe(0);
	});

	it('reads what an uncertain loop leaves for its next round', () => {
		// The second round writes to `m`, and the third takes a branch that the others do not.
		expect(width('local k = n while Game:Mod() do k.Width = 5 k = m end')).toBe(UNKNOWN);
		expect(
			width(`local a, b, c = 0, 0, 0
				while Game:Mod() do if c == 1 then m.Width = 5 end c = b b = a a = 1 end`)
		).toBe(UNKNOWN);
		expect(
			width('local t = {} while Game:Mod() do if t[1] then m.Width = 5 end t[Game:Mod()] = 1 end')
		).toBe(UNKNOWN);
	});

	it('ends loops that make a table in every round', () => {
		expect(
			width(`while Game:Mod() do local t = {} Module:Find(Game:Mod()).Height = 1 end
				while Game:Mod() do local t = {} t[Game:Mod()] = 1 end m.Width = 5`)
		).toBe(5);
	});

	it('goes over a loop again when only the way of reading changed', () => {
		// In the second round `g` is the function that the first one left.
		expect(
			width(`m.Width = 1 local g = Game:Mod()
				while Game:Mod() do if g then g() end g = function() m.Width = 5 end end`)
		).toBe(UNKNOWN);
	});

	it('keeps what uncertain parts do not touch', () => {
		const code = `m.Width = 5 if Game:Mod() then n.Width = 6 end
			for i = 1, Game:Mod() do local k = Module:Find('k') k.Width = 7 end`;
		const game = init(code);
		expect(game.width('m')).toBe(5);
		expect(game.width('n')).toBe(UNKNOWN);
		expect(game.width('k')).toBe(UNKNOWN);
	});

	it('ends names with their block', () => {
		expect(width('w = 1 do local w = 2 end m.Width = w')).toBe(1);
		expect(width('i = 9 for i = 1, 3 do local j = i end m.Width = i')).toBe(9);
		expect(width('for i = 1, 3 do local j = i end m.Width = i')).toBe(UNKNOWN);
		expect(width('local w = 1 if true then w = 2 local w = 3 end m.Width = w')).toBe(2);
		expect(width('local w = 1 local w = w + 1 m.Width = w')).toBe(2);
	});

	it('does not know what a write to an unknown place changed', () => {
		expect(width('local t = { 1, 2 } t[Game:Mod()] = 5 m.Width = t[1]')).toBe(UNKNOWN);
		expect(width('local t = {} t[Game:Mod()] = 5 if not t[1] then m.Width = 5 end')).toBe(UNKNOWN);
		expect(width('local t = { [Game:Mod()] = 5 } m.Width = #t')).toBe(UNKNOWN);
		expect(width('m.Width = 5 Module:Find(Game:Mod()).Width = 6')).toBe(UNKNOWN);
		expect(width('m.Width = 5 Module:Find(Game:Mod()).Height = 6')).toBe(5);
		// `k` is found only afterwards, but may be the module that was changed.
		expect(width(`Module:Find(Game:Mod()).Width = 6 m.Width = Module:Find('k').Width`)).toBe(
			UNKNOWN
		);
	});

	it('does not take a missing entry of a module for nil', () => {
		expect(width('if not m.Color then m.Width = 5 end')).toBe(UNKNOWN);
		expect(width('if m.Color == nil then m.Width = 5 end')).toBe(UNKNOWN);
	});

	it('does not know any module after an unknown method of an unknown one', () => {
		for (const code of [
			'for _, k in ipairs({ m, n }) do k:Resize(5) end',
			'Module:Find(Game:Mod()):Resize(5)',
			'local k = Module:Find(Game:Mod()) k.Resize(k, 5)',
			'local k = Module:Find(Game:Mod()) pcall(k.Resize, k, 5)'
		])
			expect(width(`m.Width = 1 ${code}`), code).toBe(UNKNOWN);
		expect(width('m.Width = 1 Module:Find(Game:Mod()):SetColor(1, 2, 3)')).toBe(1);
		expect(width('m.Width = 1 local s = string.format("%d", Game:Mod())')).toBe(1);
	});

	it('assigns from right to left, as Lua does', () => {
		expect(width('m.Width, m.Width = 1, 2')).toBe(1);
		expect(width('Module:Find(Game:Mod()).Width, m.Width = 2, 1')).toBe(UNKNOWN);
		expect(width('local a, a = 1, 2 m.Width = a')).toBe(2);
	});

	it('does not know a library that has a second name', () => {
		expect(width('local x = math x.pi = 3 m.Width = math.pi')).toBe(UNKNOWN);
		expect(width('local x = math x.floor = function() return 3 end m.Width = math.floor(1)')).toBe(
			UNKNOWN
		);
		expect(width('local floor = math.floor m.Width = math.floor(1.5)')).toBe(1);
	});

	it('knows entries under true and false', () => {
		expect(width('local t = { [true] = 5 } t[false] = 6 m.Width = t[true] + t[false]')).toBe(11);
	});

	it('does not know a module in any branch if an unknown one was changed before', () => {
		const game = new Game();
		game.module('k').entries.set('Height', 7.2);
		const code = `m = Module:Find('m') m.Width = 1 Module:Find(Game:Name()).Height = 6
			if Game:Mod() then local a = Module:Find('k')
			else if Module:Find('k').Height ~= 7.2 then m.Width = 5 end end`;
		readInit(`function Init() ${code} end`, game);
		expect(game.width('m')).toBe(UNKNOWN);
	});

	it('follows a table with several names', () => {
		expect(width('local k = m k.Width = 5 m.Width = m.Width + 1')).toBe(6);
		expect(width('local t = { m } t[1].Width = 5')).toBe(5);
	});

	it('does not know a table that went to a function of the game', () => {
		expect(width('m.Width = 5 Game:Change(m)')).toBe(UNKNOWN);
		expect(width('m.Width = 5 change({ list = { m } })')).toBe(UNKNOWN);
		expect(width('m.Width = 5 m:Change()')).toBe(UNKNOWN);
		expect(width('m.Width = 5 local t = {} t[true] = m Game:Change(t)')).toBe(UNKNOWN);
		expect(width('m.Width = 5 local t = {} t[n] = m Game:Change(t)')).toBe(UNKNOWN);
		expect(width('m.Width = 5 local t = {} t[m] = 1 Game:Change(t)')).toBe(UNKNOWN);
		expect(width('m.Width = 5 local t = {} t[Game:Mod()] = m Game:Change(t)')).toBe(UNKNOWN);
		expect(width('m.Width = 5 for _, k in ipairs({ m }) do end')).toBe(5);
		expect(width('local t = {} m.Width = 5 table.insert(t, m)')).toBe(5);
		expect(
			width(`local t = {} m.Width = 5
				for v in string.gmatch(n.Text, '%a+') do table.insert(t, v) end`)
		).toBe(5);
		expect(width('local t = { 2, 1 } table.sort(t) m.Width = t[1]')).toBe(UNKNOWN);
	});

	it('does not know a side that is animated', () => {
		expect(width('m.Width = 5 m:DoAlpha({ from = 0, to = 100 })')).toBe(5);
		expect(width('m.Width = 5 m:DoWidth({ from = 5, to = 9 })')).toBe(UNKNOWN);
		expect(width('m.Width = 5 Module:Find(Game:Mod()):DoResize({}, {})')).toBe(UNKNOWN);
	});

	it.each([
		'local function f() m.Width = 5 end f()',
		'local function f(k) k.Width = 5 end f(m)',
		'local function f() return m end f().Width = 5',
		'function f() w = 5 end w = 1 f() m.Width = w',
		'local k = m local function f() k.Width = 5 end local k = n f()',
		'local t = {} function t:f(w) self.k.Width = w end t.k = m t:f(5)',
		'pcall(function() m.Width = 5 end)',
		'local function it() return function() m.Width = 5 return nil end end for x in it() do end',
		'local t = { function() m.Width = 5 end } for x in t[Game:Mod()] do end',
		'for x in Game:Iter(), Module:Find(Game:Mod()) do end',
		'string[Game:Mod()]("a", "a", Game:Mod())',
		'Game:Change(Module:Find(Game:Mod()))',
		'local t = {} table.move(t, 1, 1, 1, Module:Find(Game:Mod()))',
		'local t = {} table[Game:Mod()](Module:Find(Game:Mod()))',
		'local t = { Module:Find(Game:Mod()) } table.sort(t, Game:Cmp())',
		'string.gsub("a", "a", Game:Mod() or function() m.Width = 5 end)',
		'm.Width = 5 local f = Game:Mod() and Init f()',
		'm.Width = 5 local function f() m.Width = 6 end if Game:Mod() then f = n end pcall(f)',
		'm.Width = 5 local t = { f = function() m.Width = 6 end } t[Game:Mod()] = 1 t.f()',
		'm.Width = 5 load("m.Width = 6")()',
		'm.Width = 5 _G.m.Width = 6',
		'm.Width = 5 setmetatable({}, { __newindex = m }).Width = 6'
	])('does not know what a function assigns: %s', (code) => {
		expect(width(code)).not.toBe(5);
		expect(width(code)).toBe(UNKNOWN);
	});

	it('keeps what a function does not assign', () => {
		expect(width('local function f() n.Width = 5 end m.Width = 6 f()')).toBe(6);
		expect(width('m.Width = 6 pcall(function() n.Width = 5 end)')).toBe(6);
		expect(width('m.Width = 6 for x in function() n.Width = 5 end do end')).toBe(6);
		expect(width('local t = { k = n } function t:f() self.k.Width = 5 end m.Width = 6 t:f()')).toBe(
			6
		);
	});

	it('reads the top level first, and no other function', () => {
		const game = read(`
			local w = 5
			function Init() Module:Find('m').Width = w end
			function Update() Module:Find('n').Width = 9 end
			w = 6`);
		expect(game.width('m')).toBe(6);
		expect(game.width('n')).toBe(7.2);
		expect(read(`Module:Find('m').Width = 5`).width('m')).toBe(5);
		expect(
			read(`Module:Find('m').Width = 5 if Game:Mod() then function Init() end end`).width('m')
		).toBe(UNKNOWN);
	});

	it('asks only about names that the script did not take', () => {
		expect(init('local Game = {} m.Width = Game:Width()').asked).not.toContain('Game:Width');
		expect(width('function math.floor() m.Width = 6 end m.Width = 5 math.floor(1)')).toBe(UNKNOWN);
	});

	it('does not misread strings of digits', () => {
		const game = init(`Module:Find('\\107ey1').Width = 5`);
		expect([...game.modules.keys()]).toEqual(['m', 'n']);
	});

	it.each([
		'for i = 1, 1e9 do end',
		'for i = 1, 1e5 do for j = 1, 1e5 do m.Width = j end end',
		'for i = 2, 1, 0 do end',
		'for i = 1, 10, 0 do end',
		'for i = 9007199254740990, 9007199254740991, 0.25 do end',
		`local s = 'x' for i = 1, 1e9 do s = s .. s end`,
		'local t = {} for i = 1, 1e9 do t[i] = {} end',
		'local function f() f() f() end f()',
		'local function f(n) for i = 1, 9 do f(n) end end f(1)'
	])('stops at %s', (code) => {
		const game = new Game();
		const start = performance.now();
		expect(() => readInit(`function Init() m = Module:Find('m') ${code} end`, game)).toThrow(
			/too much|stack/
		);
		expect(performance.now() - start).toBeLessThan(1000);
	});

	it('stops at deep nesting', () => {
		for (const code of [
			'if x then '.repeat(1e4) + 'end '.repeat(1e4),
			'while x do '.repeat(1e4) + 'end '.repeat(1e4),
			`x = ${'('.repeat(3e4)}1${')'.repeat(3e4)}`
		]) {
			const start = performance.now();
			expect(() => init(code)).toThrow(/too much|stack/);
			expect(performance.now() - start).toBeLessThan(1000);
		}
	});

	it.each([
		['local a', 'local a '.repeat(500)],
		['do end', 'do end '.repeat(500)],
		['many names', `local ${'a, '.repeat(500)}a`],
		['many targets', `${'x, '.repeat(500)}x = 1`],
		['many parameters', `f()`, `local function f(${'a, '.repeat(500)}a) end`]
	])('counts what has no expression: %s', (_, body, before = '') => {
		// 1000 rounds are few, so only what is in them can be too much.
		expect(() => init(`${before} for i = 1, 1000 do ${body} end`)).toThrow('too much');
	});

	// 20 keys of the same length, over 16,383 letters: the engine tells them apart only by comparing.
	const keys = `local a, t = 'x', {} for i = 1, 14 do a = a .. a end
		for i = 101, 120 do t[a .. i] = 1 end`;
	// Every loop of the reader whose length a script decides, in the order of the code, with what one
	// round of the hostile loop has to cost at least. `i` is of that loop, so it is found at once.
	const many = 'i, '.repeat(2000);
	const long = 'n'.repeat(1000);
	const list = 'local t = {} for i = 1, 5000 do t[i] = i end';
	const equal = `local a, b, t = 'x', 'x', {} for i = 1, 16 do a = a .. a b = b .. b end t[a] = 1`;
	const early = `if Game:Mod() then return end do return end ${'do end '.repeat(5e4)}`;
	it.each([
		['statements', 2000, 'do end '.repeat(2000)],
		['the rest after a return', 5e4, 'f()', `local function f() ${early} end`],
		['returned values', 2000, 'f(1)', `local function f(i) return ${many}i end`],
		['branches', 300, `local x if x then ${'elseif x then '.repeat(300)} end`],
		['rounds of a known loop', 1000, 'for j = 1, 1000 do end'],
		['rounds of an unknown loop', 10, `${'while Game:Mod() do '.repeat(10)} ${'end '.repeat(10)}`],
		['changes to undo', 1000, `if Game:Mod() then ${'x = 1 '.repeat(500)} end`],
		[
			'changes to undo again',
			100,
			`${'if Game:Mod() then '.repeat(100)} x = i ${'end '.repeat(100)}`
		],
		['targets', 2000, `${many}i = 1`],
		['names of a local', 2000, `local a = ${many}i`],
		['scopes', 500, 'x = 1', `x = 0 ${'local a '.repeat(5000)}`],
		[
			'tables that may have changed',
			5000,
			'Module:Find(Game:Mod()).a = 1',
			'local t = {} for i = 1, 5000 do t[i] = {} end'
		],
		['entries that may have changed', 5000, 't[Game:Mod()] = 1', list],
		['equal strings', 65536, 'x = a == b', equal],
		['equal keys', 65536, 'x = t[b]', equal],
		['equal keys to write to', 65536, 't[b] = 1', equal],
		['equal names of methods', 1000, `t:${long}()`, equal],
		['equal names for the game', 65536, 'Module:Find(a)', equal],
		// Names in the text are one string if they are equal.
		['equal names', 1, `${long} = ${long}`],
		['equal names of parameters', 1, 'f()', `local function f(${`${long}, `.repeat(4)}a) end`],
		['entries that went to the game', 5000, 'Game:Change(t)', list],
		['functions that went to the game', 1, 'pcall(f)', 'function f() end'],
		['parameters', 2000, 'f()', `local function f(${'a, '.repeat(2000)}a) end`],
		['entries of a new table', 2000, `t[i] = { ${many}i }`, 'local t = {}'],
		['the length of a table', 5000, 'x = #t', list],
		['arguments', 2000, `f(${many}i)`, 'local function f() end'],
		['arguments for the game', 2000, `Game:Change(${many}i)`],
		['arguments for a library', 2000, `x = math.max(${many}i)`],
		[
			'modules found after a change',
			5000,
			`Module:Find('k' .. i)`,
			'for i = 1, 5000 do Module:Find(Game:Mod())[i] = 1 end'
		],
		['entries of table.insert', 5000, 'table.insert(t, 1)', list],
		['joined tables', 10000, 'x = t .. t', list],
		['joined strings', 131072, 'x = a .. b', equal],
		['long keys that may have changed', 20 * 16384, 't[Game:Mod()] = 1', keys],
		['long keys of joined tables', 40 * 16384, 'x = t .. t', keys],
		['a long key set in what is not known', 65536, 'Game:Mod()[a] = 1', equal],
		[
			'long keys of changes to undo',
			100 * 65536,
			`local u = {} ${'if Game:Mod() then '.repeat(50)} u[a] = 2 ${'end '.repeat(50)}`,
			equal
		],
		[
			'long keys that a new table may hold',
			65536,
			`Module:Find('k' .. i)`,
			`${equal} Game:Mod()[a] = 1`
		]
	])(
		'is paid for %s',
		(_, least, body, before = '') => {
			const read = (rounds: number, most: number) => {
				let work = 0;
				const start = performance.now();
				const game = new Game();
				game.spend = (more) => {
					work += more;
					if (work > most) throw new Error('too much');
					if (performance.now() - start > 20_000) throw new Error('too slow');
				};
				readInit(`function Init() ${before} for i = 1, ${rounds} do ${body} end end`, game);
				return work;
			};
			expect(read(2, Infinity) - read(1, Infinity)).toBeGreaterThanOrEqual(least);
			expect(() => read(1e9, 1e6)).toThrow('too much');
		},
		60_000
	);

	it.each([
		[
			'equal strings',
			`local a, b = 'x', 'x' for i = 1, 16 do a = a .. a b = b .. b end
				for i = 1, 1000 do if a == b then n.Width = i end end`
		],
		[
			'long keys',
			`local a, b, t = 'x', 'x', {} for i = 1, 16 do a = a .. a b = b .. b end
				t[a] = 1 for i = 1, 1000 do n.Width = t[b] end`
		],
		['locals in uncertain parts', 'while Game:Mod() do for i = 1, 1e9 do local a end end'],
		['tables in uncertain parts', 'while Game:Mod() do for i = 1, 1e9 do local a = {} end end'],
		[
			'functions that keep their names',
			`local t = {} while Game:Mod() do for i = 1, 1e9 do
				${'local a '.repeat(200)} t[i] = function() end end end`
		]
	])('stops in time and space at a million: %s', (_, code) => {
		const game = new Game(1e6);
		const before = heap();
		const start = performance.now();
		let time = 0;
		let used = 0;
		const { spend } = game;
		game.spend = (work) => {
			try {
				spend(work);
			} catch (error) {
				time = performance.now() - start;
				used = heap() - before;
				throw error;
			}
		};
		expect(() => readInit(`function Init() n = Module:Find('n') ${code} end`, game)).toThrow(
			'too much'
		);
		expect(time).toBeLessThan(2000);
		expect(used).toBeLessThan(100e6);
	});

	// Names of the same length that differ at the end, which the engine compares letter by letter.
	const names = Array.from({ length: 27 }, (_, i) => `${'n'.repeat(16384)}${100 + i}`);
	const eight = names.slice(0, 8).join();
	it.each([
		[
			'long local names',
			`local ${names.join()} for i = 1, 1e9 do
				q = ${`${names[0]}, `.repeat(12)}1 end`
		],
		[
			'long names that are returned',
			`local ${names.join()} local function f() return ${eight} end for i = 1, 1e9 do f() end`
		]
	])('stops soon at %s', (_, code) => {
		const start = performance.now();
		expect(() => readInit(`function Init() ${code} end`, new Game(1e6))).toThrow(
			/too much|name too long/
		);
		expect(performance.now() - start).toBeLessThan(2000);
	});

	it('refuses names of more than 1000 letters', () => {
		const long = 'n'.repeat(1001);
		for (const code of [
			`local ${long}`,
			`${long} = 1`,
			`x = t.${long}`,
			`t:${long}()`,
			`local function f(${long}) end`,
			`x = { ${long} = 1 }`
		])
			expect(() => init(code), code).toThrow(LuaError);
		expect(() => init(`local ${'n'.repeat(1000)}`)).not.toThrow();
	});

	it('leaves no number behind when it stops', () => {
		const game = new Game();
		expect(() =>
			readInit(`local m = Module:Find('m') m.Width = 5 for i = 1, 1e9 do end`, game)
		).toThrow('too much');
		expect(game.width('m')).toBe(UNKNOWN);
	});

	it('refuses bad syntax', () => {
		for (const code of ['m.Width =', 'for i = 1 3 do end', 'while do end', 'm.Width = 5 /', 'end'])
			expect(() => init(code), code).toThrow(LuaError);
	});
});

describe('noteskins', () => {
	it('keep // as a comment and skip loops', () => {
		const { scope } = readLua('a = 1 // 2\nfor i = 1, 3 do a = i end', new Game());
		expect(scope.get('a')).toBe(1);
	});

	it('read long names', () => {
		const long = 'n'.repeat(1001);
		expect(readLua(`${long} = 1`, new Game()).scope.get(long)).toBe(1);
	});
});
