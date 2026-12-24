import { origin } from '#lib/config.ts';
import { pairs } from '#lib/games.ts';

export const prerender = true;

export function GET(): Response {
	const urls = ['/', ...pairs.map(({ slug }) => `/${slug}/`), '/help/']
		.map((path) => `\t<url><loc>${origin}${path}</loc></url>\n`)
		.join('');
	return new Response(
		`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}</urlset>\n`,
		{ headers: { 'content-type': 'application/xml' } }
	);
}
