import { error } from '@sveltejs/kit';
import { pairs } from '#lib/games.ts';
import type { EntryGenerator, PageLoad } from './$types';

export const entries: EntryGenerator = () => pairs.map(({ slug }) => ({ pair: slug }));

export const load: PageLoad = ({ params }) => {
	const pair = pairs.find(({ slug }) => slug === params.pair);
	if (!pair) error(404, 'There is no such page.');
	return { pair };
};
