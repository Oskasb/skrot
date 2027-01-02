// Site surfaces in the editor: which sites get pads beneath their buildings, with what paving, and drawing the pads.
//
// The roads document keeps one entry per paved site ({site, paved, margin, grade, bank}); the pads come from the site
// data (sites.js) and are cached per site. Undo entries hold a copy of the entries (swap()).

import { ENUMS } from '../../client/js/application/ENUMS.js';
import { evt } from '../../client/js/application/event/evt.js';
import { unionRect } from './roads.js';
import { SITE_DEFAULTS, siteFootprints, padCorners, padDistance } from './sites.js';

class SiteEditor {
	constructor(layers, { fetchData, onChange }) {
		this.layers = layers;
		this.fetchData = fetchData;
		this.onChange = onChange || (() => {});
		this.configs = []; // the document's entries
		this.cache = new Map(); // site id -> {label, pos, buildings: pads}
		this.selected = null; // site id
		this.dirty = false;
	}

	config(siteId = this.selected) {
		return this.configs.find((c) => c.site === siteId) || null;
	}

	/** Compute (once) the pads of a site from its data. */
	async ensure(siteId) {
		if (!this.cache.has(siteId)) {
			// The promise while computing, the result once done (padsOf reads only results).
			const pending = siteFootprints(siteId, this.fetchData, (x, z) => this.layers.baseHeightAt(x, z))
				.then((r) => { this.cache.set(siteId, r); return r; }, (e) => { this.cache.delete(siteId); throw e; });
			this.cache.set(siteId, pending);
		}
		return this.cache.get(siteId);
	}

	async ensureAll() {
		for (const c of this.configs) {
			try { await this.ensure(c.site); } catch (e) { console.warn('site pads', c.site, e); this.cache.delete(c.site); }
		}
	}

	/** The buildings of sites changed on disk: their pads are measured again, and the ground under them follows. */
	async measureAgain() {
		const covered = () => this.configs.reduce((r, c) => unionRect(r, this.footprint(c)), null);
		const before = covered();
		this.cache.clear();
		await this.ensureAll();
		this.apply();
		this.layers.invalidate(unionRect(before, covered()));
		this.onChange();
	}

	/** Pads of a site if computed, else null. */
	padsOf(siteId) {
		const v = this.cache.get(siteId);
		return v && !(v instanceof Promise) && v.buildings ? v.buildings : null;
	}

	/** Hand the entries with computed pads to the layers. */
	apply() {
		this.layers.setSites(this.configs.filter((c) => this.padsOf(c.site)).map((c) => ({ cfg: c, pads: this.padsOf(c.site) })));
	}

	footprint(cfg) {
		const pads = cfg && this.padsOf(cfg.site);
		return pads ? this.layers.siteFootprint({ cfg, pads }) : null;
	}

	/** Change the entries and recompose what they covered before and cover after. */
	change(fn) {
		const before = this.configs.reduce((r, c) => unionRect(r, this.footprint(c)), null);
		fn();
		this.apply();
		const after = this.configs.reduce((r, c) => unionRect(r, this.footprint(c)), null);
		this.layers.invalidate(unionRect(before, after));
		this.dirty = true;
		this.onChange();
	}

	select(siteId) {
		this.selected = siteId;
		this.onChange();
		if (siteId) this.ensure(siteId).then(() => this.onChange(), () => {});
	}

	async setEnabled(siteId, on) {
		if (on) await this.ensure(siteId);
		this.change(() => {
			if (on && !this.config(siteId)) this.configs.push({ site: siteId, ...SITE_DEFAULTS });
			if (!on) this.configs = this.configs.filter((c) => c.site !== siteId);
		});
	}

	setProp(key, value) {
		const cfg = this.config();
		if (cfg) this.change(() => { cfg[key] = value; });
	}

	/** Recompute a site's pads from its data (after the site data or the base terrain changed). */
	async refresh(siteId = this.selected) {
		if (!siteId) return;
		const cfg = this.config(siteId);
		const before = this.footprint(cfg);
		this.cache.delete(siteId);
		await this.ensure(siteId);
		this.apply();
		this.layers.invalidate(unionRect(before, this.footprint(cfg)));
		this.onChange();
	}

	snapshot() {
		return { configs: structuredClone(this.configs), selected: this.selected };
	}

	swap(s) {
		const current = this.snapshot();
		this.change(() => { this.configs = s.configs; });
		this.selected = s.selected;
		s.configs = current.configs;
		s.selected = current.selected;
		this.onChange();
	}

	/** Site whose pad (grown by its margin) contains a ground point: paved sites first, then any computed one. */
	siteAt(hit) {
		const test = (siteId, margin) => (this.padsOf(siteId) || []).some((p) => padDistance(p, hit.x, hit.z, margin) === 0);
		for (const c of this.configs) if (test(c.site, c.margin)) return c.site;
		for (const id of this.cache.keys()) if (test(id, SITE_DEFAULTS.margin)) return id;
		return null;
	}

	draw(camera, heightAt) {
		const line = { from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 }, color: 'CYAN' };
		const outline = (p, grow, color) => {
			const cs = padCorners(p, grow);
			for (let i = 0; i < 4; i++) {
				const [ax, az] = cs[i], [bx, bz] = cs[(i + 1) % 4];
				const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 20));
				for (let k = 0; k < n; k++) {
					const x0 = ax + ((bx - ax) * k) / n, z0 = az + ((bz - az) * k) / n;
					const x1 = ax + ((bx - ax) * (k + 1)) / n, z1 = az + ((bz - az) * (k + 1)) / n;
					line.from.x = x0; line.from.z = z0; line.from.y = heightAt(x0, z0) + 1;
					line.to.x = x1; line.to.z = z1; line.to.y = heightAt(x1, z1) + 1;
					line.color = color;
					evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, line);
				}
			}
		};
		for (const c of this.configs) {
			const pads = this.padsOf(c.site);
			if (!pads) continue;
			for (const p of pads) outline(p, c.margin || 0, c.site === this.selected ? 'YELLOW' : 'CYAN');
		}
		if (this.selected && !this.config()) {
			for (const p of this.padsOf(this.selected) || []) outline(p, SITE_DEFAULTS.margin, 'GREY');
		}
	}
}

export { SiteEditor };
