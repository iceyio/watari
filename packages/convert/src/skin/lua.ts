/**
 * Reads what a noteskin script declares: constants, tables, actors and what their commands set.
 * The file is only text here. Nothing in it is run: loops are skipped, and only the text of `Redir`,
 * `Load` and the functions they ask is gone over once more, see `redirected`.
 */

export class LuaError extends Error {}

export type Expr =
	| { k: 'const'; value: string | number | boolean | null | typeof UNKNOWN }
	| { k: 'name'; name: string }
	| { k: 'vararg' }
	| { k: 'index'; of: Expr; key: Expr }
	| { k: 'call'; of: Expr; method: string | null; args: Expr[] }
	| { k: 'table'; items: { key: Expr | null; value: Expr }[] }
	| { k: 'function'; parameters: string[]; body: Stat[] }
	| { k: 'commands'; list: Command[] }
	| { k: 'unary'; op: string; a: Expr }
	| { k: 'binary'; op: string; a: Expr; b: Expr };
export type Stat =
	| { k: 'set'; targets: Expr[]; values: Expr[]; local?: boolean }
	| { k: 'call'; call: Expr }
	| { k: 'if'; arms: { test: Expr | null; body: Stat[] }[] }
	| { k: 'do'; body: Stat[] }
	| { k: 'return'; values: Expr[] }
	/** Skipped in noteskins, where the body is empty. */
	| { k: 'loop'; body: Stat[] }
	/** `for name = from, to, step`, if nothing leaves it early. Only for `readInit`. */
	| { k: 'count'; name: string; range: Expr[]; body: Stat[] };
interface Command {
	name: string;
	args: Expr[];
}

/** Something only the running game knows. */
export const UNKNOWN = Symbol('unknown');
const SELF = Symbol('self');
/** `NOTESKIN:GetPath(button, element)`. */
export class SkinPath {
	constructor(
		readonly button: string,
		readonly element: string
	) {}
}
/** The key for all entries that are not listed. No table of Lua can have it. */
export const OTHERS = NaN;
export class Table {
	/** `Sprite` for Def.Sprite, `Load` for LoadActor, null for a plain table. */
	actor: string | null = null;
	readonly entries = new Map<string | number, Value>();
	get length(): number {
		let n = 0;
		while (this.entries.has(n + 1)) n++;
		return n;
	}
}
/** A function of the skin, or a list of commands. */
export class Script {
	constructor(
		readonly parameters: string[],
		readonly body: Stat[],
		readonly scope: Map<string, Value>
	) {}
}
export type Value =
	string | number | boolean | null | Table | Script | SkinPath | typeof UNKNOWN | typeof SELF;

/** What a script can ask about. */
export interface Host {
	/** `Var "Button"` and the like. */
	vars: Record<string, string>;
	metric(group: string, key: string): string | undefined;
	/** Counts the work a script makes. Throws once it is too much, since branches can multiply it. */
	spend(work: number): void;
	/**
	 * What a function of the game returns, such as `Module:Find("key1")`. Only `readInit` asks. The
	 * same module has to be the same table every time, with the entries that are known. All others
	 * are unknown.
	 */
	ask?(object: string, method: string, args: Value[]): Value;
}

interface Token {
	type: 'name' | 'string' | 'number' | 'op' | 'end';
	text: string;
	/** A string with letters given as numbers, which are not worked out. */
	coded?: boolean;
}

const KEYWORDS = new Set(
	'and break do else elseif end false for function if in local nil not or repeat return then true until while'.split(
		' '
	)
);
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r' };

function tokenize(source: string, strict: boolean): Token[] {
	const pattern =
		/\s+|--\[(=*)\[[\s\S]*?(?:\]\1\]|$)|--[^\n]*|\/\/[^\n]*|"((?:\\[\s\S]|[^"\\])*)"|'((?:\\[\s\S]|[^'\\])*)'|(0[xX][\da-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|([A-Za-z_]\w*)|(\.\.\.|\.\.|==|~=|!=|<=|>=|&&|\|\||[-+*/%^#<>=(){}[\];:,.!])/y;
	const long = /\[(=*)\[/y;
	// Ends that do not come any more, so that they are looked for once and not at every bracket.
	const missing = new Set<string>();
	// Equal names become one string, so that looking one up takes no longer if it is long.
	const names = new Map<string, string>();
	const tokens: Token[] = [];
	while (pattern.lastIndex < source.length) {
		const at = pattern.lastIndex;
		long.lastIndex = at;
		const level = long.exec(source)?.[1];
		if (level !== undefined && !missing.has(level)) {
			const end = source.indexOf(`]${level}]`, long.lastIndex);
			if (end !== -1) {
				tokens.push({ type: 'string', text: source.slice(long.lastIndex, end) });
				pattern.lastIndex = end + level.length + 2;
				continue;
			}
			missing.add(level);
		}
		const match = pattern.exec(source);
		if (!match) throw new LuaError(`unexpected ${source.slice(at, at + 10)}`);
		if (strict && match[0].startsWith('//')) {
			pattern.lastIndex = at + 2;
			tokens.push({ type: 'op', text: '//' });
			continue;
		}
		const [, , double, single, number, name, op] = match;
		const quoted = double ?? single;
		if (quoted !== undefined)
			tokens.push({
				type: 'string',
				text: quoted.replace(/\\([\s\S])/g, (_, char: string) => ESCAPES[char] ?? char),
				coded: strict && /\\[a-mo-qsu-z\d]/.test(quoted)
			});
		else if (number !== undefined) tokens.push({ type: 'number', text: number });
		else if (name !== undefined) {
			// Names of over 16,383 letters are slow to look up, which nothing would pay for.
			if (strict && name.length > 1000) throw new LuaError('name too long');
			if (!names.has(name)) names.set(name, name);
			tokens.push({ type: 'name', text: names.get(name) ?? name });
		} else if (op !== undefined)
			tokens.push({
				type: 'op',
				text: { '!=': '~=', '&&': 'and', '||': 'or', '!': 'not' }[op] ?? op
			});
	}
	return tokens;
}

const POWER: Record<string, number> = {
	or: 1,
	and: 2,
	'<': 3,
	'>': 3,
	'<=': 3,
	'>=': 3,
	'~=': 3,
	'==': 3,
	'..': 4,
	'+': 5,
	'-': 5,
	'*': 6,
	'/': 6,
	'//': 6,
	'%': 6,
	'^': 8
};
const END: Token = { type: 'end', text: '' };

/** `local names = value` */
export const declare = (names: string[], value: null | number | typeof UNKNOWN): Stat => ({
	k: 'set',
	targets: names.map((name) => ({ k: 'name', name })),
	values: [{ k: 'const', value }],
	local: true
});
export const evaluate = (call: Expr): Stat => ({ k: 'call', call });

export class Parser {
	#tokens: Token[];
	#at = 0;
	#strict: boolean;
	/** What can leave the loop at hand early: 1 is only `break`, 2 is `return`. */
	#leaves = 0;

	/** `strict` is for `readInit`: Lua as it is, with loops. */
	constructor(source: string, strict = false) {
		this.#tokens = tokenize(source, strict);
		this.#strict = strict;
	}

	get #next(): Token {
		return this.#tokens[this.#at] ?? END;
	}

	#is(text: string): boolean {
		return this.#next.type !== 'string' && this.#next.text === text && this.#next !== END;
	}

	#take(text: string): boolean {
		if (!this.#is(text)) return false;
		this.#at++;
		return true;
	}

	#need(text: string): void {
		if (!this.#take(text)) throw new LuaError(`${text} expected at ${this.#next.text || 'end'}`);
	}

	#name(): string {
		const { type, text } = this.#next;
		if (type !== 'name' || KEYWORDS.has(text)) throw new LuaError(`name expected at ${text}`);
		this.#at++;
		return text;
	}

	file(): Stat[] {
		const body = this.block();
		if (this.#next !== END) throw new LuaError(`unexpected ${this.#next.text}`);
		return body;
	}

	block(): Stat[] {
		const body: Stat[] = [];
		while (this.#next !== END && !['end', 'else', 'elseif', 'until'].some((word) => this.#is(word)))
			if (!this.#take(';')) body.push(...this.#statement());
		return body;
	}

	#statement(): Stat[] {
		if (this.#take('local')) {
			if (this.#take('function')) {
				const name = this.#name();
				const named = this.#named({ k: 'name', name });
				return this.#strict ? [declare([name], null), named] : [named];
			}
			const targets: Expr[] = [];
			do targets.push({ k: 'name', name: this.#name() });
			while (this.#take(','));
			return [{ k: 'set', targets, values: this.#take('=') ? this.#list() : [], local: true }];
		}
		if (this.#take('function')) {
			let target: Expr = { k: 'name', name: this.#name() };
			let method = false;
			while (this.#is('.') || this.#is(':')) {
				method = this.#is(':');
				this.#at++;
				target = { k: 'index', of: target, key: { k: 'const', value: this.#name() } };
			}
			return [this.#named(target, method && this.#strict)];
		}
		if (this.#take('return')) {
			this.#leaves = 2;
			return [
				{
					k: 'return',
					values:
						this.#next === END || [';', 'end', 'else', 'elseif', 'until'].some((w) => this.#is(w))
							? []
							: this.#list()
				}
			];
		}
		if (this.#take('if')) {
			const arms: { test: Expr | null; body: Stat[] }[] = [];
			do {
				const test = this.expression();
				this.#need('then');
				arms.push({ test, body: this.block() });
			} while (this.#take('elseif'));
			if (this.#take('else')) arms.push({ test: null, body: this.block() });
			this.#need('end');
			return [{ k: 'if', arms }];
		}
		if (this.#take('do')) {
			const body = this.block();
			this.#need('end');
			return [{ k: 'do', body }];
		}
		if (this.#strict && ['while', 'for', 'repeat'].some((word) => this.#is(word)))
			return [this.#loop()];
		if (this.#take('while') || this.#take('for')) {
			while (!this.#is('do')) {
				if (this.#next === END) throw new LuaError('do expected');
				this.#at++;
			}
			this.#need('do');
			this.block();
			this.#need('end');
			return [{ k: 'loop', body: [] }];
		}
		if (this.#take('repeat')) {
			this.block();
			this.#need('until');
			this.expression();
			return [{ k: 'loop', body: [] }];
		}
		if (this.#take('break')) {
			this.#leaves ||= 1;
			return [];
		}
		const targets = [this.#suffixed()];
		while (this.#take(',')) targets.push(this.#suffixed());
		if (this.#take('=')) return [{ k: 'set', targets, values: this.#list() }];
		const [call] = targets;
		if (call?.k !== 'call') throw new LuaError(`unexpected ${this.#next.text || 'end'}`);
		return [{ k: 'call', call }];
	}

	/** Loops whose rounds cannot be counted turn into what one round does, with unknown variables. */
	#loop(): Stat {
		const outside = this.#leaves;
		this.#leaves = 0;
		const block = () => {
			this.#need('do');
			const body = this.block();
			this.#need('end');
			return body;
		};
		let loop: Stat;
		if (this.#take('repeat')) {
			const body = this.block();
			this.#need('until');
			loop = { k: 'loop', body: [...body, evaluate(this.expression())] };
		} else if (this.#take('while')) {
			const test = evaluate(this.expression());
			loop = { k: 'loop', body: [test, ...block()] };
		} else {
			this.#need('for');
			const name = this.#name();
			if (this.#take('=')) {
				const range = this.#list();
				const body = block();
				loop = this.#leaves
					? { k: 'loop', body: [...range.map(evaluate), declare([name], UNKNOWN), ...body] }
					: { k: 'count', name, range, body };
			} else {
				const names = [name];
				while (this.#take(',')) names.push(this.#name());
				this.#need('in');
				// What stands there is called with the table. No function of the skin is named `for`.
				const of: Expr = { k: 'name', name: 'for' };
				const next = evaluate({ k: 'call', of, method: null, args: this.#list() });
				loop = { k: 'loop', body: [next, declare(names, UNKNOWN), ...block()] };
			}
		}
		// A `break` ends only this loop.
		if (this.#leaves !== 2) this.#leaves = outside;
		return loop;
	}

	#named(target: Expr, method = false): Stat {
		return { k: 'set', targets: [target], values: [this.#function(method)] };
	}

	#function(method = false): Expr {
		const outside = this.#leaves;
		const parameters: string[] = method ? ['self'] : [];
		this.#need('(');
		while (!this.#take(')')) {
			parameters.push(this.#take('...') ? '...' : this.#name());
			this.#take(',');
		}
		const body = this.block();
		this.#need('end');
		this.#leaves = outside;
		return { k: 'function', parameters, body };
	}

	#list(): Expr[] {
		const list = [this.expression()];
		while (this.#take(',')) list.push(this.expression());
		return list;
	}

	expression(least = 0): Expr {
		let a: Expr;
		const unary = ['not', '-', '#'].find((op) => this.#take(op));
		if (unary) a = { k: 'unary', op: unary, a: this.expression(7) };
		else a = this.#simple();
		for (;;) {
			const { type, text } = this.#next;
			const power = type === 'string' ? undefined : POWER[text];
			if (power === undefined || power <= least) return a;
			this.#at++;
			// `..` and `^` group to the right.
			a = {
				k: 'binary',
				op: text,
				a,
				b: this.expression(text === '..' || text === '^' ? power - 1 : power)
			};
		}
	}

	#simple(): Expr {
		const { type, text } = this.#next;
		if (type === 'number') {
			this.#at++;
			return { k: 'const', value: Number(text) };
		}
		if (this.#take('...')) return { k: 'vararg' };
		if (this.#take('function')) return this.#function();
		for (const [word, value] of [
			['nil', null],
			['true', true],
			['false', false]
		] as const)
			if (this.#take(word)) return { k: 'const', value };
		return this.#suffixed();
	}

	#suffixed(): Expr {
		let of: Expr;
		const { type, text, coded } = this.#next;
		if (type === 'string') {
			this.#at++;
			of = { k: 'const', value: coded ? UNKNOWN : text };
		} else if (this.#take('(')) {
			of = this.expression();
			this.#need(')');
		} else if (this.#is('{')) of = this.#table();
		else {
			const name = this.#name();
			// The game turns cmd(zoom,1;y,2) into a function before Lua sees it.
			if (!this.#strict && name === 'cmd' && this.#take('(')) {
				const list = this.#commands(')');
				this.#need(')');
				return { k: 'commands', list };
			}
			of = { k: 'name', name };
		}
		for (;;) {
			if (this.#take('.')) of = { k: 'index', of, key: { k: 'const', value: this.#name() } };
			else if (this.#take('[')) {
				of = { k: 'index', of, key: this.expression() };
				this.#need(']');
			} else if (this.#take(':'))
				of = { k: 'call', of, method: this.#name(), args: this.#arguments() };
			else if (this.#is('(') || this.#is('{') || this.#next.type === 'string')
				of = { k: 'call', of, method: null, args: this.#arguments() };
			else return of;
		}
	}

	#arguments(): Expr[] {
		const { type, text, coded } = this.#next;
		if (type === 'string') {
			this.#at++;
			return [{ k: 'const', value: coded ? UNKNOWN : text }];
		}
		if (this.#is('{')) return [this.#table()];
		this.#need('(');
		if (this.#take(')')) return [];
		const list = this.#list();
		this.#need(')');
		return list;
	}

	#table(): Expr {
		const items: { key: Expr | null; value: Expr }[] = [];
		this.#need('{');
		while (!this.#take('}')) {
			let key: Expr | null = null;
			const after = this.#tokens[this.#at + 1];
			if (this.#take('[')) {
				key = this.expression();
				this.#need(']');
				this.#need('=');
			} else if (this.#next.type === 'name' && after?.type === 'op' && after.text === '=') {
				key = { k: 'const', value: this.#name() };
				this.#need('=');
			}
			items.push({ key, value: this.expression() });
			if (!this.#take(',') && !this.#take(';') && !this.#is('}'))
				throw new LuaError(`} expected at ${this.#next.text || 'end'}`);
		}
		return { k: 'table', items };
	}

	/** `zoom,1;diffusealpha,0` */
	#commands(until: string): Command[] {
		const list: Command[] = [];
		while (this.#next !== END && !this.#is(until)) {
			if (this.#take(';')) continue;
			const command: Command = { name: this.#name(), args: [] };
			while (this.#take(',')) command.args.push(this.expression());
			list.push(command);
		}
		return list;
	}

	commands(): Command[] {
		const list = this.#commands('');
		if (this.#next !== END) throw new LuaError(`unexpected ${this.#next.text}`);
		return list;
	}
}

const asStatements = (list: Command[]): Stat[] =>
	list.map(({ name, args }) => ({
		k: 'call',
		call: { k: 'call', of: { k: 'name', name: 'self' }, method: name.toLowerCase(), args }
	}));

/** The commands of a metric. */
function commandsOf(text: string): Script {
	return new Script(['self'], asStatements(new Parser(text).commands()), new Map());
}

/** Reads a file. Returns what it returns and the variables it leaves. */
export function readLua(
	source: string,
	host: Host,
	argument: Value = UNKNOWN
): { value: Value; scope: Map<string, Value> } {
	host.spend(source.length);
	const reader = new Reader(host, new Map(), argument);
	const value = reader.block(new Parser(source).file());
	return { value: value === undefined ? null : value, scope: reader.scope };
}

/** What a command calls on its actor, in order. */
export function callsOf(script: Script, host: Host): { method: string; args: Value[] }[] {
	host.spend(script.scope.size);
	const scope = new Map(script.scope);
	const [self] = script.parameters;
	if (self) scope.set(self, SELF);
	const reader = new Reader(host, scope, UNKNOWN);
	reader.block(script.body);
	return reader.calls;
}

/**
 * What a function returns, such as the button and element that `Redir(button, element)` turns its
 * two arguments into, or the actor of `Load()`. Goes over the text of the function once, like
 * `callsOf`. Other functions that it asks, such as the `Redir` of the skin below, are read the same
 * way, at most `left` times in all.
 */
export function redirected(
	script: Script,
	names: Value[],
	host: Host,
	budget = { left: 32 }
): Value[] {
	host.spend(script.scope.size);
	const scope = new Map(script.scope);
	for (const [i, name] of script.parameters.entries()) scope.set(name, names[i] ?? UNKNOWN);
	const reader = new Reader(host, scope, UNKNOWN, (earlier, names) =>
		budget.left-- > 0 ? redirected(earlier, names, host, budget) : []
	);
	reader.block(script.body);
	return reader.returned;
}

export const truth = (value: Value): boolean => value !== null && value !== false;
/** What the i-th name of `a, b = values` gets. */
export const nth = (values: Value[], i: number): Value =>
	values[i] ?? (i >= values.length && values.length > 0 ? UNKNOWN : null);

export class Reader {
	readonly calls: { method: string; args: Value[] }[] = [];
	scope: Map<string, Value>;
	/** Everything after `return`. */
	returned: Value[] = [];
	protected readonly host: Host;
	#argument: Value;
	#earlier: ((script: Script, names: Value[]) => Value[]) | undefined;

	constructor(
		host: Host,
		scope: Map<string, Value>,
		argument: Value,
		earlier?: (script: Script, names: Value[]) => Value[]
	) {
		this.host = host;
		this.scope = scope;
		this.#argument = argument;
		this.#earlier = earlier;
	}

	/** Undefined if the block does not return. */
	block(body: Stat[]): Value | undefined {
		for (const stat of body) {
			let result: Value | undefined;
			if (stat.k === 'return') {
				this.returned = this.#values(stat.values);
				return this.returned[0] ?? null;
			} else if (stat.k === 'do') result = this.block(stat.body);
			else if (stat.k === 'call') this.value(stat.call);
			else if (stat.k === 'loop' || stat.k === 'count') continue;
			else if (stat.k === 'if') {
				// What only the game knows counts as not being so.
				const arm = stat.arms.find(({ test }) => {
					if (!test) return true;
					const value = this.value(test);
					return value !== UNKNOWN && truth(value);
				});
				if (arm) result = this.block(arm.body);
			} else {
				const values = this.#values(stat.values);
				// Functions from before `local OldRedir = ret.Redir` keep the variable they saw.
				const again = (target: Expr) =>
					target.k === 'name' && this.scope.get(target.name) instanceof Script;
				if (stat.local && this.scope.size < 500 && stat.targets.some(again)) {
					this.host.spend(this.scope.size);
					this.scope = new Map(this.scope);
				}
				for (const [i, target] of stat.targets.entries()) this.#set(target, nth(values, i));
			}
			if (result !== undefined) return result;
		}
		return undefined;
	}

	/** Called for strings of any length before they are compared. Only `readInit` pays for that. */
	// eslint-disable-next-line @typescript-eslint/no-unused-vars
	protected compare(_value: Value): void {}

	/** A single call can stand for several values. */
	#values(list: Expr[]): Value[] {
		const [only] = list;
		if (this.#earlier && list.length === 1 && only?.k === 'call' && only.of.k === 'name') {
			const script = this.scope.get(only.of.name);
			if (script instanceof Script && !only.method)
				return this.#earlier(
					script,
					only.args.map((arg) => this.value(arg))
				);
		}
		return list.map((value) => this.value(value));
	}

	#set(target: Expr, value: Value): void {
		if (target.k === 'name') this.scope.set(target.name, value);
		else if (target.k === 'index') {
			const of = this.value(target.of);
			const key = this.value(target.key);
			if (of instanceof Table && (typeof key === 'string' || typeof key === 'number'))
				of.entries.set(key, value);
		}
	}

	protected value(expr: Expr): Value {
		this.host.spend(1);
		switch (expr.k) {
			case 'const':
				return expr.value;
			case 'vararg':
				return this.#argument;
			case 'name':
				return this.scope.get(expr.name) ?? UNKNOWN;
			case 'function':
				return new Script(expr.parameters, expr.body, this.scope);
			case 'commands':
				return new Script(['self'], asStatements(expr.list), this.scope);
			case 'table': {
				const table = new Table();
				let n = 1;
				for (const item of expr.items) {
					const key = item.key ? this.value(item.key) : n++;
					if (typeof key === 'string' || typeof key === 'number')
						table.entries.set(key, this.value(item.value));
				}
				return table;
			}
			case 'index': {
				const of = this.value(expr.of);
				const key = this.value(expr.key);
				if (!(of instanceof Table)) return UNKNOWN;
				return typeof key === 'string' || typeof key === 'number'
					? (of.entries.get(key) ?? null)
					: UNKNOWN;
			}
			case 'unary': {
				const a = this.value(expr.a);
				if (expr.op === '#') {
					if (!(a instanceof Table)) return UNKNOWN;
					this.host.spend(a.length);
					return a.length;
				}
				if (a === UNKNOWN) return UNKNOWN;
				if (expr.op === 'not') return !truth(a);
				return typeof a === 'number' ? -a : UNKNOWN;
			}
			case 'binary':
				return this.#binary(expr.op, expr.a, expr.b);
			case 'call':
				return this.#call(expr);
		}
	}

	#binary(op: string, left: Expr, right: Expr): Value {
		const a = this.value(left);
		if (op === 'or') return a !== UNKNOWN && truth(a) ? a : this.value(right);
		if (op === 'and') return a === UNKNOWN || !truth(a) ? a : this.value(right);
		const b = this.value(right);
		if (op === '..') {
			if (a instanceof Table && b instanceof Table) {
				// Puts the second actor table over the first.
				const table = new Table();
				table.actor = a.actor;
				this.host.spend(a.entries.size + b.entries.size);
				for (const { entries } of [a, b])
					for (const [key, value] of entries) {
						this.compare(key);
						table.entries.set(key, value);
					}
				return table;
			}
			const texts = [a, b].map((x) =>
				typeof x === 'string' || typeof x === 'number' ? String(x) : null
			);
			if (texts.includes(null)) return UNKNOWN;
			const text = texts.join('');
			this.host.spend(text.length);
			return text;
		}
		if (a === UNKNOWN || b === UNKNOWN) return UNKNOWN;
		if (op === '==') return a === b;
		if (op === '~=') return a !== b;
		if (typeof a !== 'number' || typeof b !== 'number') return UNKNOWN;
		switch (op) {
			case '+':
				return a + b;
			case '-':
				return a - b;
			case '*':
				return a * b;
			case '/':
				return a / b;
			case '//':
				return Math.floor(a / b);
			case '%':
				return a - Math.floor(a / b) * b;
			case '^':
				return a ** b;
			case '<':
				return a < b;
			case '>':
				return a > b;
			case '<=':
				return a <= b;
			default:
				return a >= b;
		}
	}

	#call({ of, method, args }: Extract<Expr, { k: 'call' }>): Value {
		const values = args.map((arg) => this.value(arg));
		const [a = null, b = null] = values;
		if (method === null) {
			if (of.k === 'index' && of.key.k === 'const' && of.of.k === 'name') {
				const name = `${of.of.name}.${String(of.key.value)}`;
				if (of.of.name === 'Def') {
					const table = a instanceof Table ? a : new Table();
					table.actor = String(of.key.value);
					return table;
				}
				if (name === 'string.find') return this.#find(a, b);
				if (name === 'string.match') return this.#match(a, b);
				if (name === 'string.gsub') return replaced(a, b, values[2] ?? null, this.host);
				if (name === 'string.lower') return typeof a === 'string' ? a.toLowerCase() : UNKNOWN;
				if (name === 'Sprite.LinearFrames') return linear(a, b, this.host);
			}
			if (of.k !== 'name') return UNKNOWN;
			switch (of.name) {
				case 'Var':
					return typeof a === 'string' ? (this.host.vars[a] ?? null) : UNKNOWN;
				case 'tostring':
					return typeof a === 'number' || typeof a === 'boolean' ? String(a) : a;
				case 'tonumber':
					return typeof a === 'string' ? (a.trim() && Number(a)) || 0 : a;
				case 'color':
					return a;
				case 'LoadActor':
					return load(a, b);
				default:
					return UNKNOWN;
			}
		}
		const on = this.value(of);
		if (on === SELF) {
			// shortcut: where an actor starts. Ask its pose once a skin moves it before it asks.
			if (method === 'GetX' || method === 'GetY') return 0;
			this.calls.push({ method: method.toLowerCase(), args: values });
			return SELF;
		}
		if (of.k === 'name' && of.name === 'NOTESKIN') {
			if (typeof a !== 'string' || typeof b !== 'string') return UNKNOWN;
			if (method === 'GetPath') return new SkinPath(a, b);
			if (method === 'LoadActor') return load(new SkinPath(a, b), true);
			const text = this.host.metric(a, b);
			this.host.spend(text?.length ?? 0);
			if (method === 'GetMetricA') {
				if (text === undefined) return null;
				try {
					return commandsOf(text);
				} catch (error) {
					if (!(error instanceof LuaError)) throw error;
					return null;
				}
			}
			if (text === undefined) return UNKNOWN;
			if (method === 'GetMetric') return text;
			if (method === 'GetMetricB') return Number(text) !== 0;
			return Number(text) || 0;
		}
		if (method === 'find') return this.#find(on, a);
		if (method === 'match') return this.#match(on, a);
		if (method === 'gsub') return replaced(on, a, b, this.host);
		// Notes fall down in the neutral skin, which Etterna calls reverse, and nothing is shrunk.
		if (method === 'UsingReverse') return true;
		if (method === 'PlayerIsUsingModifier') return this.#find(UNKNOWN, b);
		if (method === 'Mini') return 0;
		// The time before the first note, when some skins show other receptors.
		if (method === 'GetGameplayLeadIn') return false;
		return UNKNOWN;
	}

	#find(text: Value, part: Value): Value {
		if (typeof part !== 'string') return UNKNOWN;
		// The options of the player are searched for the scroll direction.
		if (text === UNKNOWN) return part.toLowerCase() === 'reverse' ? 1 : UNKNOWN;
		if (typeof text !== 'string') return UNKNOWN;
		const pattern = patternOf(part, text, this.host);
		if (!pattern) return UNKNOWN;
		const at = text.search(pattern);
		return at < 0 ? null : at + 1;
	}

	#match(text: Value, part: Value): Value {
		if (typeof part !== 'string') return UNKNOWN;
		if (text === UNKNOWN) return part.toLowerCase() === 'reverse' ? 'reverse' : UNKNOWN;
		if (typeof text !== 'string') return UNKNOWN;
		const pattern = patternOf(part, text, this.host);
		if (!pattern) return UNKNOWN;
		return pattern.exec(text)?.[0] ?? null;
	}
}

/** `text:gsub(part, by)`, without the number of changes. */
function replaced(text: Value, part: Value, by: Value, host: Host): Value {
	if (typeof text !== 'string' || typeof part !== 'string' || typeof by !== 'string')
		return UNKNOWN;
	const pattern = patternOf(part, text, host);
	if (!pattern || by.includes('%')) return UNKNOWN;
	host.spend(text.length);
	return text.replaceAll(pattern, () => {
		host.spend(Math.max(1, by.length));
		return by;
	});
}

const CLASSES: Record<string, string> = {
	a: 'A-Za-z',
	d: '0-9',
	l: 'a-z',
	s: '\\s',
	u: 'A-Z',
	w: 'A-Za-z0-9'
};

/**
 * A pattern of Lua without groups and sets. Null for others, and if it could take long on the text:
 * every repeat in it can try all lengths at all places.
 */
function patternOf(part: string, text: string, host: Host): RegExp | null {
	if (part.length > 64) return null;
	let source = '';
	let repeats = 0;
	let canRepeat = false;
	let repeated = false;
	for (let i = 0; i < part.length; i++) {
		const letter = part[i] ?? '';
		if ('()[]'.includes(letter)) return null;
		if ((letter === '^' && i === 0) || (letter === '$' && i === part.length - 1)) {
			source += letter;
			canRepeat = false;
			repeated = false;
		} else if (letter === '.') {
			source += letter;
			canRepeat = true;
			repeated = false;
		} else if (letter === '%') {
			const next = part[++i] ?? '';
			const known = CLASSES[next.toLowerCase()];
			if (/[a-z0-9]/i.test(next) && !known) return null;
			if (next === '') return null;
			source += known
				? `[${next === next.toLowerCase() ? '' : '^'}${known}]`
				: `\\u{${next.codePointAt(0)?.toString(16)}}`;
			canRepeat = true;
			repeated = false;
		} else if ('+*?-'.includes(letter)) {
			if (repeated) return null;
			if (canRepeat) {
				if (++repeats > 3) return null;
				source += letter === '-' ? '*?' : letter;
				canRepeat = false;
				repeated = true;
			} else {
				source += `\\u{${letter.codePointAt(0)?.toString(16)}}`;
				canRepeat = true;
				repeated = false;
			}
		} else {
			source += `\\u{${letter.codePointAt(0)?.toString(16)}}`;
			canRepeat = true;
			repeated = false;
		}
	}
	const steps = text.length ** (repeats + 1);
	if (steps > 1e6) return null;
	// A step of a pattern is much less work than a part of a script.
	host.spend(steps / 100);
	return new RegExp(source, 'gsu');
}

function load(path: Value, argument: Value): Table {
	const table = new Table();
	table.actor = 'Load';
	table.entries.set('Path', path);
	table.entries.set('Argument', argument);
	return table;
}

/** The frames of a sheet one after the other. */
function linear(count: Value, seconds: Value, host: Host): Value {
	if (
		typeof count !== 'number' ||
		typeof seconds !== 'number' ||
		!Number.isFinite(count) ||
		!Number.isFinite(seconds) ||
		count <= 0 ||
		seconds < 0
	)
		return UNKNOWN;
	const total = Math.min(Math.ceil(count), 256);
	const list = new Table();
	host.spend(total);
	for (let i = 0; i < total; i++) {
		const frame = new Table();
		frame.entries.set('Frame', i).set('Delay', seconds / count);
		list.entries.set(i + 1, frame);
	}
	return list;
}
