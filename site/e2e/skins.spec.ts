import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { BlobReader, BlobWriter, ZipReader } from '@zip.js/zip.js';
import { zip, type Files } from '../../packages/convert/tests/zip.ts';
import { png } from '../../packages/convert/tests/raster.ts';
import {
	malodySkin,
	malodyVSkin,
	CLEAR,
	GREEN,
	osuSkin,
	quaverSkin,
	RED
} from '../../packages/convert/tests/skins.ts';

async function choose(page: Page, name: string, files: Files | Blob) {
	// Without its script the page does not notice the files.
	await page.waitForLoadState('networkidle');
	const file = files instanceof Blob ? files : await zip(files);
	const buffer = Buffer.from(await file.arrayBuffer());
	await page.getByLabel('Map or skin files').setInputFiles({ name, mimeType: '', buffer });
	// Safari takes a few seconds to paint the pictures of a skin.
	await expect(page.locator('canvas')).toBeVisible({ timeout: 15_000 });
}

const versionDialog = (page: Page) =>
	page.getByRole('dialog', { name: 'Which version of Malody?' });

// It is asked for once. The tests that are not about it keep the version that is chosen already.
test.beforeEach(async ({ page }, { title }) => {
	await page.addLocatorHandler(
		page.getByRole('dialog', { name: /^Converted successfully!$|converted for/ }),
		() => page.keyboard.press('Escape')
	);
	if (title.startsWith('the version of Malody is asked for')) return;
	await page.addLocatorHandler(versionDialog(page), () => page.keyboard.press('Escape'));
});

async function pick(page: Page, name: string, option: string) {
	await page.getByRole('combobox', { name }).click();
	await page.getByRole('option', { name: option, exact: true }).click();
}

async function download(page: Page): Promise<{ name: string; files: Map<string, Blob> }> {
	const waiting = page.waitForEvent('download');
	await page.getByRole('link', { name: /^Download/ }).click();
	const file = await waiting;
	const archive = new Blob([readFileSync(await file.path())]);
	const files = new Map<string, Blob>();
	for (const entry of await new ZipReader(new BlobReader(archive)).getEntries())
		if (!entry.directory) files.set(entry.filename, await entry.getData(new BlobWriter()));
	return { name: file.suggestedFilename(), files };
}

/** Pixels of a PNG file, decoded by the browser. */
async function pixels(page: Page, file: Blob | undefined, points: [number, number][]) {
	const data = [...new Uint8Array(await file!.arrayBuffer())];
	return page.evaluate(
		async ([data, points]) => {
			const image = await createImageBitmap(new Blob([new Uint8Array(data)]));
			const canvas = new OffscreenCanvas(image.width, image.height);
			const context = canvas.getContext('2d')!;
			context.drawImage(image, 0, 0);
			return {
				size: [image.width, image.height],
				colours: points.map(([x, y]) => [
					...context.getImageData(Math.floor(x * image.width), Math.floor(y * image.height), 1, 1)
						.data
				])
			};
		},
		[data, points] as const
	);
}

const near = (seen: number[] | undefined, wanted: number[]) => {
	for (const [i, value] of wanted.entries())
		expect(Math.abs((seen?.[i] ?? -99) - value), `${seen} ${wanted}`).toBeLessThanOrEqual(6);
};

test('a skin goes from osu!mania to Quaver', async ({ page }) => {
	const errors: string[] = [];
	page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/osu-mania-to-quaver-skin-converter/');
	await choose(page, 'sample.osk', osuSkin);
	await expect(page.getByText('osu!mania, 4K 7K')).toBeVisible();
	await expect(page.getByRole('radio', { name: /Quaver/ })).toBeChecked();
	await expect(page.getByRole('radio', { name: /Malody/ })).toBeVisible();
	await page.getByRole('textbox', { name: 'Name' }).fill('Crossed');
	await page.getByRole('button', { name: 'Convert to Quaver' }).click();
	await expect(page.getByRole('region', { name: 'Converted successfully!' })).toBeVisible();

	const { name, files } = await download(page);
	expect(name).toBe('Crossed.qs');
	expect(await files.get('skin.ini')!.text()).toContain('HitPosOffsetY = 24');
	// The end of a hold is turned over: red above blue becomes blue above red.
	const end = await pixels(page, files.get('4k/HitObjects/note-holdend-1.png'), [
		[0.5, 0.2],
		[0.5, 0.8]
	]);
	near(end.colours[0], [0, 0, 255, 255]);
	near(end.colours[1], [255, 0, 0, 255]);
	const pressed = await pixels(page, files.get('4k/Receptors/receptor-down-1.png'), [
		[0.5, 0.08],
		[0.5, 0.5]
	]);
	expect(pressed.colours[0]![3]).toBe(0);
	near(pressed.colours[1], [0, 255, 0, 255]);
	expect(errors).toEqual([]);
});

test('a skin goes from Quaver to osu!mania, in the chosen note colour', async ({ page }) => {
	await page.goto('/');
	await choose(page, 'sample.qs', quaverSkin);
	await page.getByRole('radio', { name: /osu!mania/ }).check();
	await pick(page, 'Note colour', '16th notes');
	await page.getByRole('checkbox', { name: '7K' }).uncheck();
	await page.getByRole('button', { name: 'Convert to osu!mania' }).click();
	const { name, files } = await download(page);
	expect(name).toBe('Sample.osk');
	const ini = await files.get('skin.ini')!.text();
	expect(ini).toContain('Keys: 4');
	expect(ini).not.toContain('Keys: 7');
	// The first arrow points left, and its tip is white.
	const image = /NoteImage0: (.+)/.exec(ini)![1]!.trim();
	const { colours } = await pixels(page, files.get(`${image}.png`), [
		[0.1, 0.5],
		[0.7, 0.5]
	]);
	near(colours[0], [255, 255, 255, 255]);
	near(colours[1], [75, 180, 40, 255]);
	// The mean of the background.
	expect(ini).toMatch(/Colour1: 40,60,80,\d+/);
});

test('a skin goes from Quaver to Etterna', async ({ page }) => {
	await page.goto('/');
	await choose(page, 'sample.qs', quaverSkin);
	await page.getByRole('radio', { name: /Etterna/ }).check();
	await page.getByRole('button', { name: 'Convert to Etterna' }).click();
	const { name, files } = await download(page);
	expect(name).toBe('Sample.zip');
	for (const folder of ['dance', 'kb7'])
		expect([...files.keys()]).toContain(`NoteSkins/${folder}/Sample/NoteSkin.lua`);
});

test('a skin goes from Malody to osu!mania', async ({ page }) => {
	await page.goto('/malody-to-osu-mania-skin-converter/');
	await choose(page, 'sample.msz', malodySkin);
	await expect(page.getByText('Malody, 4K 7K')).toBeVisible();
	await expect(page.getByRole('radio', { name: /osu!mania/ })).toBeChecked();
	await expect(page.getByRole('radio', { name: /Malody/ })).toHaveCount(0);
	await page.getByRole('button', { name: 'Convert to osu!mania' }).click();
	const { name, files } = await download(page);
	expect(name).toBe('Sample.osk');
	const ini = await files.get('skin.ini')!.text();
	// 640 of 768 from the top is 400 of 480.
	expect(ini).toContain('HitPosition: 400');
	const image = /NoteImage0: (.+)/.exec(ini)![1]!.trim();
	const { colours } = await pixels(page, files.get(`${image}.png`), [
		[0.5, 0.2],
		[0.5, 0.8]
	]);
	near(colours[0], [255, 0, 0, 255]);
	near(colours[1], [0, 0, 255, 255]);
});

test('a skin goes from Quaver to Malody, with its colours painted', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/quaver-to-malody-skin-converter/');
	await choose(page, 'sample.qs', quaverSkin);
	await expect(page.getByRole('radio', { name: /Malody/ })).toBeChecked();
	await pick(page, 'Note colour', '16th notes');
	await page.getByRole('button', { name: 'Convert to Malody' }).click();
	await expect(page.getByRole('region', { name: 'Converted successfully!' })).toBeVisible();
	const { name, files } = await download(page);
	expect(name).toBe('Sample.msz');
	const script = await files.get('script-key-4K.mui')!.text();
	const file = (node: string, key: string) =>
		new RegExp(`^${node}\\s[^]*?\\s${key}=(\\S+)`, 'm').exec(script)![1]!;
	const note = await pixels(page, files.get(file('note-2', 'tex')), [[0.5, 0.2]]);
	near(note.colours[0], [75, 180, 40, 255]);
	// The light is white and gets the colour of its column.
	const light = file('press-2', 'frame').replace('/0-0', '-0.png');
	near((await pixels(page, files.get(light), [[0.5, 0.5]])).colours[0], [0, 255, 0, 255]);
	expect(errors).toEqual([]);
});

test('a skin goes from Malody V to osu!mania', async ({ page }) => {
	await page.goto('/malody-to-osu-mania-skin-converter/');
	await expect(page.getByRole('list', { name: 'Files Watari reads' })).toContainText('.msp');
	await expect(page.getByLabel('Map or skin files')).toHaveAttribute('accept', /\.msp,/);
	await choose(page, 'sample.msp', await malodyVSkin());
	await expect(page.getByRole('heading', { name: 'Skin: Sample V' })).toBeVisible();
	await expect(page.getByText('Malody, 4K')).toBeVisible();
	await expect(page.getByRole('combobox', { name: 'Malody version' })).toHaveCount(0);
	await page.getByRole('button', { name: 'Convert to osu!mania' }).click();
	const { name, files } = await download(page);
	expect(name).toBe('Sample V.osk');
	const ini = await files.get('skin.ini')!.text();
	expect(ini).toContain('Keys: 4');
	const image = /NoteImage0: (.+)/.exec(ini)![1]!.trim();
	const { colours } = await pixels(page, files.get(`${image}.png`), [
		[0.5, 0.2],
		[0.5, 0.8]
	]);
	near(colours[0], [255, 0, 0, 255]);
	near(colours[1], [0, 0, 255, 255]);
});

/** The osu! skin has 4K, 7K and 9K. */
const withThree: Files = { ...osuSkin, 'skin.ini': `${osuSkin['skin.ini']}\n[Mania]\nKeys: 3\n` };

test('a skin for Malody V is a .msp for each key count from 4K', async ({ page }) => {
	await page.goto('/osu-mania-to-malody-skin-converter/');
	await choose(page, 'sample.osk', withThree);
	const versions = page.getByRole('combobox', { name: 'Malody version' });
	const three = page.getByRole('checkbox', { name: /^3K/ });
	const convert = page.getByRole('button', { name: 'Convert to Malody' });
	await expect(versions).toHaveText('4.3.7 (.msz)');
	await expect(three).toBeEnabled();
	await convert.click();
	expect((await download(page)).name).toBe('Sample skin.msz');

	await pick(page, 'Malody version', 'V (.msp)');
	// The old result is gone.
	await expect(convert).toBeVisible();
	await expect(three).toBeDisabled();
	await convert.click();
	const several = await download(page);
	expect(several.name).toBe('Sample skin.zip');
	expect([...several.files.keys()]).toEqual([4, 7, 9].map((keys) => `Sample skin ${keys}K.msp`));

	for (const keys of [4, 7, 9])
		await page.getByRole('checkbox', { name: new RegExp(`^${keys}K`) }).uncheck();
	await expect(convert).toBeDisabled();
	await convert.press('Enter');
	await expect(page.getByRole('alert')).toHaveText(
		'Watari makes 4K to 10K skins for Malody V. Choose one of them.'
	);
	await page.getByRole('checkbox', { name: /^4K/ }).check();
	await convert.click();
	const { name, files } = await download(page);
	expect(name).toBe('Sample skin 4K.msp');
	expect([...files.keys()]).toContain('info.asm');

	// Other games have no versions, and the choice is still there afterwards.
	await page.getByRole('radio', { name: /Quaver/ }).check();
	await expect(versions).toHaveCount(0);
	await expect(three).toBeEnabled();
	await page.getByRole('radio', { name: /Malody/ }).check();
	await expect(versions).toHaveText('V (.msp)');
});

test('the version of Malody is chosen from the keyboard, on a screen 320 wide', async ({
	page,
	browserName
}) => {
	await page.setViewportSize({ width: 320, height: 800 });
	await page.goto('/osu-mania-to-malody-skin-converter/');
	await choose(page, 'sample.osk', osuSkin);
	const target = page.getByRole('radio', { name: /^Malody/ });
	const version = page.getByRole('combobox', { name: 'Malody version' });
	await target.focus();
	// Safari only tabs to buttons after a change in its settings.
	if (browserName === 'webkit') await version.focus();
	else await page.keyboard.press('Tab');
	await expect(version).toBeFocused();
	await page.keyboard.press('Enter');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect(version).toHaveText('V (.msp)');
	await expect(version).toBeFocused();
	await page.keyboard.press('Enter');
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('Enter');
	await expect(version).toHaveText('4.3.7 (.msz)');

	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
});

test('the version of Malody is asked for once, when it is chosen for a skin', async ({ page }) => {
	await page.goto('/');
	await choose(page, 'sample.osk', osuSkin);
	const dialog = versionDialog(page);
	const malody = page.getByRole('radio', { name: /^Malody/ });
	const version = page.getByRole('combobox', { name: 'Malody version' });
	await expect(page.getByRole('radio', { name: /Quaver/ })).toBeVisible();
	await expect(dialog).toHaveCount(0);
	await malody.check();
	await expect(dialog).toBeVisible();
	await expect(dialog.getByRole('button', { name: /^4\.3\.7/ })).toBeFocused();
	await dialog.getByRole('button', { name: /^V/ }).click();
	await expect(dialog).toHaveCount(0);
	await expect(malody).toBeChecked();
	await expect(version).toHaveText('V (.msp)');
	await page.getByRole('radio', { name: /Quaver/ }).check();
	await malody.check();
	await expect(version).toHaveText('V (.msp)');
	await expect(dialog).toHaveCount(0);

	// The page for it has Malody chosen from the start. Escape keeps the version.
	await page.setViewportSize({ width: 320, height: 600 });
	await page.goto('/osu-mania-to-malody-skin-converter/');
	await choose(page, 'sample.osk', osuSkin);
	await expect(dialog).toBeVisible();
	const { x, width } = (await dialog.boundingBox())!;
	expect(x).toBeGreaterThanOrEqual(0);
	expect(x + width).toBeLessThanOrEqual(320);
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(version).toHaveText('4.3.7 (.msz)');
	await expect(page.getByRole('form', { name: 'Conversion options' })).toBeFocused();
});

test('on a wide screen the version of Malody is chosen on its card', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/osu-mania-to-malody-skin-converter/');
	await choose(page, 'sample.osk', osuSkin);
	const version = page.getByRole('combobox', { name: 'Malody version' });
	const card = page.locator('label', { has: page.getByRole('radio', { name: 'Malody' }) });
	const [inner, outer] = [(await version.boundingBox())!, (await card.boundingBox())!];
	expect(inner.x).toBeGreaterThan(outer.x + outer.width / 2);
	expect(inner.x + inner.width).toBeLessThan(outer.x + outer.width);
	expect(inner.y).toBeGreaterThan(outer.y);
	expect(inner.y + inner.height).toBeLessThan(outer.y + outer.height);
	// Its text is not cut off.
	const cut = await version.locator('span').evaluate((text) => text.scrollWidth - text.clientWidth);
	expect(cut).toBeLessThanOrEqual(0);
	await expect(page.getByText('.qs file')).toBeVisible();
	await expect(page.getByText('.msz file').filter({ visible: true })).toHaveCount(0);
	await pick(page, 'Malody version', 'V (.msp)');
	await expect(version).toHaveText('V (.msp)');
	await page.getByRole('radio', { name: /Quaver/ }).check();
	await expect(version).toHaveCount(0);
	await expect(page.getByText('.msp file').filter({ visible: true })).toBeVisible();
});

test('several files have one version of Malody, if a skin is among them', async ({ page }) => {
	await page.goto('/');
	await page.waitForLoadState('networkidle');
	const file = async (name: string, files: Files) => ({
		name,
		mimeType: '',
		buffer: Buffer.from(await (await zip(files)).arrayBuffer())
	});
	const map = readFileSync(
		new URL('../../vendor/rhythm-open-exchange/assets/osu/mania_4k.osu', import.meta.url),
		'utf8'
	);
	await page
		.getByLabel('Map or skin files')
		.setInputFiles([
			await file('map.osz', { 'a.osu': map, 'audio.mp3': 'audio' }),
			await file('skin.osk', withThree)
		]);
	await expect(page.getByRole('heading', { name: '2 of 2 chosen' })).toBeVisible();
	const versions = page.getByRole('combobox', { name: 'Malody version' });
	await expect(versions).toHaveCount(0);
	await page.getByRole('radio', { name: /Malody/ }).check();
	await expect(versions).toHaveText('4.3.7 (.msz)');
	const skin = page.getByRole('checkbox', { name: /Sample skin/ });
	await skin.uncheck();
	await expect(versions).toHaveCount(0);
	await skin.check();
	await pick(page, 'Malody version', 'V (.msp)');

	// The skin follows the choice, which is made once for all.
	await page.getByRole('button', { name: 'Edit Skin: Sample skin' }).click();
	await expect(page.getByRole('checkbox', { name: /^3K/ })).toBeDisabled();
	await expect(versions).toHaveCount(0);
	await page.getByRole('button', { name: 'Done' }).click();

	await page.getByRole('button', { name: 'Convert 2 to Malody' }).click();
	const { files } = await download(page);
	expect([...files.keys()]).toEqual([
		expect.stringMatching(/\.mcz$/),
		...[4, 7, 9].map((keys) => `Sample skin ${keys}K.msp`)
	]);
});

test('a skin without a key count for the chosen version cannot be chosen', async ({ page }) => {
	await page.goto('/');
	await page.waitForLoadState('networkidle');
	const file = async (name: string, files: Files) => ({
		name,
		mimeType: '',
		buffer: Buffer.from(await (await zip(files)).arrayBuffer())
	});
	await page
		.getByLabel('Map or skin files')
		.setInputFiles([
			await file('two.osk', { 'skin.ini': '[General]\nName: Two\n[Mania]\nKeys: 2\n' }),
			await file('skin.osk', osuSkin)
		]);
	const two = page.getByRole('checkbox', { name: /Two/ });
	await page.getByRole('radio', { name: /Malody/ }).check();
	await expect(page.getByRole('button', { name: 'Convert 2 to Malody' })).toBeEnabled();
	await pick(page, 'Malody version', 'V (.msp)');
	await expect(two).toBeDisabled();
	await expect(page.getByText('Watari makes 4K to 10K skins for Malody V.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Convert 1 to Malody' })).toBeEnabled();

	// The version can still be changed if it refuses everything that is left.
	await page.getByRole('checkbox', { name: /Sample/ }).uncheck();
	await expect(page.getByRole('button', { name: 'Convert 0 to Malody' })).toBeDisabled();
	await pick(page, 'Malody version', '4.3.7 (.msz)');
	await expect(page.getByRole('button', { name: 'Convert 1 to Malody' })).toBeEnabled();
	await page.getByRole('radio', { name: /Etterna/ }).check();
	await expect(two).toBeDisabled();
});

test('a skin still fits when the window gets narrower', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/');
	await choose(page, 'sample.osk', osuSkin);
	for (const width of [820, 390, 320]) {
		await page.setViewportSize({ width, height: 800 });
		await expect
			.poll(() => page.evaluate(() => document.documentElement.scrollWidth), `at ${width}`)
			.toBeLessThanOrEqual(width);
	}
});

test('the sliders change the picture and the result, and go back', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	await choose(page, 'sample.osk', osuSkin);
	await page.getByRole('radio', { name: /Quaver/ }).check();
	const canvas = page.locator('canvas');
	const picture = () => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
	const drawn = await picture();
	const slider = page.getByRole('slider', { name: 'Hit position' });
	await slider.fill('700');
	await expect.poll(picture).not.toBe(drawn);
	await page.getByRole('button', { name: 'Convert to Quaver' }).click();
	const { files } = await download(page);
	// The receptor stays where it is, 648 from the top.
	expect((await files.get('skin.ini')!.text()).split('[7K]')[0]).toContain('HitPosOffsetY = 52');
	await page.getByRole('slider', { name: 'Combo position' }).fill('100');
	await page.getByRole('button', { name: 'Convert to Quaver' }).click();
	const moved = await download(page);
	expect((await moved.files.get('skin.ini')!.text()).split('[7K]')[0]).toContain(
		'ComboPosY = -284'
	);
	const reset = page.getByRole('button', { name: 'Reset' });
	await reset.click();
	await expect.poll(picture).toBe(drawn);
	// The sizes for all key counts go back too.
	await expect(reset).toBeDisabled();
	await page.getByRole('slider', { name: 'Combo size' }).fill('150');
	await expect.poll(picture).not.toBe(drawn);
	await reset.click();
	await expect.poll(picture).toBe(drawn);
	await expect(page.getByRole('link', { name: /^Download/ })).toHaveCount(0);
});

test('direction, keys, sizes, stage and sounds change the result', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	await choose(page, 'sample.qs', quaverSkin);
	await page.getByRole('radio', { name: /osu!mania/ }).check();
	const canvas = page.locator('canvas');
	const picture = () => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
	let drawn = await picture();
	const malodyV = async () => {
		await page.getByRole('radio', { name: /Malody/ }).check();
		await pick(page, 'Malody version', 'V (.msp)');
	};
	const changes = async (change: Promise<unknown>) => {
		await change;
		await expect.poll(picture).not.toBe(drawn);
		drawn = await picture();
	};
	await changes(pick(page, 'Scroll direction', 'Up'));
	await changes(page.getByRole('slider', { name: 'Combo size' }).fill('150'));
	await changes(page.getByRole('slider', { name: 'Column spacing' }).fill('16'));
	await malodyV();
	await expect.poll(picture).not.toBe(drawn);
	const middle = await picture();
	await page.getByRole('radio', { name: /osu!mania/ }).check();
	await expect.poll(picture).toBe(drawn);
	await changes(page.getByRole('slider', { name: 'Stage position' }).fill('-200'));
	await pick(page, 'Hit sounds', 'None');
	for (const name of [/^5K/, /^7K/]) await page.getByRole('checkbox', { name }).uncheck();
	await page.getByRole('button', { name: 'Convert to osu!mania' }).click();
	const { files } = await download(page);
	const four = (await files.get('skin.ini')!.text()).split('Keys: 4')[1]!.split('[Mania]')[0]!;
	expect(four).toContain('UpsideDown: 1');
	expect(four).toContain('ColumnSpacing: 10,10,10');
	expect(files.get('soft-hitnormal.wav')!.size).toBe(926);

	// The player chooses the direction in Quaver, and Malody V has neither gaps nor another place.
	await malodyV();
	await expect.poll(picture).toBe(middle);
	await expect(page.getByRole('slider', { name: 'Combo size' })).toHaveValue('150');
	for (const name of ['Column spacing', 'Stage position'])
		await expect(page.getByRole('slider', { name })).toHaveCount(0);
	for (const name of ['Scroll direction', 'Hit sounds'])
		await expect(page.getByRole('combobox', { name })).toHaveCount(0);
});

test('the preview stops where judgements in Quaver stop growing', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	// All of them have one size, so the largest is what counts, not the one in the preview.
	const large = png(200, 300, RED);
	await choose(page, 'sample.osk', { ...osuSkin, 'mania-hit300.png': large });
	const canvas = page.locator('canvas');
	const picture = () => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
	const size = page.getByRole('slider', { name: 'Judgement size' });
	await page.getByRole('radio', { name: /Quaver/ }).check();
	await size.fill('190');
	await expect(page.getByText('190%')).toBeVisible();
	const largest = await picture();
	await size.fill('200');
	await expect(page.getByText('200%')).toBeVisible();
	expect(await picture()).toBe(largest);
	await page.getByRole('radio', { name: /Malody/ }).check();
	await expect.poll(picture).not.toBe(largest);
});

test('for Etterna only 4K and 7K can be chosen, and there are no sliders', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	// Here the preview is as wide with sliders as without.
	await page.setViewportSize({ width: 390, height: 800 });
	await page.goto('/');
	const five = {
		'5k/HitObjects/note-hitobject-1.png': quaverSkin['4k/HitObjects/note-holdend-1.png']!
	};
	await choose(page, 'sample.qs', {
		...quaverSkin,
		...five,
		'skin.ini': `${quaverSkin['skin.ini']}\n[5K]\nColumnSize = 80\n`
	});
	const canvas = page.locator('canvas');
	const picture = () => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
	const drawn = await picture();
	await page.getByRole('radio', { name: /osu!mania/ }).check();
	const slider = page.getByRole('slider', { name: 'Hit position' });
	await slider.fill('500');
	await pick(page, 'Note colour', '16th notes');
	await expect.poll(picture).not.toBe(drawn);

	await page.getByRole('radio', { name: /Etterna/ }).check();
	await expect(slider).toHaveCount(0);
	// Neither the slider nor the colour for osu! counts here.
	await expect.poll(picture).toBe(drawn);
	await expect(page.getByRole('checkbox', { name: /^5K/ })).toBeDisabled();
	const convert = page.getByRole('button', { name: 'Convert to Etterna' });
	await page.getByRole('checkbox', { name: /^4K/ }).uncheck();
	await page.getByRole('checkbox', { name: /^7K/ }).uncheck();
	await expect(convert).toBeDisabled();
	await convert.press('Enter');
	await expect(page.getByRole('alert')).toHaveText(
		'Watari makes 4K and 7K skins for Etterna. Choose one of them.'
	);
	await page.getByRole('checkbox', { name: /^4K/ }).check();
	await convert.click();
	await expect(page.getByRole('region', { name: 'Converted successfully!' })).toBeVisible();

	await page.getByRole('radio', { name: /osu!mania/ }).check();
	await expect(slider).toHaveValue('500');
	await expect(page.getByRole('checkbox', { name: /^5K/ })).toBeEnabled();
});

test('holds that end early in the skin can get their full length', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	await choose(page, 'sample.osk', {
		...osuSkin,
		// The preview that stands still shows a hold in the first column.
		'skin.ini': String(osuSkin['skin.ini']).replace(
			'NoteImage0H:',
			'NoteImage0L: mania-note2L\nNoteImage0T: mania-note2T\nNoteImage0H:'
		),
		// Far empty at the top, then the end of the hold in red.
		'mania-note2L.png': png(16, 4000, (_, y) => (y < 10 ? CLEAR : y < 15 ? RED : GREEN)),
		'mania-note2T.png': png(80, 40, CLEAR)
	});
	const holds = page.getByRole('combobox', { name: 'Percy', exact: true });
	// Neither can do that.
	await page.getByRole('radio', { name: /Quaver/ }).check();
	await expect(page.getByRole('combobox', { name: 'Hit sounds' })).toBeVisible();
	await expect(holds).toHaveCount(0);
	await page.getByRole('radio', { name: /Etterna/ }).check();
	await expect(holds).toBeVisible();

	const metrics = async () => {
		await page.getByRole('button', { name: 'Convert to Etterna' }).click();
		await expect(page.getByRole('region', { name: 'Converted successfully!' })).toBeVisible();
		const { files } = await download(page);
		const text = await files.get('NoteSkins/dance/Sample_skin/metrics.ini')!.text();
		const caps = [...files.keys()].filter((path) => path.includes('/dance/') && /cap/.test(path));
		return { stop: /\[Down\]\r\nStop\w+=(-?\d+)/.exec(text)?.[1], caps: caps.length };
	};
	// 82 empty and an end of 41, on a note of 20 with an end of 40, at 64 for 83.2.
	expect(await metrics()).toEqual({ stop: '-87', caps: 8 });

	const picture = () =>
		page.locator('canvas').evaluate((element: HTMLCanvasElement) => element.toDataURL());
	const short = await picture();
	await pick(page, 'Percy', 'osu!stable');
	await expect.poll(picture).not.toBe(short);
	const stable = await picture();
	// There 10 empty and an end of 5, from half a note above the beat.
	expect(await metrics()).toEqual({ stop: '-12', caps: 8 });
	await pick(page, 'Percy', 'Full length');
	await expect.poll(picture).not.toBe(stable);
	expect(await metrics()).toEqual({ stop: '4', caps: 0 });

	// In Malody the holds of the two are not told apart.
	await pick(page, 'Percy', 'osu!stable');
	await page.getByRole('radio', { name: /Malody/ }).check();
	await expect(holds).toContainText('Keep');
	await holds.click();
	await expect(page.getByRole('option')).toHaveText(['Keep', 'Full length']);
});

test('a preview that fails is explained, and its box stays', async ({ page }) => {
	await page.addInitScript(() => {
		const { postMessage } = Worker.prototype;
		Worker.prototype.postMessage = function (data: { method: string; keys: number }) {
			if (data.method === 'look' && data.keys === 7) data.keys = 3.5;
			postMessage.call(this, data);
		};
	});
	await page.goto('/');
	await choose(page, 'sample.osk', osuSkin);
	const seven = page.getByRole('button', { name: 'Preview 7K' });
	await seven.click();
	await expect(page.getByRole('alert')).toHaveText('The skin has no such key count.');
	await expect(page.getByText('No preview')).toBeVisible();
	await page.getByRole('button', { name: 'Preview 4K' }).click();
	await expect(page.getByRole('alert')).toBeEmpty();
	await expect(page.locator('canvas')).toBeVisible();
});

test('the preview moves unless less motion is wanted', async ({ page }) => {
	await page.goto('/');
	await choose(page, 'sample.osk', osuSkin);
	await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.reload();
	await choose(page, 'sample.osk', osuSkin);
	await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});

test('a skin with key counts that are not supported is explained', async ({ page }) => {
	await page.goto('/');
	const file = await zip({ 'skin.ini': '[Mania]\nKeys: 14' });
	const buffer = Buffer.from(await file.arrayBuffer());
	await page.waitForLoadState('networkidle');
	await page
		.getByLabel('Map or skin files')
		.setInputFiles({ name: 'coop.osk', mimeType: '', buffer });
	await expect(page.getByRole('alert')).toContainText('Nothing in these files can be converted.');
	await expect(page.getByText('Watari converts 1K to 10K.')).toBeVisible();
});

test('dropdowns are styled, work from the keyboard and fit at 320 wide', async ({ page }) => {
	await page.goto('/');
	await choose(page, 'sample.qs', quaverSkin);
	await page.getByRole('radio', { name: /osu!mania/ }).check();

	const scroll = page.getByRole('combobox', { name: 'Scroll direction' });
	await scroll.click();
	await expect(scroll).toHaveAttribute('aria-expanded', 'true');
	const scrollList = page.getByRole('listbox', { name: 'Scroll direction' });
	await expect(scrollList).toBeVisible();
	await expect(scrollList).toHaveCSS('background-color', 'rgb(56, 46, 50)');
	await expect(scrollList.getByRole('option', { name: 'Down' })).toHaveAttribute(
		'aria-selected',
		'true'
	);

	await page.getByText('Layout', { exact: true }).click();
	await expect(scroll).toHaveAttribute('aria-expanded', 'false');
	await expect(scrollList).toHaveCount(0);

	const colour = page.getByRole('combobox', { name: 'Note colour' });
	await colour.focus();
	await page.keyboard.press('ArrowDown');
	const colourList = page.getByRole('listbox', { name: 'Note colour' });
	await expect(colourList).toBeVisible();
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect(colour).toHaveText('8th notes');
	await expect(colourList).toHaveCount(0);

	await page.keyboard.press('Space');
	await expect(colourList).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(colourList).toHaveCount(0);
	await expect(colour).toHaveText('8th notes');

	await page.setViewportSize({ width: 320, height: 800 });
	await colour.scrollIntoViewIfNeeded();
	await colour.click();
	await expect(colourList).toBeVisible();
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
	const box = await colourList.boundingBox();
	expect(box).not.toBeNull();
	expect(box!.x).toBeGreaterThanOrEqual(0);
	expect(box!.x + box!.width).toBeLessThanOrEqual(320);
});

for (const width of [320, 390, 1280])
	test(`skins fit on a screen ${width} wide`, async ({ page }) => {
		await page.setViewportSize({ width, height: 800 });
		await page.goto('/');
		await choose(page, 'sample.qs', quaverSkin);
		await page.getByRole('radio', { name: /osu!mania/ }).check();
		await page.getByRole('button', { name: 'Convert to osu!mania' }).click();
		await expect(page.getByRole('link', { name: /^Download/ })).toBeVisible();
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);
		expect(overflow).toBeLessThanOrEqual(0);
	});

/** Builds a valid PCM WAV buffer with a 0.6s sine wave so Web Audio playback stays active. */
function toneWav(tag = '', seconds = 0.6): Buffer {
	const rate = 8000;
	const samples = Math.floor(rate * seconds);
	const dataBytes = samples * 2;
	const tagBytes = Buffer.from(tag, 'utf8');
	const pad = tagBytes.length % 2;
	const listBytes = tagBytes.length > 0 ? 12 + tagBytes.length + pad : 0;
	const buf = Buffer.alloc(44 + dataBytes + listBytes);
	buf.write('RIFF', 0);
	buf.writeUInt32LE(36 + dataBytes + listBytes, 4);
	buf.write('WAVEfmt ', 8);
	buf.writeUInt32LE(16, 16);
	buf.writeUInt16LE(1, 20);
	buf.writeUInt16LE(1, 22);
	buf.writeUInt32LE(rate, 24);
	buf.writeUInt32LE(rate * 2, 28);
	buf.writeUInt16LE(2, 32);
	buf.writeUInt16LE(16, 34);
	buf.write('data', 36);
	buf.writeUInt32LE(dataBytes, 40);
	for (let i = 0; i < samples; i++)
		buf.writeInt16LE(Math.round(Math.sin((i / rate) * 440 * Math.PI * 2) * 8000), 44 + i * 2);
	if (tagBytes.length > 0) {
		const at = 44 + dataBytes;
		buf.write('LIST', at);
		buf.writeUInt32LE(4 + tagBytes.length + pad, at + 4);
		buf.write('INFO', at + 8);
		tagBytes.copy(buf, at + 12);
	}
	return buf;
}

function taggedAudio(header: number[], tag: string): Buffer {
	const buf = Buffer.alloc(64);
	Buffer.from(header).copy(buf, 0);
	Buffer.from(tag, 'utf8').copy(buf, 12);
	return buf;
}

test('key-count tabs select preview independently of checkboxes and work from keyboard', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	await choose(page, 'sample.osk', osuSkin);

	// No visible "Preview" buttons inside the tabs.
	await expect(page.getByRole('button', { name: 'Preview', exact: true })).toHaveCount(0);
	const fourTab = page.locator('.key-tab').filter({ hasText: '4K' });
	const sevenTab = page.locator('.key-tab').filter({ hasText: '7K' });
	await expect(fourTab).toHaveAttribute('aria-current', 'true');
	const canvas = page.locator('canvas');
	const picture = () => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
	const four = await picture();

	// Clicking the 7K tab switches the preview.
	await sevenTab.getByRole('button', { name: 'Preview 7K' }).click();
	await expect(sevenTab).toHaveAttribute('aria-current', 'true');
	await expect(fourTab).not.toHaveAttribute('aria-current', 'true');
	await expect.poll(picture).not.toBe(four);

	// Unchecking 4K checkbox does not switch the preview back.
	await fourTab.getByRole('checkbox', { name: '4K' }).uncheck();
	await expect(sevenTab).toHaveAttribute('aria-current', 'true');

	// Keyboard Enter selects the 4K tab.
	await fourTab.getByRole('button', { name: 'Preview 4K' }).focus();
	await page.keyboard.press('Enter');
	await expect(fourTab).toHaveAttribute('aria-current', 'true');
	await expect.poll(picture).toBe(four);
});

test('custom skin hit sounds support drop auto-match, validation, Web Audio preview, clear and export', async ({
	page
}) => {
	const errors: string[] = [];
	page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
	page.on('pageerror', (error) => errors.push(error.message));

	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/osu-mania-to-quaver-skin-converter/');
	await choose(page, 'sample.osk', osuSkin);

	await pick(page, 'Hit sounds', 'Custom files');
	const group = page.getByRole('group', { name: 'Custom hit sounds' });
	await expect(group).toBeVisible();
	for (const label of ['Normal', 'Whistle', 'Finish', 'Clap'])
		await expect(group.locator('.hs-slot-name', { hasText: label })).toBeVisible();

	// Switching to Etterna and Malody V hides both Hit sounds and Custom hit sounds; switching back restores.
	await page.getByRole('radio', { name: /Etterna/ }).check();
	await expect(page.getByRole('combobox', { name: 'Hit sounds' })).toHaveCount(0);
	await expect(group).toHaveCount(0);
	await page.getByRole('radio', { name: /Malody/ }).check();
	await pick(page, 'Malody version', 'V (.msp)');
	await expect(page.getByRole('combobox', { name: 'Hit sounds' })).toHaveCount(0);
	await expect(group).toHaveCount(0);
	await page.getByRole('radio', { name: /Quaver/ }).check();
	await expect(group).toBeVisible();

	// Rejects .flac via file input.
	const flac = Buffer.from([0x66, 0x4c, 0x61, 0x43, 0, 0, 0, 0x22]);
	await group.getByLabel('Normal hit sound file').setInputFiles({
		name: 'bad.flac',
		mimeType: 'audio/flac',
		buffer: flac
	});
	await expect(page.getByRole('alert')).toHaveText(
		'bad.flac is not an MP3, OGG or WAV audio file.'
	);

	// Multi-file drop auto-matches keywords (normal-hitclap.mp3 must match Clap, not Normal).
	const normalWav = toneWav('normal-tag');
	const whistleWav = toneWav('whistle-tag');
	const finishOgg = taggedAudio([0x4f, 0x67, 0x67, 0x53], 'finish-tag');
	const clapMp3 = taggedAudio([0x49, 0x44, 0x33, 4, 0, 0], 'clap-tag');

	await group.locator('.hs-list').evaluate(
		(list, items) => {
			const dt = new DataTransfer();
			for (const item of items)
				dt.items.add(new File([new Uint8Array(item.bytes)], item.name, { type: item.type }));
			list.dispatchEvent(
				new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt })
			);
			list.dispatchEvent(
				new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
			);
			list.dispatchEvent(
				new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })
			);
		},
		[
			// A whole skin has more than one for a slot, and sounds of sliders.
			{ name: 'drum-hitclap.wav', bytes: [...whistleWav], type: 'audio/wav' },
			{ name: 'normal-sliderslide.wav', bytes: [...whistleWav], type: 'audio/wav' },
			{ name: 'normal-hitwhistle.wav', bytes: [...whistleWav], type: 'audio/wav' },
			{ name: 'drum-hitfinish.ogg', bytes: [...finishOgg], type: 'audio/ogg' },
			{ name: 'normal-hitclap.mp3', bytes: [...clapMp3], type: 'audio/mpeg' },
			{ name: 'soft-hitnormal.wav', bytes: [...normalWav], type: 'audio/wav' },
			{ name: 'soft-hitclap.wav', bytes: [...whistleWav], type: 'audio/wav' }
		]
	);

	await expect(group).toContainText('soft-hitnormal.wav');
	await expect(group).toContainText('normal-hitwhistle.wav');
	await expect(group).toContainText('drum-hitfinish.ogg');
	await expect(group).toContainText('normal-hitclap.mp3');

	// Web Audio API play/pause works without CSP errors.
	const playNormal = group.getByRole('button', { name: 'Play Normal' });
	await playNormal.click();
	const pauseNormal = group.getByRole('button', { name: 'Pause Normal' });
	await expect(pauseNormal).toHaveAttribute('aria-pressed', 'true');
	await pauseNormal.click();
	await expect(group.getByRole('button', { name: 'Play Normal' })).toHaveAttribute(
		'aria-pressed',
		'false'
	);

	// Per-row single-file drop replaces that slot without triggering global file open.
	const altWhistle = taggedAudio([0x4f, 0x67, 0x67, 0x53], 'alt-whistle');
	await group
		.locator('.hs-row')
		.nth(1)
		.evaluate(
			(row, bytes) => {
				const dt = new DataTransfer();
				dt.items.add(new File([new Uint8Array(bytes)], 'my-cue.ogg', { type: 'audio/ogg' }));
				row.dispatchEvent(
					new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt })
				);
				row.dispatchEvent(
					new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })
				);
			},
			[...altWhistle]
		);
	await expect(group).toContainText('my-cue.ogg');
	await expect(page.getByRole('radio', { name: /Quaver/ })).toBeChecked();

	// Clear stops playback if active and empties the slot.
	await group.getByRole('button', { name: 'Play Normal' }).click();
	await expect(group.getByRole('button', { name: 'Pause Normal' })).toBeVisible();
	await group.getByRole('button', { name: 'Clear Finish' }).click();
	await expect(group).not.toContainText('drum-hitfinish.ogg');
	await group.getByRole('button', { name: 'Clear Normal' }).click();
	await expect(group).not.toContainText('soft-hitnormal.wav');

	// Re-add Normal via file input for export verification.
	await group.getByLabel('Normal hit sound file').setInputFiles({
		name: 'custom-normal.wav',
		mimeType: 'audio/wav',
		buffer: normalWav
	});
	await expect(group).toContainText('custom-normal.wav');

	// Fits at 320 px wide with the 4-row list open.
	await page.setViewportSize({ width: 320, height: 800 });
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
		.toBeLessThanOrEqual(320);

	// Convert to Quaver.
	await page.getByRole('button', { name: 'Convert to Quaver' }).click();
	const quaverOut = await download(page);
	expect(await quaverOut.files.get('SFX/sound-hit.wav')!.text()).toContain('normal-tag');
	expect(await quaverOut.files.get('SFX/sound-hitwhistle.wav')!.text()).toContain('alt-whistle');
	expect(await quaverOut.files.get('SFX/sound-hitclap.wav')!.text()).toContain('clap-tag');

	// Convert to Malody 4.3.7.
	await page.getByRole('radio', { name: /Malody/ }).check();
	await pick(page, 'Malody version', '4.3.7 (.msz)');
	await page.getByRole('button', { name: 'Convert to Malody' }).click();
	const malodyOut = await download(page);
	expect(await malodyOut.files.get('hit.wav')!.text()).toContain('normal-tag');
	expect(await malodyOut.files.get('script-key-4K.mui')!.text()).toContain('@best hit.wav');

	// Verify osu!mania export too using a Quaver skin input.
	await choose(page, 'sample.qs', quaverSkin);
	await page.getByRole('radio', { name: /osu!mania/ }).check();
	await pick(page, 'Hit sounds', 'Custom files');
	const osuGroup = page.getByRole('group', { name: 'Custom hit sounds' });
	await osuGroup.getByLabel('Normal hit sound file').setInputFiles({
		name: 'hit.ogg',
		mimeType: 'audio/ogg',
		buffer: taggedAudio([0x4f, 0x67, 0x67, 0x53], 'osu-hit')
	});
	await osuGroup.getByLabel('Clap hit sound file').setInputFiles({
		name: 'clap.mp3',
		mimeType: 'audio/mpeg',
		buffer: clapMp3
	});
	// A file that is still being checked changes the options after the click, which stops the conversion.
	await expect(osuGroup).toContainText('hit.ogg');
	await expect(osuGroup).toContainText('clap.mp3');
	await page.getByRole('button', { name: 'Convert to osu!mania' }).click();
	const osuOut = await download(page);
	for (const set of ['normal', 'soft', 'drum']) {
		expect(await osuOut.files.get(`${set}-hitnormal.ogg`)!.text()).toContain('osu-hit');
		expect(await osuOut.files.get(`${set}-hitclap.mp3`)!.text()).toContain('clap-tag');
	}

	expect(errors).toEqual([]);
});

test('batch skin conversion unwraps custom hit sound files safely over postMessage', async ({
	page
}) => {
	await page.goto('/');
	await page.waitForLoadState('networkidle');
	const file = async (name: string, files: Files) => ({
		name,
		mimeType: '',
		buffer: Buffer.from(await (await zip(files)).arrayBuffer())
	});
	await page.getByLabel('Map or skin files').setInputFiles([
		await file('one.osk', osuSkin),
		await file('two.osk', {
			...osuSkin,
			'skin.ini': String(osuSkin['skin.ini']).replace('Sample skin', 'Second skin')
		})
	]);
	await page.getByRole('radio', { name: /Quaver/ }).check();
	await page.getByRole('button', { name: 'Edit Skin: Sample skin' }).click();
	// This box comes with the preview and moves the ones below it.
	await expect(page.getByRole('group', { name: 'Layout' })).toBeVisible();
	await pick(page, 'Hit sounds', 'Custom files');
	const group = page.getByRole('group', { name: 'Custom hit sounds' });
	await group.getByLabel('Normal hit sound file').setInputFiles({
		name: 'batch-hit.ogg',
		mimeType: 'audio/ogg',
		buffer: taggedAudio([0x4f, 0x67, 0x67, 0x53], 'batch-tag')
	});
	await expect(group).toContainText('batch-hit.ogg');
	await page.getByRole('button', { name: 'Done' }).click();

	await page.getByRole('button', { name: 'Convert 2 to Quaver' }).click();
	await expect(page.getByRole('region', { name: '2 of 2 converted' })).toBeVisible();
	const { files } = await download(page);
	const editedQs = files.get('Sample skin.qs')!;
	const inner = new Map<string, Blob>();
	for (const entry of await new ZipReader(new BlobReader(editedQs)).getEntries())
		if (!entry.directory) inner.set(entry.filename, await entry.getData(new BlobWriter()));
	expect(await inner.get('SFX/sound-hit.wav')!.text()).toContain('batch-tag');
});
