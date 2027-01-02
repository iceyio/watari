/**
 * Reads the sizes and properties that a Malody V `Init` script sets in module tables.
 * The script is read as text: it goes through loops and keeps apart what is certain and what is not.
 */
import {
	declare,
	evaluate,
	nth,
	OTHERS,
	Parser,
	Reader,
	Script,
	Table,
	truth,
	UNKNOWN,
	type Expr,
	type Host,
	type Stat,
	type Value
} from './lua.ts';
/** The sides of a module that its methods change, now or during play. */
const MODULE_METHODS = new Map(
	Object.entries({
		DoMove: ['X', 'Y'],
		DoMoveX: ['X'],
		DoMoveY: ['Y'],
		DoResize: ['Width', 'Height'],
		DoWidth: ['Width'],
		DoHeight: ['Height'],
		DoAlpha: ['Alpha'],
		DoRotate: [],
		DoRotateX: [],
		DoRotateY: [],
		DoScale: [],
		DoScaleX: [],
		DoScaleY: [],
		Play: [],
		Stop: [],
		SetColor: [],
		SetSlice: [],
		CancelAnimate: []
	})
);
const MATH = new Map<Value, (...numbers: number[]) => number>(
	(['floor', 'ceil', 'abs', 'min', 'max', 'sqrt', 'sin', 'cos', 'tan'] as const).map((name) => [
		name,
		Math[name]
	])
);
/** Functions of Lua that only look at a table. */
const LOOKING = new Set(
	'pairs ipairs next print type tostring tonumber select unpack assert'.split(' ')
);
/** What tables, functions and the names of a block cost more than other values, for their room. */
const ROOM = 10;
const LIBRARIES = new Set(['math', 'string', 'table']);
/** Read-only host calls of Malody V that never mutate tables or call skin functions. */
const PURE_ASK = new Set([
	'Game:AudioLength',
	'Game:AudioTime',
	'Game:BpmAt',
	'Game:BpmCount',
	'Game:ChartInfo',
	'Game:FieldMeta',
	'Game:FileHash',
	'Game:Height',
	'Game:HitEvent',
	'Game:InputEvent',
	'Game:IsVersionGE',
	'Game:Language',
	'Game:PlayMeta',
	'Game:ReadBytes',
	'Game:ReadFile',
	'Game:SceneScale',
	'Game:StartTime',
	'Game:SystemTime',
	'Game:Time',
	'Game:TrackAngle',
	'Game:Width',
	'Module:Find',
	'Module:GetBool',
	'Module:GetNumber',
	'Module:GetString'
]);
/** With these a script can run other code, or change what an assignment does. */
const BEYOND = new Set(
	'setmetatable getmetatable rawset load loadstring loadfile dofile require debug _G _ENV'.split(
		' '
	)
);

/** Nothing in the script can be relied on. */
class Lost extends Error {}

/** The local names from one place on. The outermost names are in a plain map. */
class Scope extends Map<string, Value> {
	constructor(
		readonly outer: Map<string, Value>,
		/** Where it was made. */
		readonly doubt: Doubt | null
	) {
		super();
	}
}

type Key = string | number | boolean;
type Entries = Map<Key, Value>;
/** A part of a script that may not run. */
interface Doubt {
	changes: { entries: Entries; key: Key; before: Value | undefined }[];
	/** Tables made in this part, so nothing outside can see them. */
	fresh: Set<Entries>;
}

/**
 * Works out the numbers that `Init` leaves in the tables that `ask` handed out. A number has to be
 * right, so all that could be otherwise is `UNKNOWN`. It takes for granted that the script runs in
 * the game without an error.
 *
 * `host.spend` should stop at a million. The real scripts at hand take under 25,000. The hostile ones
 * that were tried stop within a second or two and hold less than 100 MB.
 */
export function readInit(source: string, host: Host): void {
	host.spend(source.length);
	const file = new Parser(source, true).file();
	new InitReader(host, new Map(), UNKNOWN).file(file);
}

class InitReader extends Reader {
	#doubt: Doubt | null = null;
	/** The function at hand may have returned already. */
	#left = false;
	/** An unknown value may be a function of the skin. */
	#hidden = false;
	/** Of all tables that the script can still reach. */
	readonly #tables = new Set<Entries>();
	/** Set in a table that is not known, which may be one that `ask` has yet to hand out. */
	readonly #astray = new Set<Key | typeof UNKNOWN>();

	file(body: Stat[]): void {
		try {
			this.block(body);
			this.#left = false;
			const init = this.scope.get('Init');
			if (init === UNKNOWN) throw new Lost();
			if (init instanceof Script) {
				this.scope = init.scope;
				this.block(init.body);
			}
		} catch (error) {
			// The tables are as they were in the middle of something.
			for (const entries of this.#tables)
				for (const key of [OTHERS, ...entries.keys()]) entries.set(key, UNKNOWN);
			if (!(error instanceof Lost)) throw error;
		}
	}

	override block(body: Stat[]): Value | undefined {
		const { scope } = this;
		let result: Value | undefined;
		for (const [i, stat] of body.entries()) {
			this.host.spend(1);
			const left = this.#left;
			result = this.#statement(stat);
			if (result !== undefined) break;
			if (this.#left && !left) {
				this.host.spend(body.length - i);
				this.#maybe([() => this.block(body.slice(i + 1))]);
				break;
			}
		}
		this.scope = scope;
		return result;
	}

	#statement(stat: Stat): Value | undefined {
		switch (stat.k) {
			case 'return':
				return stat.values.map((value) => this.value(value))[0] ?? null;
			case 'do':
				return this.block(stat.body);
			case 'call':
				this.value(stat.call);
				return undefined;
			case 'if':
				return this.#branch(stat.arms);
			case 'count':
				this.#count(stat);
				return undefined;
			case 'loop':
				this.#repeat(stat.body);
				return undefined;
			case 'set':
				this.#assign(stat);
				return undefined;
		}
	}

	#branch(arms: { test: Expr | null; body: Stat[] }[], at = 0): Value | undefined {
		const arm = arms[at];
		if (!arm) return undefined;
		const others = () => this.#branch(arms, at + 1);
		const test = arm.test ? this.value(arm.test) : true;
		if (test !== UNKNOWN) return truth(test) ? this.block(arm.body) : others();
		this.#maybe([() => this.block(arm.body), others]);
		return undefined;
	}

	#count({ name, range, body }: Extract<Stat, { k: 'count' }>): void {
		const [from, to, step = 1] = range.map((value) => this.value(value));
		if (typeof from !== 'number' || typeof to !== 'number' || typeof step !== 'number')
			return this.#repeat([declare([name], UNKNOWN), ...body]);
		if (step === 0) this.host.spend(Infinity);
		for (let i = from; step > 0 ? i <= to : i >= to;) {
			this.host.spend(1);
			this.block([declare([name], i), ...body]);
			const next = i + step;
			if (next === i) this.host.spend(Infinity);
			i = next;
		}
	}

	/** Goes over a loop until another round would find nothing else than the last one did. */
	#repeat(body: Stat[]): void {
		while (this.#maybe([() => this.block(body)])) this.host.spend(1);
	}

	/**
	 * Reads parts of which at most one runs, each as if it did. What they assign is unknown after them.
	 * Returns whether something is unknown now that was not before, so that reading them again could
	 * find more.
	 */
	#maybe(parts: (() => Value | undefined)[]): boolean {
		const hidden = this.#hidden;
		const astray = this.#astray.size;
		const outer = this.#doubt;
		const changed: Doubt['changes'] = [];
		for (const part of parts) {
			const doubt: Doubt = { changes: [], fresh: new Set() };
			this.#doubt = doubt;
			if (part() !== undefined) this.#left = true;
			this.host.spend(doubt.changes.length);
			for (const change of doubt.changes.reverse()) {
				const { entries, key, before } = change;
				this.compare(key);
				if (entries.get(key) instanceof Script) this.#hidden = true;
				if (before === undefined) entries.delete(key);
				else entries.set(key, before);
				changed.push(change);
			}
			// What was made in the part is gone with it.
			for (const entries of doubt.fresh) this.#tables.delete(entries);
		}
		this.#doubt = outer;
		this.host.spend(changed.length);
		let news = false;
		for (const { entries, key } of changed) {
			this.compare(key);
			const value = entries.get(key);
			if (value === UNKNOWN) continue;
			if (value instanceof Script) this.#hidden = true;
			this.#write(entries, key, UNKNOWN);
			news = true;
		}
		return news || this.#hidden !== hidden || this.#astray.size !== astray;
	}

	#write(entries: Entries, key: Key, value: Value): void {
		const doubt = this.#doubt;
		const fresh = entries instanceof Scope ? entries.doubt === doubt : doubt?.fresh.has(entries);
		if (doubt && !fresh) doubt.changes.push({ entries, key, before: entries.get(key) });
		entries.set(key, value);
	}

	#assign({ targets, values: list, local }: Extract<Stat, { k: 'set' }>): void {
		this.host.spend(targets.length);
		// Lua works out all places first: `i, t[i] = 2, 5` uses the old `i`.
		const places = targets.map((target): { of: Value; key: Value } | null =>
			target.k === 'index' ? { of: this.value(target.of), key: this.value(target.key) } : null
		);
		const values = list.map((value, i): Value =>
			// A function is not hidden as long as it has a name.
			value.k === 'function' && targets[i]?.k === 'name' ? this.#script(value) : this.value(value)
		);
		// Functions from before keep the names they saw.
		if (local) this.#open(this.scope);
		// Lua assigns from right to left. Of two locals with one name the last one counts.
		const order = [...targets.entries()];
		for (const [i, target] of local ? order : order.reverse()) {
			const value = nth(values, i);
			const place = places[i];
			if (place) {
				// `function math.round()`: from here on `math` is a table of the skin.
				if (target.k === 'index' && target.of.k === 'name' && !this.#own(target.of.name))
					this.#mistrust(target.of.name);
				this.#set(place.of, place.key, value);
			} else if (target.k === 'name') {
				if (local) this.scope.set(target.name, value);
				else this.#write(this.#home(target.name), target.name, value);
			}
		}
	}

	#open(outer: Map<string, Value>): void {
		this.host.spend(ROOM);
		this.scope = new Scope(outer, this.#doubt);
	}

	/** Where a name is, or would be made. */
	#home(name: string): Map<string, Value> {
		let scope = this.scope;
		while (scope instanceof Scope && !scope.has(name)) {
			this.host.spend(0.1);
			scope = scope.outer;
		}
		return scope;
	}

	/** Something of Lua or the game may not be what it was. */
	#mistrust(name: string): void {
		this.#write(this.#home(name), name, UNKNOWN);
	}

	/** Whether a name is of the script. Others are of Lua and the game. */
	#own(name: string): boolean {
		if (this.#home(name).has(name)) return true;
		if (BEYOND.has(name)) throw new Lost();
		return false;
	}

	#set(of: Value, key: Value, value: Value): void {
		if (of !== UNKNOWN && !(of instanceof Table)) return;
		const known = typeof key !== 'object' && typeof key !== 'symbol';
		if (of !== UNKNOWN && known) return this.#enter(of.entries, key, value);
		// The table does not show that it holds these, so they count as handed on already.
		this.#escape([key, value]);
		if (typeof key === 'object') return;
		const at = known ? key : UNKNOWN;
		if (of !== UNKNOWN) return this.#enter(of.entries, at, UNKNOWN);
		this.compare(at);
		this.#astray.add(at);
		this.host.spend(this.#tables.size);
		for (const entries of this.#tables) this.#enter(entries, at, UNKNOWN);
	}

	#enter(entries: Entries, key: Key | typeof UNKNOWN, value: Value): void {
		if (key === UNKNOWN) {
			this.host.spend(entries.size);
			for (const each of [OTHERS, ...entries.keys()]) {
				this.compare(each);
				this.#write(entries, each, UNKNOWN);
			}
		} else {
			this.compare(key);
			this.#write(entries, key, value);
		}
	}

	/** Equal strings are compared letter by letter, also as keys. */
	protected override compare(value: Value): void {
		if (typeof value === 'string') this.host.spend(value.length);
	}

	/** Values that went to a function of the game. It can change the tables and call the functions. */
	#escape(values: Value[]): void {
		for (const value of values)
			if (value instanceof Script) while (this.#run(value, []));
			else if (value instanceof Table) {
				const inside = [...value.entries.values()];
				this.#set(value, UNKNOWN, UNKNOWN);
				this.#escape(inside);
			}
	}

	/** Goes over a function that is called. Like `#maybe`, since what it assigns is not relied on. */
	#run(script: Script, args: Value[]): boolean {
		const { scope } = this;
		const left = this.#left;
		const news = this.#maybe([
			() => {
				this.host.spend(script.parameters.length);
				this.#open(script.scope);
				for (const [i, name] of script.parameters.entries())
					this.scope.set(name, args[i] ?? UNKNOWN);
				return this.block(script.body);
			}
		]);
		this.scope = scope;
		this.#left = left;
		return news;
	}

	/**
	 * Every visit of an expression is paid for here, and every visit of a statement in `block`. Only a
	 * function that gets a name goes straight to `#script`, which costs more.
	 */
	protected override value(expr: Expr): Value {
		this.host.spend(1);
		const value = this.#work(expr);
		// Larger whole numbers are not the same in Lua and here.
		return typeof value === 'number' && !(Math.abs(value) <= Number.MAX_SAFE_INTEGER)
			? UNKNOWN
			: value;
	}

	#work(expr: Expr): Value {
		switch (expr.k) {
			case 'name': {
				const value = this.#own(expr.name) ? this.#home(expr.name).get(expr.name) : undefined;
				if (value instanceof Script) this.#hidden = true;
				// `local x = math`: from here on it can be changed under another name.
				if (value === undefined && LIBRARIES.has(expr.name)) this.#mistrust(expr.name);
				return value ?? UNKNOWN;
			}
			case 'function':
				this.#hidden = true;
				return this.#script(expr);
			case 'table':
				return this.#table(expr.items);
			case 'index': {
				const { of, key } = expr;
				if (of.k === 'name' && LIBRARIES.has(of.name) && key.k === 'const' && !this.#own(of.name))
					return of.name === 'math' && key.value === 'pi' ? Math.PI : UNKNOWN;
				const table = this.value(of);
				const name = this.value(key);
				if (!(table instanceof Table)) return UNKNOWN;
				if (typeof name === 'symbol' || typeof name === 'object') return UNKNOWN;
				this.compare(name);
				const entries: Entries = table.entries;
				return entries.get(name) ?? entries.get(OTHERS) ?? null;
			}
			case 'unary':
				if (expr.op !== '#') return super.value(expr);
				return this.#length(this.value(expr.a));
			case 'binary':
				return this.#operation(expr);
			case 'call':
				return this.#answer(expr);
			default:
				return super.value(expr);
		}
	}

	#script(expr: Expr): Value {
		this.host.spend(ROOM);
		return super.value(expr);
	}

	#table(items: Extract<Expr, { k: 'table' }>['items']): Table {
		const table = new Table();
		this.host.spend(ROOM);
		this.#tables.add(table.entries);
		this.#doubt?.fresh.add(table.entries);
		let n = 1;
		for (const [i, item] of items.entries()) {
			const key = item.key ? this.value(item.key) : n++;
			const value = this.value(item.value);
			this.#set(table, key, value);
			// The last one can stand for several values.
			const many = item.value.k === 'call' || item.value.k === 'vararg';
			if (!item.key && many && value === UNKNOWN && i === items.length - 1)
				this.#write(table.entries, OTHERS, UNKNOWN);
		}
		return table;
	}

	/** Unknown as well if an entry is that may be nil, or if there are gaps. */
	#length(table: Value): Value {
		if (!(table instanceof Table) || table.entries.has(OTHERS)) return UNKNOWN;
		const { entries } = table;
		this.host.spend(entries.size);
		let n = 0;
		for (let next = entries.get(1); next !== undefined && next !== null; n++) {
			if (next === UNKNOWN) return UNKNOWN;
			next = entries.get(n + 2);
		}
		for (const [key, value] of entries)
			if (typeof key === 'number' && key > n && value !== null) return UNKNOWN;
		return n;
	}

	#operation(expr: Extract<Expr, { k: 'binary' }>): Value {
		const { op } = expr;
		if (!['and', 'or', '%', '==', '~='].includes(op)) return super.value(expr);
		const a = this.value(expr.a);
		if (op === '==' || op === '~=') {
			const b = this.value(expr.b);
			if (a === UNKNOWN || b === UNKNOWN) return UNKNOWN;
			this.compare(a);
			return (a === b) === (op === '==');
		}
		if (op === '%') {
			const b = this.value(expr.b);
			if (typeof a !== 'number' || typeof b !== 'number') return UNKNOWN;
			// The rest has the sign of the divisor.
			const rest = a % b;
			return rest * b < 0 ? rest + b : rest;
		}
		if (a !== UNKNOWN) return truth(a) === (op === 'or') ? a : this.value(expr.b);
		this.#maybe([() => this.block([evaluate(expr.b)])]);
		return UNKNOWN;
	}

	/** What a call returns. Of functions of the skin that is not known. */
	#answer({ of, method, args }: Extract<Expr, { k: 'call' }>): Value {
		if (of.k === 'name' && !this.#own(of.name)) {
			const values = args.map((arg) => this.value(arg));
			if (method !== null) return this.#ask(of.name, method, values);
			if (LOOKING.has(of.name)) this.#escape(values.filter((x) => x instanceof Script));
			else if (of.name !== 'for') this.#unknownCall(values);
			else if (this.#isPlain(args)) this.#escape(values);
			else this.#unknownCall(values);
			return UNKNOWN;
		}
		if (method === null && of.k === 'index' && of.of.k === 'name' && !this.#own(of.of.name)) {
			const name = this.value(of.key);
			const values = args.map((arg) => this.value(arg));
			if (of.of.name === 'math') {
				const work = MATH.get(name);
				return work && values.every((x) => typeof x === 'number') ? work(...values) : UNKNOWN;
			}
			if (of.of.name === 'table') this.#list(name, values);
			// All others of `string` neither call nor change anything.
			else if (of.of.name === 'string' && typeof name === 'string' && name !== 'gsub')
				this.#escape(values);
			else this.#unknownCall(values);
			return UNKNOWN;
		}
		const on = method === null ? null : this.value(of);
		let called: Value | undefined;
		if (method === null)
			called = of.k === 'name' ? this.#home(of.name).get(of.name) : this.value(of);
		else if (on instanceof Table) {
			this.compare(method);
			called = on.entries.get(method);
		}
		const values = args.map((arg) => this.value(arg));
		if (called instanceof Script) {
			this.#run(called, method === null ? values : [on, ...values]);
			return UNKNOWN;
		}
		const changes = called === undefined && method !== null && MODULE_METHODS.get(method);
		if (!changes) {
			this.#anyFunction();
			this.#unknownCall([on, ...values]);
			return UNKNOWN;
		}
		if (on === UNKNOWN) this.#anyFunction();
		for (const side of changes) this.#set(on, side, UNKNOWN);
		this.#escape(values);
		return UNKNOWN;
	}

	/** Whether a `for` calls only what Lua itself has for going over a table or string. */
	#isPlain(args: Expr[]): boolean {
		const [iterator] = args;
		const call = iterator?.k === 'call' && iterator.method === null;
		const of = call ? iterator.of : iterator;
		if (
			args.length === 1 &&
			call &&
			of?.k === 'index' &&
			of.of.k === 'name' &&
			of.of.name === 'string' &&
			!this.#own('string') &&
			of.key.k === 'const' &&
			of.key.value === 'gmatch'
		)
			return true;
		const names = call ? ['pairs', 'ipairs'] : ['next'];
		return of?.k === 'name' && names.includes(of.name) && !this.#own(of.name);
	}

	/** Something not known gets these. An unknown value among them may be any table or function. */
	#unknownCall(values: Value[]): void {
		if (values.includes(UNKNOWN)) {
			this.#anyFunction();
			this.#set(UNKNOWN, UNKNOWN, UNKNOWN);
		}
		this.#escape(values);
	}

	/** An unknown value is called, which may be a function of the skin. */
	#anyFunction(): void {
		if (this.#hidden) throw new Lost();
	}

	#ask(object: string, method: string, values: Value[]): Value {
		for (const value of values) this.compare(value);
		const answer = this.host.ask ? this.host.ask(object, method, values) : UNKNOWN;
		if (answer === UNKNOWN) {
			if (PURE_ASK.has(`${object}:${method}`)) this.#escape(values);
			else this.#unknownCall(values);
		}
		if (answer instanceof Table && !this.#tables.has(answer.entries)) {
			this.#tables.add(answer.entries);
			// Written directly, since this holds in every branch and not only in the one at hand.
			answer.entries.set(OTHERS, UNKNOWN);
			const astray = this.#astray.has(UNKNOWN) ? answer.entries.keys() : this.#astray;
			this.host.spend(ROOM + this.#astray.size);
			for (const key of astray) {
				this.compare(key as Value);
				(answer.entries as Entries).set(key as Key, UNKNOWN);
			}
		}
		return answer;
	}

	/** The functions of `table`. */
	#list(name: Value, values: Value[]): void {
		const [list = null, value = UNKNOWN] = values;
		const length = this.#length(list);
		if (name === 'insert' && values.length === 2 && value !== UNKNOWN && typeof length === 'number')
			return this.#set(list, length + 1, value);
		if (name === 'sort' && values[1] === UNKNOWN) this.#unknownCall(values);
		if (name === 'insert' || name === 'remove' || name === 'sort')
			this.#set(list, UNKNOWN, (name === 'insert' && values.at(-1)) || UNKNOWN);
		else if (name !== 'concat' && name !== 'unpack' && name !== 'pack') this.#unknownCall(values);
		this.#escape(values.filter((x) => x instanceof Script));
	}
}
