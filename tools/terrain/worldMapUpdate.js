// Makes the map anew after a save: tools/worldmap in a small frame in the corner photographs the world as it is on disk.
// It waits while the terrain is being edited, and starts again when something was saved meanwhile.

const START_DELAY = 5000;       // ms after a save: another may follow

class WorldMapUpdate {
	/** isEditing(): the frame rests while true. onStatus(text). */
	constructor({ isEditing, onStatus }) {
		this.onStatus = onStatus;
		this.frame = null;
		this.timer = null;
		this.again = null;      // terrain saved while its map was being made
		window.worldMapShouldWait = isEditing; // read by the page in the frame
		window.addEventListener('message', (e) => {
			if (!this.frame || e.source !== this.frame.contentWindow || !e.data.worldmap) return;
			onStatus(e.data.text);
			if (e.data.worldmap === 'ok' || e.data.worldmap === 'error') this.close();
		});
	}

	/** The saved terrain changed. */
	request(terrainId, delay = START_DELAY) {
		if (this.frame) {
			this.again = terrainId;
			return;
		}
		clearTimeout(this.timer);
		this.onStatus('The map will be updated…');
		this.timer = setTimeout(() => this.open(terrainId), delay);
	}

	open(terrainId) {
		this.frame = document.createElement('iframe');
		this.frame.className = 'world-map-frame';
		this.frame.src = `../worldmap/index.html#${new URLSearchParams({ terrain: terrainId, run: 1 })}`;
		document.body.appendChild(this.frame);
	}

	close() {
		this.frame.remove();
		this.frame = null;
		if (this.again) this.request(this.again);
		this.again = null;
	}
}

export { WorldMapUpdate };
