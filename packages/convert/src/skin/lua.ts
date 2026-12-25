/**
 * Reads what a noteskin script declares: constants, tables, actors and what their commands set.
 * The file is only text here. Functions of the skin are never called and loops never run, so a
 * script cannot do anything, and reading one ends after going over its text once.
 *
 * `readInit` is stricter and knows more, for the sizes that a script of Malody V corrects: it goes
 * through loops and keeps apart what is certain and what is not.
 */

export class LuaError extends Error {}

type Expr =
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
type Stat =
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
const OTHERS = NaN;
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
	/** Called for parts that were not understood. */
	unsure(what: string): void;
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
const declare = (names: string[], value: null | number | typeof UNKNOWN): Stat => ({
	k: 'set',
	targets: names.map((name) => ({ k: 'name', name })),
	values: [{ k: 'const', value }],
	local: true
});
const evaluate = (call: Expr): Stat => ({ k: 'call', call });

class Parser {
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
 * The button and element that `Redir(button, element)` turns its two arguments into. Goes over the
 * text of the function once, like `callsOf`. The `Redir` of the skin below, which most of them ask
 * first, is read the same way, at most `left` times in all.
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

const truth = (value: Value): boolean => value !== null && value !== false;
/** What the i-th name of `a, b = values` gets. */
const nth = (values: Value[], i: number): Value =>
	values[i] ?? (i >= values.length && values.length > 0 ? UNKNOWN : null);

class Reader {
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
			else if (stat.k === 'loop' || stat.k === 'count') this.host.unsure('a loop');
			else if (stat.k === 'if') {
				// What only the game knows counts as not being so.
				const arm = stat.arms.find(({ test }) => {
					if (!test) return true;
					const value = this.value(test);
					if (value === UNKNOWN) this.host.unsure('a condition');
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
				if (name === 'string.find' || name === 'string.match') return this.#find(a, b);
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
					this.host.unsure(text);
					return null;
				}
			}
			if (text === undefined) return UNKNOWN;
			if (method === 'GetMetric') return text;
			if (method === 'GetMetricB') return Number(text) !== 0;
			return Number(text) || 0;
		}
		if (method === 'find' || method === 'match') return this.#find(on, a);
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
}

/** `text:gsub(part, by)`, without the number of changes. */
function replaced(text: Value, part: Value, by: Value, host: Host): Value {
	if (typeof text !== 'string' || typeof part !== 'string' || typeof by !== 'string')
		return UNKNOWN;
	const pattern = patternOf(part, text, host);
	if (!pattern || by.includes('%')) return UNKNOWN;
	const result = text.replaceAll(pattern, () => by);
	host.spend(result.length);
	return result;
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
	if (typeof count !== 'number' || typeof seconds !== 'number') return UNKNOWN;
	const list = new Table();
	host.spend(Math.min(Math.max(count, 0), 256));
	for (let i = 0; i < Math.min(count, 256); i++) {
		const frame = new Table();
		frame.entries.set('Frame', i).set('Delay', seconds / count);
		list.entries.set(i + 1, frame);
	}
	return list;
}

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
		for (let i = from; step > 0 ? i <= to : i >= to; i += step) {
			this.host.spend(1);
			this.block([declare([name], i), ...body]);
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
			else {
				if (values[0] === UNKNOWN && !this.#isPlain(args[0])) this.#anyFunction();
				this.#escape(values);
			}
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
			else if (of.of.name === 'string' && name !== 'gsub') this.#escape(values);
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

	/** Whether a `for` calls only what Lua itself has for going over a table. */
	#isPlain(iterator: Expr | undefined): boolean {
		const call = iterator?.k === 'call' && iterator.method === null;
		const of = call ? iterator.of : iterator;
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
		if (answer === UNKNOWN) this.#escape(values);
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
		if (name === 'sort' && values[1] === UNKNOWN) this.#anyFunction();
		if (name === 'insert' || name === 'remove' || name === 'sort')
			this.#set(list, UNKNOWN, (name === 'insert' && values.at(-1)) || UNKNOWN);
		else if (name !== 'concat' && name !== 'unpack' && name !== 'pack') this.#escape(values);
		this.#escape(values.filter((x) => x instanceof Script));
	}
}
