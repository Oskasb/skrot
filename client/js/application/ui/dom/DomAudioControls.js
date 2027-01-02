const VOLUMES = [
	['master', 'Master'],
	['effects', 'Effects'],
	['music', 'Music'],
	['voice', 'Voice'],
];

class DomAudioControls {
	constructor(parent, {getPreferences = () => ({}), onGainChange = () => {}, onMuteChange = () => {}, onUiSound = () => {}} = {}) {
		const preferences = getPreferences();
		this.root = document.createElement('fieldset');
		this.root.className = 'audio_controls';
		this.root.setAttribute('aria-label', 'Audio controls');
		const legend = document.createElement('legend');
		legend.textContent = 'Audio';
		this.root.append(legend);

		for (const [bus, labelText] of VOLUMES) {
			const row = document.createElement('div');
			row.className = 'audio_control';
			const id = `audio_volume_${bus}`;
			const label = document.createElement('label');
			label.htmlFor = id;
			label.textContent = labelText;
			const input = document.createElement('input');
			input.id = id;
			input.type = 'range';
			input.min = '0';
			input.max = '1';
			input.step = '0.01';
			input.value = String(Number.isFinite(preferences[bus]) ? Math.min(1, Math.max(0, preferences[bus])) : 1);
			const output = document.createElement('output');
			output.htmlFor = id;
			output.value = Number(input.value).toFixed(2);
			input.addEventListener('input', () => {
				const value = Number(input.value);
				output.value = value.toFixed(2);
				onGainChange(bus, value);
			});
			input.addEventListener('change', onUiSound);
			row.append(label, input, output);
			this.root.append(row);
		}

		const muteLabel = document.createElement('label');
		muteLabel.className = 'audio_mute';
		const mute = document.createElement('input');
		mute.type = 'checkbox';
		mute.checked = preferences.muted === true;
		mute.addEventListener('change', () => {
			onMuteChange(mute.checked);
			onUiSound();
		});
		muteLabel.append(mute, document.createTextNode('Mute audio'));
		this.root.append(muteLabel);
		parent.append(this.root);
	}

	dispose() {
		this.root.remove();
	}
}

export {DomAudioControls};