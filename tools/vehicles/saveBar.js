// Save / Revert buttons and a status line for a set of edited documents (repository path -> document envelope).

import { writeContent } from '../shared/contentClient.js';

class SaveBar {
	/**
	 * @param {HTMLElement} root  element the bar is appended to
	 * @param {function(): Promise} onRevert  reloads the documents from disk and rebuilds the panel
	 */
	constructor(root, onRevert) {
		this.dirty = new Map();
		this.saving = false;
		this.el = document.createElement('div');
		this.el.innerHTML = '<div class="se-actions"><button class="se-save">Save</button><button class="se-revert">Revert</button></div>' +
			'<div class="se-status muted small" role="status"></div>';
		root.appendChild(this.el);
		this.saveButton = this.el.querySelector('.se-save');
		this.revertButton = this.el.querySelector('.se-revert');
		this.status = this.el.querySelector('.se-status');
		this.saveButton.addEventListener('click', () => this.save());
		this.revertButton.addEventListener('click', async () => {
			if (!confirm('Discard these unsaved changes?')) return;
			try {
				await onRevert();
			} catch (e) {
				this.setStatus(`Revert failed: ${e.message}`, 'error');
			}
		});
		this.show();
	}

	/** Edits not on disk yet, a save under way included. */
	hasUnsavedChanges() {
		return this.saving || this.dirty.size > 0;
	}

	mark(rec) {
		this.dirty.set(rec.path, rec.doc);
		this.setStatus('');
		this.show();
	}

	show() {
		const n = this.dirty.size;
		this.saveButton.disabled = this.revertButton.disabled = n === 0 || this.saving;
		this.saveButton.textContent = n ? `Save (${n} file${n > 1 ? 's' : ''})` : 'Save';
	}

	setStatus(text, kind) {
		this.status.textContent = text;
		this.status.dataset.kind = kind || '';
	}

	async save() {
		// Snapshot what is sent, so an edit made while saving stays unsaved.
		const sent = [...this.dirty].map(([path, doc]) => ({ path, doc: JSON.parse(JSON.stringify(doc)) }));
		this.dirty.clear();
		this.saving = true;
		this.show();
		this.setStatus('Saving…');
		try {
			const result = await writeContent({ writes: sent });
			this.setStatus(`Saved ${result.written.length} file(s).`, 'ok');
		} catch (e) {
			for (const w of sent) if (!this.dirty.has(w.path)) this.dirty.set(w.path, w.doc);
			this.setStatus(`Save failed:\n${e.message}`, 'error');
		}
		this.saving = false;
		this.show();
	}
}

export { SaveBar };
