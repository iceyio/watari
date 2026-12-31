import { readFileSync } from 'node:fs';
import { expect, test, type Download, type Locator, type Page } from '@playwright/test';
import {
	BlobReader,
	BlobWriter,
	TextReader,
	TextWriter,
	ZipReader,
	ZipWriter
} from '@zip.js/zip.js';
import { games, pairs } from '../src/lib/games.ts';

const sample = (path: string) =>
	readFileSync(
		new URL(`../../vendor/rhythm-open-exchange/assets/${path}`, import.meta.url),
		'utf8'
	);

async function zip(files: Record<string, string | Buffer>): Promise<Buffer> {
	const writer = new ZipWriter(new BlobWriter());
	for (const [name, text] of Object.entries(files))
		await writer.add(
			name,
			typeof text === 'string'
				? new TextReader(text)
				: new BlobReader(new Blob([new Uint8Array(text)]))
		);
	return Buffer.from(await (await writer.close()).arrayBuffer());
}

const osz = () =>
	zip({
		'4.osu': sample('osu/mania_4k.osu'),
		'7.osu': sample('osu/mania_7k.osu'),
		'audio.mp3': 'audio'
	});

async function choose(page: Page, name: string, buffer: Buffer) {
	// Without its script the page does not notice the files.
	await page.waitForLoadState('networkidle');
	await page
		.getByLabel('Map or skin files')
		.setInputFiles({ name, mimeType: 'application/zip', buffer });
}

/** The options of a difficulty. Those of another one close. */
async function optionsOf(page: Page, at: number) {
	const toggle = page.getByRole('button', { name: /^Options for / }).nth(at);
	if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	const drawer = page.locator('.diff-drawer');
	await expect(drawer).toHaveCount(1);
	return drawer;
}

const doneDialog = (page: Page) =>
	page.getByRole('dialog', { name: /^Converted successfully!$|converted for/ });

// It comes once, after the first conversion. The tests that are not about it close it.
test.beforeEach(async ({ page }, { title }) => {
	if (title.startsWith('the dialog after a conversion')) return;
	await page.addLocatorHandler(doneDialog(page), () => page.keyboard.press('Escape'));
});

test('the dialog after a conversion comes once, and closing it leads to the result', async ({
	page
}) => {
	await page.setViewportSize({ width: 320, height: 700 });
	await page.goto('/');
	await choose(page, 'set.osz', await osz());
	await page.getByRole('radio', { name: /Quaver/ }).check();
	const convert = page.getByRole('button', { name: 'Convert to Quaver' });
	const download = page.waitForEvent('download');
	await convert.click();
	const dialog = doneDialog(page);
	await expect(dialog).toBeVisible();
	await download;
	const box = (await dialog.boundingBox())!;
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(320);
	// In a new tab, or the open files would be lost.
	await expect(dialog.getByRole('link', { name: 'Give a Support' })).toHaveAttribute(
		'target',
		'_blank'
	);
	await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(dialog).toBeHidden();
	const outcome = page.getByRole('region', { name: 'Converted successfully!' });
	await expect(outcome).toBeFocused();

	await page.getByRole('checkbox', { name: 'Convert 4K Sample' }).uncheck();
	await convert.click();
	await expect(outcome).toBeFocused();
	await expect(dialog).toBeHidden();
});

test('a map set goes from osu!mania to Etterna', async ({ page }) => {
	const requests: string[] = [];
	page.on('request', (request) => requests.push(request.url()));
	const errors: string[] = [];
	page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/');
	await page.waitForLoadState('networkidle');
	expect(requests.some((url) => url.endsWith('.wasm'))).toBe(false);

	await choose(page, 'set.osz', await osz());
	await expect(page.getByRole('radio', { name: /Quaver/ })).toBeChecked();
	await page.getByRole('radio', { name: /Etterna/ }).check();
	await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Crossing');
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Convert to Etterna' }).click();

	await expect(page.getByRole('region', { name: 'Converted successfully!' })).toBeVisible();
	await expect(page.getByText('bg.jpg is missing from the files.')).toBeVisible();
	// The download starts by itself.
	const file = await download;
	expect(file.suggestedFilename()).toBe('Watari - Crossing.zip');
	const entries = await new ZipReader(
		new BlobReader(new Blob([readFileSync(await file.path())]))
	).getEntries();
	expect(entries.map((entry) => entry.filename)).toEqual([
		'Watari/Watari - Crossing/Watari - Crossing.ssc',
		'Watari/Watari - Crossing/audio.mp3'
	]);
	await page.getByRole('textbox', { name: 'Pack' }).fill('My pack');
	await expect(page.getByRole('link', { name: /^Download/ })).toHaveCount(0);
	const second = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Convert to Etterna' }).click();
	expect((await names(await second))[0]).toMatch(/^My pack\//);
	const again = page.waitForEvent('download');
	await page.getByRole('link', { name: 'Download again' }).click();
	expect((await names(await again))[0]).toMatch(/^My pack\//);
	// Nothing left the page.
	expect(requests.every((url) => /^(http:\/\/localhost:4173|blob:|data:)/.test(url))).toBe(true);
	expect(errors).toEqual([]);
});

test('a map set goes from Malody to osu!mania', async ({ page }) => {
	const mc = JSON.stringify({
		meta: {
			...{ mode: 0, mode_ext: { column: 4 }, creator: 'Watari', version: '4K Easy' },
			song: { title: 'Crossing', titleorg: '渡り', artist: 'Someone' }
		},
		time: [{ beat: [0, 0, 1], bpm: 150 }],
		note: [
			{ beat: [2, 0, 1], column: 3 },
			{ beat: [0, 0, 1], type: 1, sound: 'song.mp3', offset: -500 }
		]
	});
	await page.goto('/malody-to-osu-mania-map-converter/');
	await choose(page, 'set.mcz', await zip({ '0/4.mc': mc, '0/song.mp3': 'audio' }));
	await expect(page.getByRole('radio', { name: /osu!mania/ })).toBeChecked();
	await expect(page.getByRole('radio', { name: /Quaver/ })).toBeVisible();
	await expect(page.getByRole('radio', { name: /Malody/ })).toHaveCount(0);
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Convert to osu!mania' }).click();
	const file = await download;
	expect(file.suggestedFilename()).toBe('Someone - Crossing.osz');
	const files = await new ZipReader(
		new BlobReader(new Blob([new Uint8Array(readFileSync(await file.path()))]))
	).getEntries();
	const map = files.find(({ filename }) => filename.endsWith('.osu'));
	if (!map || map.directory) throw new Error('no map');
	const text = await map.getData(new TextWriter());
	expect(text).toContain('TitleUnicode:渡り');
	expect(text).toMatch(/^448,192,1300,1,/m);
});

test('a map set goes from osu!mania to Malody', async ({ page }) => {
	await page.goto('/osu-mania-to-malody-map-converter/');
	await choose(page, 'set.osz', await osz());
	await expect(page.getByRole('radio', { name: /Malody/ })).toBeChecked();
	// Its maps have none.
	await expect(page.getByText('Banner')).toHaveCount(0);
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Convert to Malody' }).click();
	const file = await download;
	expect(file.suggestedFilename()).toMatch(/\.mcz$/);
	const paths = await names(file);
	expect(paths.filter((path) => /^0\/.*\.mc$/.test(path))).toHaveLength(2);
	expect(paths).toContain('0/audio.mp3');
});

test('changing an option removes the old result', async ({ page }) => {
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(page, 'set.osz', await osz());
	await page.getByRole('button', { name: 'Convert to Quaver' }).click();
	await expect(page.getByRole('link', { name: /^Download/ })).toBeVisible();
	await page.getByRole('checkbox', { name: 'Convert 4K Sample' }).uncheck();
	await expect(page.getByRole('link', { name: /^Download/ })).toHaveCount(0);
});

test('files that can not be used are explained', async ({ page }) => {
	await page.goto('/');
	await choose(page, 'broken.osz', Buffer.from('PK nothing'));
	await expect(page.getByRole('alert')).toContainText('broken.osz is not a readable archive');
	await choose(page, 'taiko.osu', Buffer.from(sample('osu/taiko.osu')));
	await expect(page.getByText(/osu!taiko map/)).toBeVisible();
	await choose(page, 'a.txt', Buffer.from('hello'));
	await expect(page.getByRole('alert')).toContainText('There is no map or skin in these files');
});

test('warnings lie over the page, and can be closed from the keyboard', async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 700 });
	await page.goto('/');
	await page.waitForLoadState('networkidle');
	const open = async (names: string[]) =>
		page.getByLabel('Map or skin files').setInputFiles(
			await Promise.all(
				names.map(async (name) => ({
					name,
					mimeType: '',
					buffer: name === 'set.osz' ? await osz() : Buffer.from('PK nothing')
				}))
			)
		);
	const form = page.getByRole('form', { name: 'Conversion options' });
	const alert = page.getByRole('alert');
	await open(['set.osz']);
	await expect(form).toBeFocused();
	const place = await form.boundingBox();
	await open(['set.osz', 'broken.osz']);
	await expect(alert).toHaveText('1 file could not be opened');
	await expect(form).toBeFocused();
	expect(await form.boundingBox()).toEqual(place);
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
		.toBeLessThanOrEqual(320);
	const box = (await alert.boundingBox())!;
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(320);

	// The hint of the button is there once, however often it is asked for.
	await page
		.getByRole('checkbox', { name: /^Convert / })
		.first()
		.uncheck();
	await page
		.getByRole('checkbox', { name: /^Convert / })
		.last()
		.uncheck();
	const convert = page.getByRole('button', { name: /^Convert to/ });
	await convert.press('Enter');
	await convert.press('Enter');
	const close = alert.getByRole('button', { name: 'Close' });
	await expect(close).toHaveCount(2);
	await expect(alert).toContainText('Choose at least one difficulty.');

	// It waits for whoever is on it, and the focus goes back where it was.
	await close.last().focus();
	await page.waitForTimeout(6500);
	await expect(close).toHaveCount(2);
	await close.last().press('Enter');
	await expect(close).toBeFocused();
	await close.press('Enter');
	await expect(close).toHaveCount(0);
	await expect(convert).toBeFocused();

	await convert.press('Enter');
	await expect(close).toHaveCount(1);
	await expect(close).toHaveCount(0, { timeout: 8000 });
});

test('files can be dropped anywhere, also while others are open', async ({ page }) => {
	await page.goto('/');
	await page.waitForLoadState('networkidle');
	const drop = async (name: string, buffer: Buffer) => {
		const files = await page.evaluateHandle(
			([name, bytes]) => {
				const data = new DataTransfer();
				data.items.add(new File([new Uint8Array(bytes)], name));
				return data;
			},
			[name, [...buffer]] as const
		);
		await page.dispatchEvent('header', 'dragover', { dataTransfer: files });
		await page.dispatchEvent('header', 'drop', { dataTransfer: files });
	};
	await drop('a.osz', await osz());
	await expect(page.getByText(/^osu!mania, 2 difficulties/)).toBeVisible();
	// Only the converter is left on the page.
	await expect(page.locator('footer')).toHaveCount(0);
	// The start page does not come back in between.
	await page.evaluate(() => {
		new MutationObserver(() => {
			if (document.querySelector('#heading')) document.body.dataset['flash'] = 'seen';
		}).observe(document.body, { childList: true, subtree: true });
	});
	await drop('b.qp', await zip({ 'a.qua': sample('quaver/4K.qua') }));
	await expect(page.getByText(/^Quaver, 1 difficulty/)).toBeVisible();
	expect(await page.evaluate(() => document.body.dataset['flash'])).toBeUndefined();

	await page.getByRole('link', { name: 'Watari', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Choose files' })).toBeVisible();
	await expect(page.locator('footer')).toBeVisible();
});

test('a dropped folder opens without the files that cannot be read', async ({ page }) => {
	await page.goto('/');
	await page.waitForLoadState('networkidle');
	const drop = (names: string[]) =>
		page.evaluate(
			([names, map]) => {
				const file = (name: string) => ({
					isDirectory: false,
					fullPath: `/Song/${name}`,
					file: (done: (file: File) => void, fail: (error: Error) => void) =>
						name === 'gone.mp3'
							? fail(new DOMException('gone', 'NotFoundError'))
							: done(new File([map], name))
				});
				const parts = [names.map(file), []];
				const folder = {
					isDirectory: true,
					fullPath: '/Song',
					createReader: () => ({
						readEntries: (done: (entries: unknown) => void) => done(parts.shift())
					})
				};
				// A page cannot make a folder to drop.
				DataTransferItem.prototype.webkitGetAsEntry = () => folder as never;
				const dataTransfer = new DataTransfer();
				dataTransfer.items.add(new File([], 'Song'));
				document
					.querySelector('header')!
					.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
			},
			[names, sample('osu/mania_4k.osu')] as const
		);
	await drop(['gone.mp3']);
	await expect(page.getByRole('alert')).toContainText('Nothing in these files can be converted.');
	await drop(['gone.mp3', 'a.osu']);
	await expect(page.getByText(/^osu!mania, 1 difficulty/)).toBeVisible();
	await expect(page.getByText('1 file could not be opened')).toBeVisible();
	await choose(page, 'set.osz', await osz());
	await expect(page.getByText(/could not be opened/)).toHaveCount(0);
});

test('the preview of a map plays by itself, and a click anywhere on it stops it', async ({
	page
}) => {
	await page.goto('/');
	await choose(page, 'set.osz', await osz());
	await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
	const position = page.getByRole('slider', { name: 'Position in the map' });
	const before = await position.inputValue();
	await expect.poll(() => position.inputValue()).not.toBe(before);
	await page.getByRole('button', { name: 'Pause' }).click({ position: { x: 20, y: 30 } });
	await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});

test('switching difficulties resets the map preview position even when notes start together', async ({
	page
}) => {
	const first = sample('osu/mania_4k.osu').replace('Version:Normal', 'Version:First');
	const second = sample('osu/mania_4k.osu').replace('Version:Normal', 'Version:Second');
	await page.goto('/');
	await choose(
		page,
		'same-start.osz',
		await zip({ 'a.osu': first, 'b.osu': second, 'audio.mp3': 'audio' })
	);
	const pause = page.getByRole('button', { name: 'Pause' });
	await expect(pause).toBeVisible();
	await pause.click({ position: { x: 20, y: 30 } });
	const position = page.getByRole('slider', { name: 'Position in the map' });
	const start = Number(await position.inputValue());
	await position.fill(String(start + 5000));
	expect(Number(await position.inputValue())).toBeGreaterThan(start);
	await page.getByRole('button', { name: 'Next difficulty' }).click();
	await expect
		.poll(async () => Math.abs(Number(await position.inputValue()) - start))
		.toBeLessThan(1500);
});

test('the difficulty of the preview is picked above it, and a row of the list opens its options', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/osu-mania-to-quaver-map-converter/');
	const named = (name: string) =>
		sample('osu/mania_4k.osu').replace(/Version:.*/, `Version:${name}`);
	await choose(
		page,
		'three.osz',
		await zip({
			'a.osu': named('One'),
			'b.osu': named('Two'),
			'c.osu': sample('osu/mania_7k.osu').replace(/Version:.*/, 'Version:Three'),
			'audio.mp3': 'audio'
		})
	);
	const picker = page.getByRole('combobox', { name: 'Difficulty' });
	const shown = (name: string) =>
		expect(page.getByRole('img', { name: new RegExp(`^Notes of ${name} at`) })).toBeVisible();
	await expect(picker).toHaveText(/^One \(4K, \d+ circles?, \d+ long notes?, .* BPM\)\s*$/);
	await shown('One');
	// It goes round in both directions.
	await page.getByRole('button', { name: 'Previous difficulty' }).click();
	await expect(picker).toHaveText(/^Three \(7K/);
	await shown('Three');
	const next = page.getByRole('button', { name: 'Next difficulty' });
	await next.click();
	await next.click();
	await shown('Two');
	await picker.click();
	await page.getByRole('option', { name: /^Three/ }).click();
	await shown('Three');

	// To look at another one leaves the result, which a new name does not.
	await page.getByRole('button', { name: 'Convert to Quaver' }).click();
	const result = page.getByRole('region', { name: 'Converted successfully!' });
	await expect(result).toBeVisible();
	await next.click();
	await shown('One');
	await expect(result).toBeVisible();
	// The button of the row lies over its text.
	await page.getByRole('listitem').getByText('Two', { exact: true }).click({ force: true });
	const drawer = page.locator('.diff-drawer');
	await expect(drawer).toHaveCount(1);
	await shown('One');
	await drawer.getByRole('textbox', { name: 'Name' }).fill('Second');
	await expect(result).toHaveCount(0);
	await expect(page.getByRole('listitem').getByText('Second', { exact: true })).toBeVisible();
	await picker.click();
	await expect(page.getByRole('option', { name: /^Second/ })).toBeVisible();
	await page.keyboard.press('Escape');

	// The box of a row only ticks it.
	await page.getByRole('checkbox', { name: 'Convert One' }).uncheck();
	await expect(drawer).toHaveCount(1);
	await page.setViewportSize({ width: 320, height: 800 });
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
		.toBeLessThanOrEqual(320);
});

test('the options of one difficulty are open at a time, and the pressed row stays in place', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/osu-mania-to-quaver-map-converter/');
	const files: Record<string, string> = {};
	for (let i = 0; i < 4; i++)
		files[`${i}.osu`] = sample('osu/mania_4k.osu').replace(/Version:.*/, `Version:D${i}`);
	await choose(page, 'set.osz', await zip(files));
	const toggles = page.getByRole('button', { name: /^Options for / });
	await toggles.nth(0).click();
	const second = toggles.nth(1);
	await second.scrollIntoViewIfNeeded();
	const top = async () => (await second.boundingBox())!.y;
	const before = await top();
	await second.click();
	await expect(toggles.nth(0)).toHaveAttribute('aria-expanded', 'false');
	await expect(second).toHaveAttribute('aria-expanded', 'true');
	await expect(page.locator('.diff-drawer')).toHaveCount(1);
	// Also once the browser had time for its own correction.
	await page.waitForTimeout(300);
	expect(Math.abs((await top()) - before)).toBeLessThan(3);

	await page.getByRole('radio', { name: /Malody/ }).check();
	await expect(page.locator('.diff-drawer')).toHaveCount(0);
});

test('a map with one difficulty has no picker', async ({ page }) => {
	await page.goto('/');
	await choose(page, 'one.osz', await zip({ 'a.osu': sample('osu/mania_4k.osu') }));
	await expect(page.getByRole('heading', { name: '4K Sample' })).toBeVisible();
	await expect(page.getByRole('combobox', { name: 'Difficulty' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Next difficulty' })).toHaveCount(0);
});

test('everything works from the keyboard', async ({ page, browserName }) => {
	test.skip(browserName === 'webkit', 'Safari only tabs to buttons after a change in its settings');
	await page.goto('/');
	const chooser = page.waitForEvent('filechooser');
	await page.getByRole('button', { name: 'Choose files' }).focus();
	await page.keyboard.press('Enter');
	await (await chooser).setFiles({ name: 'a.osz', mimeType: '', buffer: await osz() });
	await expect(page.getByRole('form', { name: 'Conversion options' })).toBeFocused();
	await page.keyboard.press('Tab');
	await page.keyboard.press('Space');
	await expect(page.getByRole('radio', { name: /Quaver/ })).toBeChecked();
	await page.getByRole('textbox', { name: 'Title', exact: true }).focus();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('region', { name: 'Converted successfully!' })).toBeFocused();
});

test('every conversion has its own page', async ({ page }) => {
	// It opens 26 pages, which takes WebKit a while.
	test.slow();
	const sitemap = await (await page.request.get('/sitemap.xml')).text();

	await page.goto('/');
	const homeTitle = await page.title();
	const homeDescription = (await page.locator('meta[name=description]').getAttribute('content'))!;
	expect(homeTitle.length).toBeLessThanOrEqual(60);
	expect(homeDescription.length).toBeLessThanOrEqual(155);
	const homeLd = JSON.parse(
		(await page.locator('script[type="application/ld+json"]').textContent())!
	);
	expect(homeLd['@graph'].map((node: { '@type': string }) => node['@type'])).toEqual([
		'WebSite',
		'WebApplication'
	]);

	await page.goto('/help/');
	const helpTitle = await page.title();
	const helpDescription = (await page.locator('meta[name=description]').getAttribute('content'))!;
	expect(helpTitle.length).toBeLessThanOrEqual(60);
	expect(helpDescription.length).toBeLessThanOrEqual(155);
	const helpLd = JSON.parse(
		(await page.locator('script[type="application/ld+json"]').textContent())!
	);
	expect(helpLd['@type']).toBe('FAQPage');

	for (const { slug, from, to, kind } of pairs) {
		const response = await page.goto(`/${slug}/`);
		expect(response?.ok()).toBe(true);
		const address = await page.locator('link[rel=canonical]').getAttribute('href');
		expect(sitemap).toContain(`<loc>${address}</loc>`);
		const data = await page.locator('script[type="application/ld+json"]').textContent();
		expect(JSON.parse(data!)['@graph'][0].url).toBe(address);
		const title = await page.title();
		const description = (await page.locator('meta[name=description]').getAttribute('content'))!;
		expect(title.length, slug).toBeLessThanOrEqual(60);
		expect(description.length, slug).toBeLessThanOrEqual(155);
		for (const game of [games[from].name, games[to].name]) {
			expect(title, `${slug} title`).toContain(game);
			expect(description, `${slug} description`).toContain(game);
		}
		if (kind === 'skin') {
			expect(description, `${slug} description`).toMatch(/skin/i);
			expect(description, `${slug} description`).not.toContain('also converts maps');
		}
		const related = page.getByRole('navigation', { name: 'Related converters' }).locator('a');
		expect(await related.count(), `${slug} related`).toBe(2);
		for (const href of await related.evaluateAll((els) =>
			els.map((el) => el.getAttribute('href')!)
		))
			expect((await page.request.get(href)).ok(), `${slug} -> ${href}`).toBe(true);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	}
});

test('the help page has the licences, and the converter is one click away', async ({ page }) => {
	await page.goto('/');
	await page.getByRole('link', { name: 'Help', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Help' })).toBeVisible();
	const licences = await page
		.getByRole('link', { name: 'Open-source, MIT or Apache 2.0' })
		.getAttribute('href');
	expect((await page.request.get(licences!)).ok()).toBe(true);
	await page.getByRole('link', { name: 'Return' }).click();
	await expect(page.getByRole('button', { name: 'Choose files' })).toBeVisible();
});

test('nothing is wider than the screen', async ({ page }) => {
	for (const width of [320, 390, 768, 1280]) {
		await page.setViewportSize({ width, height: 800 });
		await page.goto('/');
		await choose(page, 'set.osz', await osz());
		await page.getByRole('radio', { name: /Quaver/ }).check();
		await page.getByRole('button', { name: 'Convert to Quaver' }).click();
		await expect(page.getByRole('link', { name: /^Download/ })).toBeVisible();
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);
		expect(overflow, `at ${width}`).toBeLessThanOrEqual(0);
	}
});

test('a map still fits when the window gets narrower', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/');
	await choose(page, 'set.osz', await osz());
	await expect(page.getByRole('group', { name: 'Details' })).toBeVisible();
	for (const width of [820, 390, 320]) {
		await page.setViewportSize({ width, height: 800 });
		await expect
			.poll(() => page.evaluate(() => document.documentElement.scrollWidth), `at ${width}`)
			.toBeLessThanOrEqual(width);
	}
});

test('a converter that does not load is explained', async ({ page }) => {
	await page.route('**/*.wasm', (route) => route.abort());
	await page.goto('/');
	await choose(page, 'set.osz', await osz());
	await expect(page.getByRole('alert')).toContainText('could not load');
	await page.unroute('**/*.wasm');
	await choose(page, 'set.osz', await osz());
	await expect(page.getByRole('radio', { name: /Quaver/ })).toBeVisible();
});

/** Every song of a pack gets its own title. */
const pack = (songs: number, media: string | Buffer = 'audio') =>
	zip(
		Object.fromEntries(
			Array.from({ length: songs }, (_, i) => [
				[`${i}/a.osu`, sample('osu/mania_4k.osu').replace('Title:Sample 4K', `Title:Song ${i}`)],
				[`${i}/audio.mp3`, media]
			]).flat()
		)
	);

async function names(download: Download): Promise<string[]> {
	const file = new Blob([readFileSync(await download.path())]);
	return (await new ZipReader(new BlobReader(file)).getEntries()).map(({ filename }) => filename);
}

for (const storage of ['the storage of the browser', 'memory'])
	test(`several files are converted together, in ${storage}`, async ({ page }) => {
		if (storage === 'memory')
			await page.route('**/*.js', async (route) => {
				const response = await route.fetch();
				const body = await response.text();
				await route.fulfill({
					response,
					body: body.replaceAll('navigator.storage.getDirectory', 'navigator.storage.missing')
				});
			});
		await page.goto('/');
		await page.waitForLoadState('networkidle');
		await page.getByLabel('Map or skin files').setInputFiles([
			{ name: 'pack.zip', mimeType: '', buffer: await pack(3) },
			{
				name: 'nine.osz',
				mimeType: '',
				buffer: await zip({
					'9.osu': sample('osu/mania_4k.osu').replace('CircleSize:4', 'CircleSize:9')
				})
			},
			{ name: 'broken.osz', mimeType: '', buffer: Buffer.from('PK nothing') }
		]);
		await expect(page.getByRole('heading', { name: '4 of 4 chosen' })).toBeVisible();
		await expect(page.getByText('1 file could not be opened')).toBeVisible();
		await page.getByRole('radio', { name: /Etterna/ }).check();
		await expect(
			page.getByRole('checkbox', { name: /Etterna only has 4K to 8K maps/ })
		).toBeDisabled();
		await expect(page.getByRole('heading', { name: '3 of 4 chosen' })).toBeVisible();
		await page.getByRole('checkbox', { name: /Song 1/ }).uncheck();
		await page.getByRole('textbox', { name: 'Pack' }).fill('Mine');
		const download = page.waitForEvent('download');
		await page.getByRole('button', { name: 'Convert 2 to Etterna' }).click();
		const outcome = page.getByRole('region', { name: '2 of 2 converted for Etterna' });
		await expect(outcome).toBeFocused();

		const file = await download;
		expect(file.suggestedFilename()).toBe('Watari for Etterna.zip');
		expect(await names(file)).toEqual(
			[0, 2].flatMap((n) => [
				`Songs/Mine/Watari - Song ${n}/Watari - Song ${n}.ssc`,
				`Songs/Mine/Watari - Song ${n}/audio.mp3`
			])
		);

		// Each can be edited, and the result has the changes.
		await page.getByRole('button', { name: /^Edit Watari - Song 2/ }).click();
		await expect(page.getByRole('form', { name: 'Conversion options' })).toBeFocused();
		await expect(page.getByRole('button', { name: /^Convert/ })).toHaveCount(0);
		await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Mine');
		await page.getByRole('button', { name: 'Done' }).click();
		await expect(page.getByRole('button', { name: /^Edit Watari - Mine/ })).toBeFocused();
		await expect(page.getByText(/, edited$/)).toHaveCount(1);
		await expect(page.getByRole('link', { name: /^Download/ })).toHaveCount(0);
		await page.getByRole('checkbox', { name: /Song 0/ }).uncheck();
		const second = page.waitForEvent('download');
		await page.getByRole('button', { name: 'Convert 1 to Etterna' }).click();
		expect(await names(await second)).toEqual([
			'Songs/Mine/Watari - Mine/Watari - Mine.ssc',
			'Songs/Mine/Watari - Mine/audio.mp3'
		]);

		// Without any difficulty there is nothing to convert.
		await page.getByRole('button', { name: /^Edit Watari - Mine/ }).click();
		await page.getByRole('checkbox', { name: /^Convert / }).uncheck();
		await page.getByRole('button', { name: 'Back to all 4' }).click();
		await expect(page.getByRole('checkbox', { name: /Mine/ })).toBeDisabled();
		await expect(page.getByText('No difficulty is chosen')).toBeVisible();
	});

/** The second song of a pack fails. */
const failSecond = (page: Page) =>
	page.addInitScript(() => {
		const { postMessage } = Worker.prototype;
		Worker.prototype.postMessage = function (data: { item?: { song?: number } }) {
			if (data.item?.song === 1) data.item.song = 99;
			postMessage.call(this, data);
		};
	});

test('what fails in a batch is listed after it', async ({ page }) => {
	await failSecond(page);
	await page.goto('/');
	await choose(page, 'pack.zip', await pack(2));
	await page.getByRole('radio', { name: /Etterna/ }).check();
	await page.getByRole('button', { name: 'Convert 2 to Etterna' }).click();
	const outcome = page.getByRole('region', { name: '1 of 2 converted for Etterna' });
	await expect(outcome.getByRole('listitem').filter({ hasText: 'Song 1' })).toContainText('Failed');
});

test('the dialog after a conversion of several does not cover what failed', async ({ page }) => {
	await failSecond(page);
	await page.goto('/');
	await choose(page, 'pack.zip', await pack(2));
	await page.getByRole('radio', { name: /Etterna/ }).check();
	await page.getByRole('button', { name: 'Convert 2 to Etterna' }).click();
	await expect(page.getByRole('region', { name: '1 of 2 converted for Etterna' })).toBeFocused();
	await expect(doneDialog(page)).toBeHidden();
	await page.getByRole('checkbox', { name: /Song 1/ }).uncheck();
	await page.getByRole('button', { name: 'Convert 1 to Etterna' }).click();
	await expect(doneDialog(page)).toContainText('1 of 1 converted for Etterna');
});

test('the background and the banner can be chosen and removed', async ({ page }) => {
	await page.goto('/');
	const picture = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64'
	);
	await choose(
		page,
		'set.osz',
		await zip({ '4.osu': sample('osu/mania_4k.osu'), 'bg.jpg': picture })
	);
	await page.getByRole('radio', { name: /Quaver/ }).check();
	// They are in the options of each difficulty, and nowhere else.
	const background = page.getByRole('group', { name: 'Background' });
	await expect(background).toHaveCount(0);
	await page.getByRole('button', { name: /^Options for / }).click();
	const banner = page.getByRole('group', { name: 'Banner' });
	await expect(background.locator('canvas')).toBeVisible();
	const backdrop = page.locator('canvas.sticky');
	await expect(backdrop).toBeVisible();
	await expect(background).toContainText('bg.jpg');
	// Without a banner it is the background.
	await expect(banner).toContainText('bg.jpg');
	await expect(banner.locator('canvas')).toBeVisible();

	const file = (name: string, buffer: Buffer) => ({ name, mimeType: 'image/png', buffer });
	await page.getByLabel('Banner file').setInputFiles(file('text.png', Buffer.from('text')));
	await expect(page.getByRole('alert')).toHaveText('text.png is not a PNG or JPEG picture.');
	await page.getByLabel('Banner file').setInputFiles(file('mine.png', picture));
	await expect(banner.locator('canvas')).toBeVisible();
	await expect(page.getByRole('alert')).toBeEmpty();
	await background.getByRole('button', { name: 'Remove background' }).click();
	await expect(background).toContainText('None');
	await expect(backdrop).toHaveCount(0);
	await expect(background.getByRole('button', { name: 'Choose background' })).toBeFocused();

	const convert = async () => {
		const download = page.waitForEvent('download');
		await page.getByRole('button', { name: 'Convert to Quaver' }).click();
		return names(await download);
	};
	const without = await convert();
	expect(without).toContain('mine.png');
	expect(without).not.toContain('bg.jpg');
	await background.getByRole('button', { name: 'Undo background' }).click();
	await expect(page.getByRole('link', { name: /^Download/ })).toHaveCount(0);
	expect(await convert()).toEqual(expect.arrayContaining(['mine.png', 'bg.jpg']));
	// To remove the background is not to remove the banner, which was the same picture.
	await banner.getByRole('button', { name: 'Undo banner' }).click();
	await background.getByRole('button', { name: 'Remove background' }).click();
	await expect(background).toContainText('None');
	await expect(banner).toContainText('bg.jpg');
	await expect(banner.locator('canvas')).toBeVisible();
	expect(await convert()).toContain('bg.jpg');
	await background.getByRole('button', { name: 'Undo background' }).click();
	// Without a banner of its own it does not get the background.
	await page.getByLabel('Banner file').setInputFiles(file('mine.png', picture));
	await banner.getByRole('button', { name: 'Remove banner' }).click();
	expect(await convert()).not.toContain('mine.png');

	// Etterna has one of each for a song.
	await page.getByRole('radio', { name: /Etterna/ }).check();
	const media = page.getByRole('group', { name: 'Media' });
	await expect(background).toHaveCount(1);
	await expect(media.getByRole('group', { name: 'Background' })).toContainText('bg.jpg');
	await expect(media.getByRole('group', { name: 'Banner' })).toContainText('bg.jpg');
	// It would find the picture and take it for the background again, so both go.
	await background.getByRole('button', { name: 'Remove background' }).click();
	await expect(media.getByRole('group', { name: 'Banner' })).toContainText('None');
});

test('OD and HP can be chosen for osu!mania, and empty fields count as 8', async ({ page }) => {
	await page.goto('/quaver-to-osu-mania-map-converter/');
	await choose(page, 'set.qp', await zip({ 'a.qua': sample('quaver/4K.qua') }));
	await page.getByRole('spinbutton', { name: 'OD' }).fill('7.5');
	await page.getByRole('spinbutton', { name: 'HP' }).fill('');
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Convert to osu!mania' }).click();
	const file = new Blob([readFileSync(await (await download).path())]);
	const [map] = await new ZipReader(new BlobReader(file)).getEntries();
	const text = map && !map.directory ? await map.getData(new TextWriter()) : '';
	expect(text).toMatch(/OverallDifficulty: ?7\.5\s/);
	expect(text).toMatch(/HPDrainRate: ?8\s/);
	// Etterna has neither.
	await page.getByRole('radio', { name: /Etterna/ }).check();
	await expect(page.getByRole('spinbutton', { name: 'OD' })).toHaveCount(0);
});

test('a batch can be cancelled and started again', async ({ page }) => {
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(page, 'pack.zip', await pack(60, Buffer.alloc(300_000, 'x')));
	await page.getByRole('button', { name: 'Convert 60 to Quaver' }).click();
	await page.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.getByRole('form', { name: 'Conversion options' })).toBeFocused();
	await expect(page.getByRole('link', { name: /^Download/ })).toHaveCount(0);
	await page.getByRole('button', { name: 'Choose none' }).click();
	const none = page.getByRole('button', { name: 'Convert 0 to Quaver' });
	await expect(none).toBeDisabled();
	await none.press('Enter');
	await expect(page.getByRole('alert')).toHaveText('Choose at least one map or skin.');
	await page.getByRole('checkbox', { name: /Song 7,?\b/ }).check();
	await page.getByRole('button', { name: 'Convert 1 to Quaver' }).click();
	await expect(page.getByRole('region', { name: '1 of 1 converted' })).toBeVisible();
});

test('a batch without enough room warns first', async ({ page }) => {
	await page.route('**/*.js', async (route) => {
		const response = await route.fetch();
		const body = await response.text();
		await route.fulfill({
			response,
			body: body.replaceAll('navigator.storage.estimate()', '({ quota: 1000, usage: 0 })')
		});
	});
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(page, 'pack.zip', await pack(2, Buffer.alloc(4000, 'x')));
	const warning = page.getByText('The conversion will probably stop before the end.');
	const stored = await page.evaluate(() =>
		navigator.storage.getDirectory().then(
			() => true,
			() => false
		)
	);
	if (stored) {
		await expect(warning).toBeVisible();
		// It comes back with other files.
		await choose(page, 'pack.zip', await pack(3, Buffer.alloc(4000, 'x')));
		await expect(page.getByRole('heading', { name: '3 of 3 chosen' })).toBeVisible();
		await expect(warning).toHaveCount(1);
	}
	await page.getByRole('button', { name: 'Choose none' }).click();
	await expect(warning).toHaveCount(0);
});

test('a batch is not wider than the screen', async ({ page }) => {
	for (const width of [320, 390, 1280]) {
		await page.setViewportSize({ width, height: 800 });
		await page.goto('/osu-mania-to-quaver-map-converter/');
		await choose(page, 'pack.zip', await pack(3));
		await page.getByRole('button', { name: 'Convert 3 to Quaver' }).click();
		await expect(page.getByRole('link', { name: /^Download/ })).toBeVisible();
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);
		expect(overflow, `at ${width}`).toBeLessThanOrEqual(0);
	}
});

test('reloading while scrolled down restores scroll before hydration', async ({ page }) => {
	await page.goto('/');
	await page.waitForLoadState('networkidle');
	await expect.poll(() => page.evaluate(() => history.scrollRestoration)).toBe('manual');
	await page.evaluate(() => window.scrollTo(0, 600));
	expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(400);
	// Without its scripts only the browser can restore scroll. They are taken out of the page, since
	// WebKit has the files in memory and would not ask for them. location.reload() because
	// Playwright's page.reload() sends WebKit's ReloadExpiredOnly which does not save scroll.
	await page.route('/', async (route) => {
		const response = await route.fetch();
		const body = (await response.text()).replace(/<script[^]*?<\/script>/g, '');
		await route.fulfill({ response, body });
	});
	await Promise.all([
		page.waitForEvent('load'),
		page.evaluate(() => {
			setTimeout(() => location.reload(), 0);
		})
	]);
	expect(await page.locator('script').count()).toBe(0);
	expect(await page.evaluate(() => history.scrollRestoration)).toBe('auto');
	await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(400);
});

test('difficulty cards open override drawers, show inline OD/HP, and reset cleanly', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/quaver-to-osu-mania-map-converter/');
	await choose(
		page,
		'set.qp',
		await zip({
			'4.qua': sample('quaver/4K.qua'),
			'7.qua': sample('quaver/7K.qua'),
			'audio.mp3': 'audio'
		})
	);
	// Inline muted OD and HP show for osu!mania target.
	await expect(page.getByText(/4K, .* circles, .* long notes, .* BPM, OD 8, HP 8/)).toBeVisible();

	// Expand the first difficulty's override drawer.
	const toggle = page.getByRole('button', { name: /^Options for / }).first();
	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	const reset = page.getByRole('button', { name: 'Reset', exact: true });
	await expect(reset).toBeDisabled();

	const drawer = page.locator('.diff-drawer');
	await drawer.getByRole('spinbutton', { name: 'OD' }).fill('6');
	await drawer.getByRole('spinbutton', { name: 'HP' }).fill('5.5');
	await drawer.getByRole('textbox', { name: 'Creator' }).fill('Guest');
	await drawer.getByRole('spinbutton', { name: 'Offset in ms' }).fill('120');
	await drawer.getByRole('textbox', { name: 'Preview time' }).fill('0:05');
	await expect(page.getByText(/OD 6, HP 5\.5, Guest, \+120 ms, preview 0:05/)).toBeVisible();
	await expect(reset).toBeEnabled();

	// Fits at 320 px wide with the drawer open.
	await page.setViewportSize({ width: 320, height: 800 });
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
		.toBeLessThanOrEqual(320);

	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Convert to osu!mania' }).click();
	const entries = await new ZipReader(
		new BlobReader(new Blob([readFileSync(await (await download).path())]))
	).getEntries();
	const osuFiles = entries.filter((entry) => !entry.directory && entry.filename.endsWith('.osu'));
	const texts = await Promise.all(
		osuFiles.map((entry) => !entry.directory && entry.getData(new TextWriter()))
	);
	const guest = texts.find((text) => text && text.includes('Creator:Guest'));
	expect(guest).toContain('OverallDifficulty:6');
	expect(guest).toContain('HPDrainRate:5.5');
	expect(guest).toContain('PreviewTime: 5000');

	await reset.click();
	await expect(reset).toBeDisabled();
	await expect(page.getByText(/OD 6/)).toHaveCount(0);
});

test('preview time, target-specific fields, and scroll/sound selects work', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(page, 'set.osz', await osz());

	// Set preview button is removed; set Preview time directly in Timing & gameplay.
	await expect(page.getByRole('button', { name: 'Set preview' })).toHaveCount(0);
	const timingGroup = page.getByRole('group', { name: 'Timing & gameplay' });
	await timingGroup.getByRole('textbox', { name: 'Preview time' }).fill('0:05');
	await expect(timingGroup.getByRole('textbox', { name: 'Preview time' })).toHaveValue('0:05');

	// Quaver shows Source, Tags, Genre and Hitsounds & keysounds, not Subtitle or OD/HP/lead-in.
	await expect(page.getByRole('textbox', { name: 'Source' })).toBeVisible();
	await expect(page.getByRole('textbox', { name: 'Tags' })).toBeVisible();
	await expect(page.getByRole('textbox', { name: 'Genre' })).toBeVisible();
	await expect(page.getByRole('textbox', { name: 'Subtitle' })).toHaveCount(0);
	await expect(page.getByRole('spinbutton', { name: 'Audio lead-in in ms' })).toHaveCount(0);

	await page.getByRole('textbox', { name: 'Source' }).fill('Album');
	await page.getByRole('textbox', { name: 'Tags' }).fill('one two');
	await page.getByRole('textbox', { name: 'Genre' }).fill('Electronic');
	await page.getByRole('combobox', { name: 'Scroll' }).click();
	await page.getByRole('option', { name: 'Constant speed', exact: true }).click();
	await page.getByRole('combobox', { name: 'Hitsounds & keysounds' }).click();
	await page.getByRole('option', { name: 'Hitsounds only', exact: true }).click();

	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Convert to Quaver' }).click();
	const entries = await new ZipReader(
		new BlobReader(new Blob([readFileSync(await (await download).path())]))
	).getEntries();
	const qua = entries.find((entry) => !entry.directory && entry.filename.endsWith('.qua'));
	const text = qua && !qua.directory ? await qua.getData(new TextWriter()) : '';
	expect(text).toContain('SongPreviewTime: 5000');
	expect(text).toContain('Source: Album');
	expect(text).toContain('Tags: one two');
	expect(text).toContain('Genre: Electronic');
	expect(text).toContain('BPMDoesNotAffectScrollVelocity: true');

	// Switching to Etterna shows Subtitle and Pack, hides Source, Tags and Hitsounds & keysounds.
	await page.getByRole('radio', { name: /Etterna/ }).check();
	await expect(page.getByRole('textbox', { name: 'Subtitle' })).toBeVisible();
	await expect(page.getByRole('textbox', { name: 'Pack' })).toBeVisible();
	await expect(page.getByRole('textbox', { name: 'Source' })).toHaveCount(0);
	await expect(page.getByRole('textbox', { name: 'Tags' })).toHaveCount(0);
	await expect(page.getByRole('combobox', { name: 'Hitsounds & keysounds' })).toHaveCount(0);
});

test('batch settings propagate and can be overridden per song', async ({ page }) => {
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(page, 'pack.zip', await pack(2));

	const allGroup = page.getByRole('group', { name: 'For all maps' });
	await expect(allGroup).toBeVisible();
	await allGroup.getByRole('combobox', { name: 'Scroll' }).click();
	await page.getByRole('option', { name: 'Constant speed', exact: true }).click();

	// Override song 0 back to Scroll velocity inside in-place edit.
	await page.getByRole('button', { name: /^Edit Watari - Song 0/ }).click();
	const timingGroup = page.getByRole('group', { name: 'Timing & gameplay' });
	await expect(timingGroup.getByRole('combobox', { name: 'Scroll' })).toHaveText('Default');
	await timingGroup.getByRole('combobox', { name: 'Scroll' }).click();
	await page.getByRole('option', { name: 'Scroll velocity', exact: true }).click();
	await page.getByRole('button', { name: 'Done' }).click();

	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Convert 2 to Quaver' }).click();
	const outer = await new ZipReader(
		new BlobReader(new Blob([readFileSync(await (await download).path())]))
	).getEntries();
	const readSong = async (part: string) => {
		const entry = outer.find((item) => !item.directory && item.filename.includes(part));
		const blob = entry && !entry.directory ? await entry.getData(new BlobWriter()) : new Blob();
		const inner = await new ZipReader(new BlobReader(blob)).getEntries();
		const qua = inner.find((item) => !item.directory && item.filename.endsWith('.qua'));
		return qua && !qua.directory ? qua.getData(new TextWriter()) : '';
	};
	expect(await readSong('Song 0')).not.toContain('BPMDoesNotAffectScrollVelocity: true');
	expect(await readSong('Song 1')).toContain('BPMDoesNotAffectScrollVelocity: true');
});

test('audio replacement, flac rejection, direct drop zones and per-difficulty audio override', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/osu-mania-to-quaver-map-converter/');
	const picture = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64'
	);
	const mp3 = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 1, 2, 3]);
	const wav = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
	const flac = Buffer.from([0x66, 0x4c, 0x61, 0x43, 0, 0, 0, 0x22]);

	await choose(
		page,
		'set.osz',
		await zip({
			'4.osu': sample('osu/mania_4k.osu'),
			'7.osu': sample('osu/mania_7k.osu'),
			'audio.mp3': mp3,
			'bg.jpg': picture
		})
	);

	const audioGroup = page.getByRole('group', { name: 'Audio', exact: true });
	const options = page.getByRole('button', { name: /^Options for / });
	await options.nth(0).click();
	const bgGroup = page.getByRole('group', { name: 'Background' });
	await expect(audioGroup).toContainText('audio.mp3');

	// Rejects .flac via file input.
	await page.getByLabel('Audio file').setInputFiles({
		name: 'song.flac',
		mimeType: 'audio/flac',
		buffer: flac
	});
	await expect(page.getByRole('alert')).toHaveText(
		'song.flac is not an MP3, OGG or WAV audio file.'
	);

	// Direct drop onto Background media box replaces bg without opening a new map.
	await bgGroup.locator('[data-dropzone]').evaluate(
		(zone, bytes) => {
			const dt = new DataTransfer();
			dt.items.add(new File([new Uint8Array(bytes)], 'dropped-bg.png', { type: 'image/png' }));
			zone.dispatchEvent(
				new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt })
			);
			zone.dispatchEvent(
				new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
			);
			zone.dispatchEvent(
				new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })
			);
		},
		[...picture]
	);
	await expect(bgGroup).toContainText('dropped-bg.png');
	await bgGroup.getByRole('button', { name: 'Apply to all: Background' }).click();
	await options.nth(0).click();
	await expect(page.getByRole('radio', { name: /Quaver/ })).toBeChecked();

	// Direct drop onto Audio media box replaces song audio.
	await audioGroup.locator('[data-dropzone]').evaluate(
		(zone, bytes) => {
			const dt = new DataTransfer();
			dt.items.add(new File([new Uint8Array(bytes)], 'dropped.mp3', { type: 'audio/mpeg' }));
			zone.dispatchEvent(
				new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt })
			);
			zone.dispatchEvent(
				new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
			);
			zone.dispatchEvent(
				new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })
			);
		},
		[...mp3]
	);
	await expect(audioGroup).toContainText('dropped.mp3');

	// Remove and undo song audio.
	await audioGroup.getByRole('button', { name: 'Remove audio' }).click();
	await expect(audioGroup).toContainText('None');
	await expect(audioGroup.getByRole('button', { name: 'Choose audio' })).toBeFocused();
	await audioGroup.getByRole('button', { name: 'Undo audio' }).click();
	await expect(audioGroup).toContainText('audio.mp3');

	// Replace song audio via file input, then set a per-difficulty override in the drawer.
	await page.getByLabel('Audio file').setInputFiles({
		name: 'song-new.mp3',
		mimeType: 'audio/mpeg',
		buffer: mp3
	});
	await expect(audioGroup).toContainText('song-new.mp3');

	await page
		.getByRole('button', { name: /^Options for / })
		.nth(1)
		.click();
	const drawer = page.locator('.diff-drawer');
	await drawer.getByLabel('Audio override file').setInputFiles({
		name: 'diff-alt.wav',
		mimeType: 'audio/wav',
		buffer: wav
	});
	await expect(drawer).toContainText('diff-alt.wav');
	await expect(page.getByText(/custom audio/)).toBeVisible();

	// Fits at 320 px wide with media boxes and open override drawer.
	await page.setViewportSize({ width: 320, height: 800 });
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
		.toBeLessThanOrEqual(320);

	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Convert to Quaver' }).click();
	const outputNames = await names(await download);
	expect(outputNames).toEqual(
		expect.arrayContaining(['song-new.mp3', 'diff-alt.wav', 'dropped-bg.png'])
	);
	expect(outputNames).not.toContain('audio.mp3');
	expect(outputNames).not.toContain('bg.jpg');

	// Reset clears the per-difficulty audio override.
	await drawer.getByRole('button', { name: 'Reset', exact: true }).click();
	await expect(page.getByText(/custom audio/)).toHaveCount(0);
});

test('audio box click plays preview with icon replace button, and convert button is not sticky', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/osu-mania-to-quaver-map-converter/');

	const rate = 8000;
	const samples = Math.floor(rate * 10);
	const dataBytes = samples * 2;
	const wav = Buffer.alloc(44 + dataBytes);
	wav.write('RIFF', 0);
	wav.writeUInt32LE(36 + dataBytes, 4);
	wav.write('WAVEfmt ', 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(rate, 24);
	wav.writeUInt32LE(rate * 2, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write('data', 36);
	wav.writeUInt32LE(dataBytes, 40);
	for (let i = 0; i < samples; i++)
		wav.writeInt16LE(Math.round(Math.sin((i / rate) * 440 * Math.PI * 2) * 8000), 44 + i * 2);

	await choose(
		page,
		'set.osz',
		await zip({
			'4.osu': sample('osu/mania_4k.osu'),
			'7.osu': sample('osu/mania_7k.osu'),
			'audio.wav': wav
		})
	);

	// Loaded audio box has a solid border (no dashed lines) and a centered icon-only Play button.
	const audioGroup = page.getByRole('group', { name: 'Audio' });
	const playBtn = audioGroup.getByRole('button', { name: 'Play audio preview' });
	await expect(playBtn).toBeVisible();
	await expect(playBtn).toHaveText('');
	await expect(audioGroup).toContainText('audio.mp3');
	await expect(audioGroup.getByRole('button', { name: 'Choose audio' })).toBeVisible();
	expect(
		await audioGroup.locator('.media-box').evaluate((el) => getComputedStyle(el).borderTopStyle)
	).toBe('solid');

	await playBtn.click();
	const pauseBtn = audioGroup.getByRole('button', { name: 'Pause audio preview' });
	await expect(pauseBtn).toHaveAttribute('aria-pressed', 'true');
	await pauseBtn.click();
	await expect(playBtn).toHaveAttribute('aria-pressed', 'false');

	// Convert button wrapper is no longer sticky.
	const convert = page.getByRole('button', { name: 'Convert to Quaver' });
	expect(await convert.evaluate((el) => getComputedStyle(el.parentElement!).position)).not.toBe(
		'sticky'
	);

	// Fits at 320 px wide.
	await page.setViewportSize({ width: 320, height: 800 });
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
		.toBeLessThanOrEqual(320);
});

test('audio or a picture that misses its box leaves the map and its edits open', async ({
	page
}) => {
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(page, 'set.osz', await osz());
	const title = page.getByRole('textbox', { name: 'Title', exact: true });
	await title.fill('Edited');
	const files = await page.evaluateHandle(() => {
		const data = new DataTransfer();
		data.items.add(new File(['ID3'], 'new.mp3'));
		data.items.add(new File(['x'], 'new.png'));
		return data;
	});
	await page.dispatchEvent('legend:text("Media")', 'drop', { dataTransfer: files });
	await expect(page.getByRole('alert')).toHaveText('Drop audio and pictures on their box.');
	await expect(title).toHaveValue('Edited');
});

test('what the difficulties do not agree on is in the options of each, and can be applied to all', async ({
	page
}) => {
	const tagged = (path: string, tags: string, preview: string) =>
		sample(path)
			.replace(/^Tags:.*$/m, `Tags:${tags}`)
			.replace(/^PreviewTime:.*$/m, `PreviewTime: ${preview}`);
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(
		page,
		'set.osz',
		await zip({
			'4.osu': tagged('osu/mania_4k.osu', 'alpha one', '65300'),
			'7.osu': tagged('osu/mania_7k.osu', 'beta two', '9000')
		})
	);
	const details = page.getByRole('group', { name: 'Details' });
	const timing = page.getByRole('group', { name: 'Timing & gameplay' });
	await expect(details.getByRole('textbox', { name: 'Creator' })).toHaveValue('Watari');
	await expect(details.getByRole('textbox', { name: 'Tags' })).toHaveCount(0);
	await expect(timing.getByRole('textbox', { name: 'Preview time' })).toHaveCount(0);
	await details.getByRole('textbox', { name: 'Source' }).fill('Album');
	const field = async (at: number, name: string) =>
		(await optionsOf(page, at)).getByRole('textbox', { name });
	const tags = (at: number) => field(at, 'Tags');
	const preview = (at: number) => field(at, 'Preview time');
	const press = async (at: number, name: string) =>
		(await optionsOf(page, at)).getByRole('button', { name, exact: true });
	await expect(await tags(0)).toHaveValue('alpha one');
	await expect(await tags(1)).toHaveValue('beta two');
	await expect(await preview(0)).toHaveValue('1:05');
	await expect(await press(0, 'Reset')).toBeDisabled();
	// It is only offered for what was changed.
	const offers = page.getByRole('button', { name: /^Apply to all/ });
	await expect(offers).toHaveCount(0);
	const convert = async () => {
		const download = page.waitForEvent('download');
		await page.getByRole('button', { name: 'Convert to Quaver' }).click();
		const file = new Blob([readFileSync(await (await download).path())]);
		const texts: string[] = [];
		for (const entry of await new ZipReader(new BlobReader(file)).getEntries())
			if (!entry.directory && entry.filename.endsWith('.qua'))
				texts.push(await entry.getData(new TextWriter()));
		return texts;
	};
	const own = await convert();
	expect(own.map((text) => /^Tags: (.*)$/m.exec(text)?.[1])).toEqual(['alpha one', 'beta two']);
	for (const text of own) expect(text).toMatch(/^Source: Album$/m);
	// The field has no milliseconds, but the map keeps them.
	const previews = (texts: string[]) =>
		texts.map((text) => /^SongPreviewTime: (.*)$/m.exec(text)?.[1]);
	expect(previews(own)).toEqual(['65300', '9000']);

	await (await tags(1)).fill('same');
	const apply = await press(1, 'Apply to all: Tags');
	// It lies in its field, at the end.
	const [button, box] = [(await apply.boundingBox())!, (await (await tags(1)).boundingBox())!];
	expect(button.x).toBeGreaterThan(box.x + box.width / 2);
	expect(button.x + button.width).toBeLessThan(box.x + box.width);
	expect(button.y).toBeGreaterThan(box.y);
	expect(button.y + button.height).toBeLessThan(box.y + box.height);
	await apply.focus();
	await page.keyboard.press('Enter');
	await expect(apply).toHaveCount(0);
	await expect(await tags(1)).toBeFocused();
	await expect(await tags(0)).toHaveValue('same');
	await expect(await press(0, 'Apply to all: Tags')).toHaveCount(0);
	await (await preview(0)).fill('0:07');
	await (await press(0, 'Apply to all: Preview time')).click();
	await expect(await preview(1)).toHaveValue('0:07');
	const same = await convert();
	for (const text of same) expect(text).toMatch(/^Tags: same$/m);
	expect(previews(same)).toEqual(['7000', '7000']);

	// The button of the song leaves the difficulties alone, and theirs brings back what they had.
	const reset = page.getByRole('button', { name: 'Reset details, timing and media' });
	await reset.click();
	await expect(reset).toBeDisabled();
	await expect(details.getByRole('textbox', { name: 'Source' })).toHaveValue('');
	await expect(await tags(1)).toHaveValue('same');
	await (await press(1, 'Reset')).click();
	await expect(await tags(1)).toHaveValue('beta two');
	await expect(await preview(1)).toHaveValue('0:09');

	await page.setViewportSize({ width: 320, height: 800 });
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
		.toBeLessThanOrEqual(320);
});

test('an emptied name or creator is the one the difficulty came with, and Reset brings both back', async ({
	page
}) => {
	const map = (name: string, creator: string, audio: string) =>
		sample('osu/mania_4k.osu')
			.replace(/^Version:.*$/m, `Version:${name}`)
			.replace(/^Creator:.*$/m, `Creator:${creator}`)
			.replace(/^AudioFilename:.*$/m, `AudioFilename: ${audio}`);
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(
		page,
		'set.osz',
		await zip({
			'a.osu': map('Hard', 'Ann', 'audio.mp3'),
			'b.osu': map('Easy', 'Bob', 'Audio.mp3'),
			'audio.mp3': 'audio'
		})
	);
	// It is one file, whatever the case of its name, so the song has the audio and the preview time.
	const media = page.getByRole('group', { name: 'Media' });
	await expect(media.getByRole('group', { name: 'Audio' })).toContainText('audio.mp3');
	const timing = page.getByRole('group', { name: 'Timing & gameplay' });
	await expect(timing.getByRole('textbox', { name: 'Preview time' })).toBeVisible();

	const drawer = await optionsOf(page, 0);
	const name = drawer.getByRole('textbox', { name: 'Name' });
	const creator = drawer.getByRole('textbox', { name: 'Creator' });
	const reset = drawer.getByRole('button', { name: 'Reset', exact: true });
	await expect(reset).toBeDisabled();
	await name.fill('Renamed');
	await reset.click();
	await expect(name).toHaveValue('Hard');
	await expect(reset).toBeDisabled();

	await name.fill('');
	await creator.fill('');
	const apply = drawer.getByRole('button', { name: 'Apply to all: Creator' });
	await apply.click();
	await expect(apply).toHaveCount(0);
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Convert to Quaver' }).click();
	const file = new Blob([readFileSync(await (await download).path())]);
	const made: string[][] = [];
	for (const entry of await new ZipReader(new BlobReader(file)).getEntries())
		if (!entry.directory && entry.filename.endsWith('.qua')) {
			const text = await entry.getData(new TextWriter());
			made.push(
				['DifficultyName', 'Creator', 'AudioFile'].map(
					(key) => new RegExp(`^${key}: (.*)$`, 'm').exec(text)?.[1] ?? ''
				)
			);
		}
	expect(made).toEqual([
		['Hard', 'Ann', 'audio.mp3'],
		['Easy', 'Ann', 'audio.mp3']
	]);

	await reset.click();
	await expect(creator).toHaveValue('Ann');
	await (await optionsOf(page, 1)).getByRole('button', { name: 'Reset', exact: true }).click();
	await expect((await optionsOf(page, 1)).getByRole('textbox', { name: 'Creator' })).toHaveValue(
		'Bob'
	);
});

test('every value that was changed can be applied to all', async ({ page }) => {
	await page.goto('/quaver-to-osu-mania-map-converter/');
	const map = (name: string) =>
		sample('quaver/4K.qua').replace(/^DifficultyName:.*$/m, `DifficultyName: ${name}`);
	await choose(page, 'set.qp', await zip({ 'a.qua': map('A'), 'b.qua': map('B') }));
	const offers = page.getByRole('button', { name: /^Apply to all/ });
	const values = [
		['spinbutton', 'OD', '6'],
		['spinbutton', 'HP', '5.5'],
		['spinbutton', 'Offset in ms', '-120'],
		['textbox', 'Preview time', '0:05'],
		['textbox', 'Creator', 'Guest']
	] as const;
	await optionsOf(page, 0);
	await expect(offers).toHaveCount(0);
	for (const [role, name, value] of values) {
		const field = (await optionsOf(page, 0)).getByRole(role, { name });
		await field.fill(value);
		const apply = page.getByRole('button', { name: `Apply to all: ${name}` });
		const [button, box] = [(await apply.boundingBox())!, (await field.boundingBox())!];
		expect(button.x).toBeGreaterThan(box.x);
		expect(button.x + button.width).toBeLessThan(box.x + box.width);
		await apply.focus();
		await page.keyboard.press('Enter');
		await expect(offers).toHaveCount(0);
		await expect(field).toBeFocused();
	}
	for (const [role, name, value] of values)
		await expect((await optionsOf(page, 1)).getByRole(role, { name })).toHaveValue(value);
	// Names have to differ.
	await (await optionsOf(page, 1)).getByRole('textbox', { name: 'Name' }).fill('C');
	await expect(offers).toHaveCount(0);

	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Convert to osu!mania' }).click();
	const file = new Blob([readFileSync(await (await download).path())]);
	const texts: string[] = [];
	for (const entry of await new ZipReader(new BlobReader(file)).getEntries())
		if (!entry.directory && entry.filename.endsWith('.osu'))
			texts.push(await entry.getData(new TextWriter()));
	expect(texts).toHaveLength(2);
	for (const text of texts)
		for (const line of [
			'OverallDifficulty:6',
			'HPDrainRate:5.5',
			'PreviewTime: 5000',
			'Creator:Guest'
		])
			expect(text).toContain(line);
});

test('Etterna shows the preview time and the genre of the first chosen difficulty', async ({
	page
}) => {
	const own = (path: string, preview: string, genre: string) =>
		sample(path)
			.replace(/^SongPreviewTime:.*$/m, `SongPreviewTime: ${preview}`)
			.replace(/^Tags:/m, `Genre: ${genre}\nTags:`);
	await page.goto('/quaver-to-etterna-map-converter/');
	await choose(
		page,
		'set.qp',
		await zip({
			'4.qua': own('quaver/4K.qua', '65000', 'Rock'),
			'7.qua': own('quaver/7K.qua', '9000', 'Pop')
		})
	);
	const preview = page.getByRole('textbox', { name: 'Preview time' });
	const genre = page.getByRole('textbox', { name: 'Genre' });
	await expect(preview).toHaveValue('1:05');
	await expect(genre).toHaveValue('Rock');
	const first = page.getByRole('checkbox', { name: /^Convert / }).first();
	await first.uncheck();
	await expect(preview).toHaveValue('0:09');
	await expect(genre).toHaveValue('Pop');
	await genre.fill('');
	await first.check();
	await expect(preview).toHaveValue('1:05');
	await expect(genre).toHaveValue('');

	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Convert to Etterna' }).click();
	const file = new Blob([readFileSync(await (await download).path())]);
	const ssc = (await new ZipReader(new BlobReader(file)).getEntries()).find(({ filename }) =>
		filename.endsWith('.ssc')
	);
	const text = ssc && !ssc.directory ? await ssc.getData(new TextWriter()) : '';
	expect(text).toMatch(/#SAMPLESTART:65(\.0+)?;/);
	expect(text).toMatch(/#GENRE:;/);
});

/** The maps in what is downloaded next. */
async function converted(page: Page, game: string): Promise<string[]> {
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: `Convert to ${game}` }).click();
	const file = new Blob([readFileSync(await (await download).path())]);
	const texts = [];
	for (const entry of await new ZipReader(new BlobReader(file)).getEntries())
		if (!entry.directory && /\.(osu|qua|ssc|mc)$/.test(entry.filename))
			texts.push(await entry.getData(new TextWriter()));
	return texts;
}

test('a field says what is wrong with it, and nothing is converted before it is right', async ({
	page
}) => {
	await page.goto('/quaver-to-osu-mania-map-converter/');
	const map = (name: string) =>
		sample('quaver/4K.qua').replace(/^DifficultyName:.*$/m, `DifficultyName: ${name}`);
	await choose(page, 'set.qp', await zip({ 'a.qua': map('Hard'), 'b.qua': map('Easy') }));
	const song = page.getByRole('group', { name: 'Timing & gameplay' });
	const download = page.getByRole('link', { name: /^Download/ });
	const convert = page.getByRole('button', { name: 'Convert to osu!mania' });
	const toast = page.getByRole('alert').getByRole('paragraph');
	const refused = async (field: Locator, text: string) => {
		await expect(field).toHaveAccessibleDescription(text);
		await expect(field).toHaveAttribute('aria-invalid', 'true');
	};

	const preview = song.getByRole('textbox', { name: 'Preview time' });
	await preview.fill('');
	await preview.pressSequentially('1a:0b5');
	await expect(preview).toHaveValue('1:05');
	for (const text of ['1:75', '1:02:03', '99999999']) {
		await preview.fill(text);
		await preview.blur();
		await refused(preview, 'Write it like 1:05');
	}
	// Once it is right the text goes at once, not only when the field is left.
	await preview.fill('0:03');
	await expect(preview).not.toHaveAttribute('aria-invalid');

	for (const [name, wrong, text] of [
		['OD', '99', '0 to 10'],
		['HP', '-5', '0 to 10'],
		['OD', '5.55', 'One decimal at most'],
		['Offset in ms', '99999', '-10000 to 10000'],
		['Offset in ms', '1.5', 'Only whole numbers'],
		['Audio lead-in in ms', '-1', '0 to 10000']
	] as const) {
		const field = song.getByRole('spinbutton', { name });
		await field.fill(wrong);
		await convert.click();
		await expect(field).toBeFocused();
		await refused(field, text);
		await expect(toast).toHaveText(`${name}: ${text}`);
		await field.fill('');
		await expect(toast).toHaveCount(0);
	}
	await song.getByRole('spinbutton', { name: 'Audio lead-in in ms' }).fill('55');
	const title = page.getByRole('textbox', { name: 'Title', exact: true });
	await title.fill('   ');
	await convert.click();
	await refused(title, 'Cannot be empty');
	await title.fill(' Other ');

	// A difficulty that is closed is opened again.
	const drawer = await optionsOf(page, 1);
	const offset = drawer.getByRole('spinbutton', { name: 'Offset in ms' });
	await drawer.getByRole('spinbutton', { name: 'OD' }).fill('99');
	await expect(drawer.getByRole('button', { name: /^Apply to all/ })).toHaveCount(0);
	await offset.fill('99999');
	await page.getByRole('button', { name: 'Options for Easy' }).click();
	await expect(page.getByText('check OD, Offset')).toBeVisible();
	await expect(page.getByText('OD 99')).toHaveCount(0);
	await convert.click();
	await expect(drawer.getByRole('spinbutton', { name: 'OD' })).toBeFocused();
	await refused(offset, '-10000 to 10000');
	await expect(download).toHaveCount(0);

	// One that is not converted is in the way of nothing.
	await page.getByRole('button', { name: 'Options for Easy' }).click();
	const box = page.getByRole('checkbox', { name: 'Convert Easy' });
	await box.uncheck();
	const [only, ...others] = await converted(page, 'osu!mania');
	expect(others).toEqual([]);
	expect(only).toMatch(/^Title:Other$/m);
	expect(only).toMatch(/^AudioLeadIn: 55$/m);
	expect(only).toMatch(/^PreviewTime: 3000$/m);
});

test('a song of several is not left with something wrong in a closed difficulty', async ({
	page
}) => {
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await page.waitForLoadState('networkidle');
	const set = { mimeType: 'application/zip', buffer: await osz() };
	await page.getByLabel('Map or skin files').setInputFiles([
		{ name: 'a.osz', ...set },
		{ name: 'b.osz', ...set }
	]);
	await page.getByRole('button', { name: /^Edit/ }).first().click();
	const drawer = await optionsOf(page, 0);
	const preview = drawer.getByRole('textbox', { name: 'Preview time' });
	await preview.fill('1:75');
	await page
		.getByRole('button', { name: /^Options for / })
		.first()
		.click();
	const back = page.getByRole('button', { name: 'Back to all 2' });
	await back.click();
	await expect(preview).toBeFocused();
	await expect(preview).toHaveAccessibleDescription('Write it like 1:05');
	await preview.fill('');
	await back.click();
	await expect(back).toHaveCount(0);
});

test('the page shows the names and the preview time that are written', async ({ page }) => {
	await page.goto('/osu-mania-to-quaver-map-converter/');
	const map = (name: string) =>
		sample('osu/mania_4k.osu')
			.replace(/^Version:.*$/m, `Version:${name}`)
			.replace(/^PreviewTime:.*$/m, 'PreviewTime: 2000');
	await choose(page, 'set.osz', await zip({ 'a.osu': map('Hard'), 'b.osu': map('Easy') }));
	const drawer = await optionsOf(page, 0);
	await drawer.getByRole('textbox', { name: 'Name' }).fill(' easy ');
	await page.getByRole('textbox', { name: 'Artist', exact: true }).fill('  ');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sample 4K');
	await expect(page.locator('.diff-row strong')).toHaveText(['easy', 'Easy (2)']);
	const details = page.getByRole('group', { name: 'Timing & gameplay' });
	const preview = details.getByRole('textbox', { name: 'Preview time' });
	const reset = page.getByRole('button', { name: 'Reset details, timing and media' });
	await page.getByRole('textbox', { name: 'Artist', exact: true }).fill('Watari');
	await preview.fill('0:09');
	await expect(reset).toBeEnabled();
	await preview.fill('0:02');
	await expect(reset).toBeDisabled();
	// It moves the notes against the audio, and the preview time is a place in the audio.
	await details.getByRole('spinbutton', { name: 'Offset in ms' }).fill('1000');
	const texts = await converted(page, 'Quaver');
	expect(texts.map((text) => /^DifficultyName: (.*)$/m.exec(text)?.[1])).toEqual([
		'easy',
		'Easy (2)'
	]);
	for (const text of texts) expect(text).toMatch(/^SongPreviewTime: 2000$/m);
});

test('a file that cannot be opened leaves the open map and its edits', async ({ page }) => {
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(page, 'set.osz', await osz());
	const title = page.getByRole('textbox', { name: 'Title', exact: true });
	await title.fill('Mine');
	for (const [name, text] of [
		['broken.osz', 'broken.osz is not a readable archive.'],
		['notes.txt', 'There is no map or skin in these files.']
	] as const) {
		await choose(page, name, Buffer.from('nothing'));
		await expect(page.getByRole('alert')).toContainText(text);
		await expect(title).toHaveValue('Mine');
	}
	expect((await converted(page, 'Quaver'))[0]).toMatch(/^Title: Mine$/m);
});

/** Silence, 192 000 bytes a second. */
const wav = (bytes: number) => {
	const data = Buffer.alloc(44 + bytes);
	data.write('RIFF', 0);
	data.writeUInt32LE(36 + bytes, 4);
	data.write('WAVEfmt ', 8);
	data.writeUInt32LE(16, 16);
	data.writeUInt16LE(1, 20);
	data.writeUInt16LE(2, 22);
	data.writeUInt32LE(48_000, 24);
	data.writeUInt32LE(192_000, 28);
	data.writeUInt16LE(4, 32);
	data.writeUInt16LE(16, 34);
	data.write('data', 36);
	data.writeUInt32LE(bytes, 40);
	return data;
};

test('a preview time is held against the audio that a difficulty gets', async ({ page }) => {
	const map = (name: string, time: number) =>
		sample('osu/mania_4k.osu')
			.replace(/^Version:.*$/m, `Version:${name}`)
			.replace(/^PreviewTime:.*$/m, `PreviewTime: ${time}`);
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(
		page,
		'set.osz',
		await zip({ 'a.osu': map('A', 1000), 'b.osu': map('B', 2000), 'audio.mp3': wav(960_000) })
	);
	const time = async (index: number) =>
		(await optionsOf(page, index)).getByRole('textbox', { name: 'Preview time' });
	const file = page.getByLabel('Audio override file');
	const first = await time(0);
	await first.fill('0:07');
	await first.blur();
	await expect(first).toHaveAccessibleDescription('The song ends at 0:05');
	await file.setInputFiles({ name: 'long.wav', mimeType: 'audio/wav', buffer: wav(1_920_000) });
	await expect(first).not.toHaveAttribute('aria-invalid');
	await file.setInputFiles({ name: 'short.wav', mimeType: 'audio/wav', buffer: wav(576_000) });
	await expect(first).toHaveAccessibleDescription('The song ends at 0:03');
	await first.fill('0:02');

	// The length goes with the file to the others.
	await page.getByRole('button', { name: 'Apply to all: Audio' }).click();
	const second = await time(1);
	await second.fill('0:04');
	await page.getByRole('button', { name: 'Convert to Quaver' }).click();
	await expect(second).toHaveAccessibleDescription('The song ends at 0:03');
	await expect(page.getByRole('alert')).toContainText('Preview time: The song ends at 0:03');
	await page.getByRole('button', { name: 'Use song default audio' }).click();
	await expect(second).not.toHaveAttribute('aria-invalid');
});

test('audio plays from the preview time without being decoded in full, and shows where it is', async ({
	page
}) => {
	await page.addInitScript(() => {
		const decode = BaseAudioContext.prototype.decodeAudioData;
		BaseAudioContext.prototype.decodeAudioData = function (...args) {
			document.body.dataset['rates'] = `${document.body.dataset['rates'] ?? ''}${this.sampleRate} `;
			return decode.apply(this, args);
		};
	});
	const rates = () => page.evaluate(() => document.body.dataset['rates']);
	const audio = page.getByRole('group', { name: 'Audio', exact: true });
	const play = audio.getByRole('button', { name: 'Play audio preview' });
	const pause = audio.getByRole('button', { name: 'Pause audio preview' });
	const position = audio.getByRole('slider', { name: 'Position in the song' });
	const at = () => position.evaluate((input: HTMLInputElement) => input.valueAsNumber);
	const map = sample('osu/mania_4k.osu').replace(/^PreviewTime:.*$/m, 'PreviewTime: 20000');
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(page, 'large.osz', await zip({ '4.osu': map, 'audio.mp3': wav(10_600_000) }));
	await expect(position).toHaveAttribute('aria-valuetext', '0:20 of 0:55');
	await play.click();
	await expect(pause).toBeVisible();
	await expect.poll(at).toBeGreaterThan(20.2);
	await position.fill('40');
	await expect.poll(at).toBeGreaterThan(40.1);
	await pause.click();
	await expect(play).toBeVisible();
	const stopped = await at();
	expect(stopped).toBeLessThan(50);
	// It goes on from there.
	await play.click();
	await expect.poll(at).toBeGreaterThan(stopped);
	await pause.click();
	await page.getByRole('textbox', { name: 'Preview time' }).fill('0:05');
	await expect(position).toHaveAttribute('aria-valuetext', '0:05 of 0:55');
	const time = page.getByRole('textbox', { name: 'Preview time' });
	await time.fill('0:56');
	await time.blur();
	await expect(time).toHaveAccessibleDescription('The song ends at 0:55');
	expect(await rates()).toBeUndefined();

	await page.reload();
	// The preview time is after the end.
	await choose(page, 'small.osz', await zip({ '4.osu': map, 'audio.mp3': wav(960_000) }));
	await expect(position).toHaveAttribute('aria-valuetext', '0:00 of 0:05');
	await expect(audio.locator('.waveform')).toBeVisible();
	await play.click();
	await expect(pause).toBeVisible();
	expect(await rates()).toBe('8000 ');
	// It came like this. Only one that is typed is refused.
	await expect(time).not.toHaveAttribute('aria-invalid');
	await time.fill('0:10');
	await time.blur();
	await expect(time).toHaveAccessibleDescription('The song ends at 0:05');
});

test('audio pressed at once starts at the preview time, and another file waits for its own press', async ({
	page
}) => {
	await page.addInitScript(() => {
		new MutationObserver((_, observer) => {
			const play = document.querySelector<HTMLElement>('[aria-label="Play audio preview"]');
			if (!play) return;
			observer.disconnect();
			play.click();
		}).observe(document, { childList: true, subtree: true });
	});
	const wav = Buffer.alloc(44 + 16_000 * 30);
	wav.write('RIFF', 0);
	wav.writeUInt32LE(wav.length - 8, 4);
	wav.write('WAVEfmt ', 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(8000, 24);
	wav.writeUInt32LE(16_000, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write('data', 36);
	wav.writeUInt32LE(wav.length - 44, 40);
	const map = sample('osu/mania_4k.osu').replace(/^PreviewTime:.*$/m, 'PreviewTime: 10000');
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(page, 'set.osz', await zip({ '4.osu': map, 'audio.mp3': wav }));
	const audio = page.getByRole('group', { name: 'Audio' });
	const position = audio.getByRole('slider', { name: 'Position in the song' });
	const at = () => position.evaluate((input: HTMLInputElement) => input.valueAsNumber);
	await expect(audio.getByRole('button', { name: 'Pause audio preview' })).toBeVisible();
	await expect.poll(at).toBeGreaterThan(10.1);

	await page
		.getByLabel('Audio file', { exact: true })
		.setInputFiles({ name: 'other.wav', mimeType: 'audio/wav', buffer: wav });
	await expect(audio).toContainText('other.wav');
	await expect(position).toHaveAttribute('aria-valuetext', '0:10 of 0:30');
	// Long enough for it to begin.
	await page.waitForTimeout(500);
	await expect(audio.getByRole('button', { name: 'Play audio preview' })).toBeVisible();
	expect(await at()).toBe(10);
});

test('leaving mid-load does not show a cancelled toast', async ({ page }) => {
	await page.addInitScript(() => {
		const win = window as Window & { __openHeld?: boolean };
		const { postMessage } = Worker.prototype;
		Worker.prototype.postMessage = function (
			data: unknown,
			options?: StructuredSerializeOptions | Transferable[]
		) {
			if (data && typeof data === 'object' && 'method' in data && data.method === 'open') {
				win.__openHeld = true;
				return;
			}
			Reflect.apply(postMessage, this, options === undefined ? [data] : [data, options]);
		};
	});
	await page.goto('/');
	await choose(page, 'set.osz', await osz());
	await expect
		.poll(() => page.evaluate(() => (window as Window & { __openHeld?: boolean }).__openHeld))
		.toBe(true);
	await page.getByRole('link', { name: 'Help', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Help' })).toBeVisible();
	await expect(page.getByRole('alert')).toBeEmpty();
});

test('media error toasts dismiss on unmount and audio cancel clears busy state', async ({
	page
}) => {
	await page.addInitScript(() => {
		const win = window as Window & { __releasePlay?: () => void };
		const gate = new Promise<void>((resolve) => {
			win.__releasePlay = resolve;
		});
		const { play } = HTMLMediaElement.prototype;
		HTMLMediaElement.prototype.play = function () {
			return gate.then(() => play.call(this));
		};
	});
	const rate = 8000;
	const samples = Math.floor(rate * 10);
	const dataBytes = samples * 2;
	const wav = Buffer.alloc(44 + dataBytes);
	wav.write('RIFF', 0);
	wav.writeUInt32LE(36 + dataBytes, 4);
	wav.write('WAVEfmt ', 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(rate, 24);
	wav.writeUInt32LE(rate * 2, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write('data', 36);
	wav.writeUInt32LE(dataBytes, 40);
	const flac = Buffer.from([0x66, 0x4c, 0x61, 0x43, 0, 0, 0, 0x22]);

	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(
		page,
		'set.osz',
		await zip({ '4.osu': sample('osu/mania_4k.osu'), 'audio.wav': wav })
	);

	const alert = page.getByRole('alert');
	const options = page.getByRole('button', { name: /^Options for / }).first();
	await options.click();
	await page
		.locator('.diff-drawer')
		.getByLabel('Audio override file')
		.setInputFiles({ name: 'bad.flac', mimeType: 'audio/flac', buffer: flac });
	await expect(alert).toContainText('is not an MP3, OGG or WAV audio file.');
	await options.click();
	await expect(alert).toBeEmpty();
	await options.click();

	await page
		.getByLabel('Banner file')
		.setInputFiles({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('text') });
	await expect(alert).toContainText('is not a PNG or JPEG picture.');
	await page.getByRole('radio', { name: /Malody/ }).check();
	await expect(alert).toBeEmpty();

	const audio = page.getByRole('group', { name: 'Audio', exact: true });
	const play = audio.getByRole('button', { name: 'Play audio preview' });
	const pause = audio.getByRole('button', { name: 'Pause audio preview' });
	await play.click();
	await expect(play).toHaveAttribute('aria-busy', 'true');
	await play.click();
	await expect(play).toHaveAttribute('aria-busy', 'false');
	await play.click();
	await expect(play).toHaveAttribute('aria-busy', 'true');
	await page.evaluate(() => (window as Window & { __releasePlay?: () => void }).__releasePlay?.());
	await expect(pause).toBeVisible();
	await expect(pause).toHaveAttribute('aria-busy', 'false');
});

test('drawers show each difficulty default media and Back validates the form', async ({ page }) => {
	const first = sample('osu/mania_4k.osu')
		.replace(/PreviewTime:.*/, 'PreviewTime: 65000')
		.replace('AudioFilename: audio.mp3', 'AudioFilename: a.mp3')
		.replace('"bg.jpg"', '"bg1.jpg"');
	const second = sample('osu/mania_7k.osu')
		.replace('AudioFilename: audio.mp3', 'AudioFilename: b.mp3')
		.replace('"bg.jpg"', '"bg2.jpg"');
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(page, 'distinct.osz', await zip({ 'a.osu': first, 'b.osu': second }));

	// They have different audio, so each has its player here and there is none for the song.
	const players = page.getByRole('group', { name: 'Audio', exact: true });
	await expect(players).toHaveCount(0);
	await optionsOf(page, 0);
	await expect(players).toHaveCount(1);
	await expect((await optionsOf(page, 0)).getByRole('group', { name: 'Audio' })).toContainText(
		'a.mp3'
	);
	await expect(
		(await optionsOf(page, 0)).getByRole('button', { name: 'Remove audio' })
	).toHaveCount(0);
	await expect(await optionsOf(page, 0)).toContainText('bg1.jpg');
	await expect(page.getByText(/Song default/)).toHaveCount(0);
	// The same goes for the pictures, so nothing is left there.
	await expect(page.getByRole('group', { name: 'Media' })).toHaveCount(0);
	await expect((await optionsOf(page, 1)).getByRole('group', { name: 'Audio' })).toContainText(
		'b.mp3'
	);
	await (await optionsOf(page, 1)).getByLabel('Audio file').setInputFiles({
		name: 'other.mp3',
		mimeType: 'audio/mpeg',
		buffer: Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 1, 2, 3])
	});
	await expect(await optionsOf(page, 1)).toContainText('other.mp3');
	await expect(await optionsOf(page, 0)).not.toContainText('other.mp3');
	await expect(page.getByText(/custom audio/)).toHaveCount(1);
	await (await optionsOf(page, 1)).getByRole('button', { name: 'Undo audio' }).click();
	await expect(await optionsOf(page, 1)).toContainText('b.mp3');
	await expect(await optionsOf(page, 1)).toContainText('bg2.jpg');
	await expect(page.getByRole('button', { name: /^Apply to all: (Audio|Preview)/ })).toHaveCount(0);
	const picture = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64'
	);
	await (
		await optionsOf(page, 1)
	)
		.getByLabel('Background file')
		.setInputFiles({ name: 'mine.png', mimeType: 'image/png', buffer: picture });
	await expect(
		(await optionsOf(page, 1)).getByRole('group', { name: 'Background' }).locator('canvas')
	).toBeVisible();
	const { width, height } = page.viewportSize()!;
	await page.setViewportSize({ width: 320, height });
	const inside = await (
		await optionsOf(page, 1)
	).evaluate((drawer) => {
		const { right } = drawer.getBoundingClientRect();
		return [...drawer.querySelectorAll('button')].every(
			(button) => button.getBoundingClientRect().right <= right
		);
	});
	expect(inside).toBe(true);
	await page.setViewportSize({ width, height });
	await (
		await optionsOf(page, 1)
	)
		.getByRole('button', { name: 'Apply to all: Background' })
		.click();
	await expect(await optionsOf(page, 0)).toContainText('mine.png');
	await (await optionsOf(page, 0)).getByRole('button', { name: 'Undo background' }).click();
	await expect(await optionsOf(page, 0)).toContainText('bg1.jpg');
	await expect(await optionsOf(page, 1)).toContainText('mine.png');

	// So has its preview time, except for Etterna, where one typed for the song does not stay in force.
	const timing = page.getByRole('group', { name: 'Timing & gameplay' });
	const songPreview = timing.getByRole('textbox', { name: 'Preview time' });
	const ownPreview = page.locator('.diff-drawer').getByRole('textbox', { name: 'Preview time' });
	await optionsOf(page, 0);
	await expect(songPreview).toHaveCount(0);
	await expect(ownPreview).toHaveValue('1:05');
	await page.getByRole('radio', { name: /Etterna/ }).check();
	// Another game closes the options.
	await expect(page.locator('.diff-drawer')).toHaveCount(0);
	await expect((await optionsOf(page, 0)).getByLabel('Preview time')).toHaveCount(0);
	await songPreview.fill('0:07');
	await page.getByRole('radio', { name: /Quaver/ }).check();
	await expect(songPreview).toHaveCount(0);
	await optionsOf(page, 0);
	await expect(ownPreview).toHaveValue('1:05');
	await (await optionsOf(page, 1)).getByRole('textbox', { name: 'Preview time' }).fill('0:09');
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Convert to Quaver' }).click();
	const file = new Blob([readFileSync(await (await download).path())]);
	const times: (string | undefined)[] = [];
	for (const entry of await new ZipReader(new BlobReader(file)).getEntries())
		if (!entry.directory && entry.filename.endsWith('.qua'))
			times.push(/^SongPreviewTime: (.*)$/m.exec(await entry.getData(new TextWriter()))?.[1]);
	expect(times).toEqual(['65000', '9000']);

	await page.goto('/');
	await choose(page, 'pack.zip', await pack(2));
	await page.getByRole('button', { name: /^Edit Watari - Song 0/ }).click();
	const title = page.getByRole('textbox', { name: 'Title', exact: true });
	await title.fill('');
	await page.getByRole('button', { name: 'Back to all 2' }).click();
	await expect(page.getByRole('button', { name: 'Back to all 2' })).toBeVisible();
	await expect(title).toBeFocused();
	await expect(page.getByRole('heading', { name: '2 of 2 chosen' })).toHaveCount(0);

	await title.fill('Fixed');
	await page.getByRole('button', { name: 'Back to all 2' }).click();
	await expect(page.getByRole('heading', { name: '2 of 2 chosen' })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Edit Watari - Fixed/ })).toBeFocused();
});

test('choosing a picture decodes it only once', async ({ page }) => {
	await page.addInitScript(() => {
		const win = window as Window & { __pictureFileCalls?: number };
		win.__pictureFileCalls = 0;
		const { postMessage } = Worker.prototype;
		Worker.prototype.postMessage = function (
			data: unknown,
			options?: StructuredSerializeOptions | Transferable[]
		) {
			if (
				data &&
				typeof data === 'object' &&
				'method' in data &&
				data.method === 'picture' &&
				'large' in data &&
				!data.large &&
				'source' in data &&
				data.source &&
				typeof data.source === 'object' &&
				'file' in data.source
			) {
				win.__pictureFileCalls = (win.__pictureFileCalls ?? 0) + 1;
			}
			Reflect.apply(postMessage, this, options === undefined ? [data] : [data, options]);
		};
	});
	const picture = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64'
	);
	await page.goto('/osu-mania-to-quaver-map-converter/');
	await choose(page, 'set.osz', await osz());
	await page
		.getByRole('button', { name: /^Options for / })
		.first()
		.click();
	await page
		.getByLabel('Banner file')
		.setInputFiles({ name: 'mine.png', mimeType: 'image/png', buffer: picture });
	await expect(page.getByRole('group', { name: 'Banner' }).locator('canvas')).toBeVisible();
	expect(
		await page.evaluate(
			() => (window as Window & { __pictureFileCalls?: number }).__pictureFileCalls
		)
	).toBe(1);
});

test('target is re-picked when it refuses every newly opened entry', async ({ page }) => {
	await page.goto('/');
	await choose(page, 'set.osz', await osz());
	await page.getByRole('radio', { name: /Etterna/ }).check();
	await expect(page.getByRole('radio', { name: /Etterna/ })).toBeChecked();

	const nine = sample('osu/mania_4k.osu').replace('CircleSize:4', 'CircleSize:9');
	await choose(page, 'nine.osz', await zip({ '9.osu': nine }));
	await expect(page.getByRole('radio', { name: /Quaver/ })).toBeChecked();
	await expect(page.getByRole('button', { name: 'Convert to Quaver' })).toBeEnabled();

	await page.getByRole('radio', { name: /Malody/ }).check();
	await choose(page, 'set.osz', await osz());
	await expect(page.getByRole('radio', { name: /Malody/ })).toBeChecked();
});

test('map preview clamps frame delta and pauses while dragging the slider', async ({ page }) => {
	await page.addInitScript(() => {
		const win = window as Window & { __rafJump?: (ms: number) => void };
		let offset = 0;
		win.__rafJump = (ms: number) => {
			offset += ms;
		};
		const raf = window.requestAnimationFrame.bind(window);
		window.requestAnimationFrame = (callback) => raf((now) => callback(now + offset));
	});
	const long = `${sample('osu/mania_4k.osu')}\n64,192,60000,1,0,0:0:0:0:\n`;
	await page.goto('/');
	await choose(page, 'long.osz', await zip({ '4.osu': long }));
	const pause = page.getByRole('button', { name: 'Pause' });
	await expect(pause).toBeVisible();
	const position = page.getByRole('slider', { name: 'Position in the map' });
	const start = Number(await position.inputValue());
	await expect.poll(async () => Number(await position.inputValue())).toBeGreaterThan(start);

	const beforeJump = Number(await position.inputValue());
	await page.evaluate(() =>
		(window as Window & { __rafJump?: (ms: number) => void }).__rafJump?.(20_000)
	);
	await page.waitForTimeout(100);
	const afterJump = Number(await position.inputValue());
	expect(afterJump - beforeJump).toBeLessThan(2000);
	await expect(pause).toBeVisible();

	await position.dispatchEvent('pointerdown', { button: 0 });
	const held = await position.inputValue();
	await page.waitForTimeout(250);
	expect(await position.inputValue()).toBe(held);

	await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup')));
	await expect.poll(async () => Number(await position.inputValue())).toBeGreaterThan(Number(held));
});
