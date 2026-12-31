// Sprite picker: the 8×8 particle atlas of a spawner's material, shown large beside the sidebar. A click picks one tile
// (pSprite); a drag over several picks a block that every particle takes a random tile from (pSprite and pSpriteVar).
// It stays open, so tiles can be tried on the running effect.
//
// Tiles are counted from the top left of the image, as the particle shader does (NodeParticleGeometry.customSpriteUv8x8).

const TILES = 8;

/** Shows one atlas tile as the background of an element. */
function showTile(el, url, column, row) {
	el.style.backgroundImage = url ? `url("${url}")` : '';
	el.style.backgroundSize = `${TILES * 100}% ${TILES * 100}%`;
	el.style.backgroundPosition = `${column / (TILES - 1) * 100}% ${row / (TILES - 1) * 100}%`;
}

class SpritePicker {
	/** @param {HTMLElement} root  the editor's element; the picker goes away with its content */
	constructor(root) {
		this.el = document.createElement('div');
		this.el.className = 'fx-picker';
		this.el.popover = 'manual'; // the top layer: not clipped by the sidebar, and a click in the view keeps it open
		this.el.innerHTML = `
			<div class="fx-picker-head"><b></b><span class="muted small"></span><button data-close aria-label="Close">✕</button></div>
			<div class="fx-picker-grid"></div>
			<div class="muted small">Click a tile, or drag over several to give each particle a random one of them. Esc closes.</div>`;
		root.appendChild(this.el);
		this.info = this.el.querySelector('.small');
		this.target = null; // { title, url, value: {x, y, columns, rows}, onPick }
		this.from = null; // tile a drag started on
		this.over = null; // tile it is over

		const grid = this.el.querySelector('.fx-picker-grid');
		this.cells = Array.from({ length: TILES * TILES }, (_, i) => {
			const cell = document.createElement('button');
			const tile = { x: i % TILES, y: Math.floor(i / TILES) };
			cell.title = `Column ${tile.x}, row ${tile.y}`;
			cell.setAttribute('aria-label', cell.title);
			cell.addEventListener('pointerdown', (e) => {
				if (e.button !== 0) return;
				e.preventDefault();
				this.from = this.over = tile;
				this.show();
			});
			cell.addEventListener('pointerenter', () => {
				if (!this.from) return;
				this.over = tile;
				this.show();
			});
			cell.addEventListener('click', (e) => { if (e.detail === 0) this.pick(tile, tile); }); // keyboard
			grid.appendChild(cell);
			return cell;
		});

		this.el.querySelector('[data-close]').addEventListener('click', () => this.close());
		// On the window, for a drag that ends outside; gone with the picker.
		const listen = (type, run) => {
			const handler = (e) => {
				if (this.el.isConnected) run(e);
				else window.removeEventListener(type, handler);
			};
			window.addEventListener(type, handler);
		};
		listen('pointerup', () => { if (this.from) this.pick(this.from, this.over); });
		listen('pointercancel', () => { this.from = null; this.show(); });
		listen('keydown', (e) => { if (e.key === 'Escape') this.close(); });
	}

	get isOpen() { return this.el.matches(':popover-open'); }

	open(target) {
		this.target = target;
		this.el.querySelector('b').textContent = target.title;
		this.cells.forEach((cell, i) => showTile(cell, target.url, i % TILES, Math.floor(i / TILES)));
		if (!this.isOpen) this.el.showPopover();
		this.show();
	}

	close() {
		this.from = null;
		if (this.isOpen) this.el.hidePopover();
	}

	pick(a, b) {
		this.from = null;
		this.target.onPick(block(a, b));
		this.show();
	}

	/** Marks the picked tiles, or the ones a drag is over. */
	show() {
		if (!this.target) return;
		const { x, y, columns, rows } = this.from ? block(this.from, this.over) : this.target.value();
		this.cells.forEach((cell, i) => {
			const cx = i % TILES, cy = Math.floor(i / TILES);
			cell.classList.toggle('picked', cx >= x && cx < x + columns && cy >= y && cy < y + rows);
		});
		this.info.textContent = columns * rows > 1 ? `Column ${x}, row ${y} · ${columns} × ${rows} tiles at random` : `Column ${x}, row ${y}`;
	}
}

function block(a, b) {
	return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), columns: Math.abs(a.x - b.x) + 1, rows: Math.abs(a.y - b.y) + 1 };
}

export { SpritePicker, showTile };
