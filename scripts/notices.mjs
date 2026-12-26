// Writes THIRD_PARTY_NOTICES.md: everything that ships with the site, with its licence text.
// Run it after changing a dependency. It needs `npm ci` and the crates to be downloaded.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = join(import.meta.dirname, '..');
const cargo = (...args) =>
	execFileSync('cargo', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });

const target = 'wasm32-unknown-unknown';
const linked = new Set(
	cargo('tree', '-p', 'watari-maps', '-e', 'normal', '--target', target, '--prefix', 'none')
		.split('\n')
		.filter((line) => line && !line.includes('(proc-macro)'))
		.map((line) => line.split(' ').slice(0, 2).join(' '))
);
const crates = JSON.parse(cargo('metadata', '--format-version', '1', '--locked'))
	.packages.filter(
		({ name, version }) => linked.has(`${name} v${version}`) && name !== 'watari-maps'
	)
	.map(({ name, version, license, repository, manifest_path }) => ({
		name,
		version,
		license,
		url: repository,
		folder: dirname(manifest_path)
	}));

const npm = [
	'svelte',
	'@sveltejs/kit',
	'devalue',
	'esm-env',
	'@zip.js/zip.js',
	'@fontsource-variable/nunito',
	'tailwindcss'
].map((name) => {
	const folder = join(root, 'node_modules', name);
	const { version, license, repository } = JSON.parse(
		readFileSync(join(folder, 'package.json'), 'utf8')
	);
	return {
		name,
		version,
		license,
		url: (repository?.url ?? repository).replace(/^(?=[\w-]+\/)/, 'https://github.com/'),
		folder
	};
});

const texts = ({ name, folder }) => {
	const files = readdirSync(folder).filter((file) => /^(licen[cs]e|copying|notice)/i.test(file));
	// With a choice of licences, MIT is the one used.
	const chosen = files.filter((file) => !/apache|unlicense|bsl/i.test(file));
	const found = (chosen.length ? chosen : files).map((file) => join(folder, file));
	if (found.length === 0) console.error(`${name} has no licence file`);
	return found.map((file) => readFileSync(file, 'utf8').trim());
};

const packages = [...npm, ...crates].sort((a, b) => a.name.localeCompare(b.name));
const shared = new Map();
for (const item of packages) {
	for (const text of texts(item)) shared.set(text, [...(shared.get(text) ?? []), item.name]);
}

const lines = [
	'# Third-party notices',
	'',
	'Watari itself is licensed under MIT or Apache 2.0, whichever you prefer.',
	'',
	'It ships code and a font by other people. Written by `scripts/notices.mjs`.',
	'',
	'rhythm-open-exchange is included with changes.',
	'',
	'The formulas for the positions in skins come from',
	'[qoconv](https://github.com/dromzeh/qoconv) (MIT), whose licence is below.',
	'',
	'The code of Etterna (MIT) and Quaver.API (MPL-2.0) is only used to test the output. It is not part',
	'of this repository or of the site.',
	'',
	'The logos in `site/static/logos` belong to the games and are not under the licence of Watari:',
	'',
	'- osu!mania: from [osu-resources](https://github.com/ppy/osu-resources), coloured pink,',
	'  [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).',
	'- Quaver: from [Quaver.Resources](https://github.com/Quaver/Quaver.Resources), made smaller,',
	'  [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).',
	'- Etterna: from [its repository](https://github.com/etternagame/etterna) (MIT), without the',
	'  background. The licence is below.',
	'- Malody: from [its site](https://m.mugzone.net), unchanged. No licence for it was found.',
	'',
	'| Package | Version | Licence |',
	'|---|---|---|',
	...packages.map(
		({ name, version, license, url }) =>
			`| ${url ? `[${name}](${url.replace(/^git\+|\.git$/g, '')})` : name} | ${version} | ${license} |`
	)
];
// Not a package: its formulas were ported to TypeScript.
const qoconv = readFileSync(join(root, 'packages/convert/src/skin/LICENSE-qoconv'), 'utf8').trim();
shared.set(qoconv, [...(shared.get(qoconv) ?? []), 'qoconv']);
const etterna = readFileSync(join(root, 'site/static/logos/LICENSE-etterna'), 'utf8').trim();
shared.set(etterna, [...(shared.get(etterna) ?? []), 'Logo of Etterna']);
for (const [text, names] of shared) {
	lines.push('', `## ${names.join(', ')}`, '', '```text', text.replaceAll('```', "'''"), '```');
}
writeFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), lines.join('\n') + '\n');
