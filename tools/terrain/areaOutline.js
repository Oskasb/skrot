// A first outline for a site that has none: round its buildings, and for an airport round the runways near it too.

import { hullAround } from '../../client/js/application/utils/AreaShape.js';
import { padCorners } from './sites.js';
import { surfaceRect } from './surfaces.js';

const MARGIN = 40;            // m beyond the buildings and runways
const RUNWAY_DISTANCE = 1500; // m from an airport within which a runway belongs to it
const LONE_RADIUS = 250;      // m round a site without buildings
const LONE_CORNERS = 12;

/** pads: siteFootprints().buildings. surfaces: of the roads document; texel, origin: of its ground map (surfaceRect). */
function suggestOutline(site, pads, surfaces = [], texel = 1, origin = 0) {
	const points = pads.flatMap((p) => padCorners(p, MARGIN));
	if (site.category === 'airport') {
		for (const s of surfaces) {
			const r = surfaceRect(s, texel, 0, origin);
			const dx = Math.max(r.minX - site.pos[0], 0, site.pos[0] - r.maxX), dz = Math.max(r.minZ - site.pos[2], 0, site.pos[2] - r.maxZ);
			if (Math.hypot(dx, dz) > RUNWAY_DISTANCE) continue;
			for (const x of [r.minX - MARGIN, r.maxX + MARGIN]) for (const z of [r.minZ - MARGIN, r.maxZ + MARGIN]) points.push([x, z]);
		}
	}
	if (!points.length) {
		for (let i = 0; i < LONE_CORNERS; i++) {
			const a = (i / LONE_CORNERS) * Math.PI * 2;
			points.push([site.pos[0] + Math.cos(a) * LONE_RADIUS, site.pos[2] + Math.sin(a) * LONE_RADIUS]);
		}
	}
	return hullAround(points).map(([x, z]) => [Math.round(x), Math.round(z)]);
}

export { suggestOutline };
