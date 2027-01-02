import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SETTINGS_FALLBACK, visiblePages} from '../../client/js/application/utils/SettingsTable.js';

const table = JSON.parse(readFileSync(new URL('../../data/json/ui/config/ui_settings.json', import.meta.url), 'utf8')).data;

test('the code copy of the settings pages equals the document', () => {
	assert.deepEqual(SETTINGS_FALLBACK.pages, table.pages);
});

test('sound has its own settings page, shown only where there is audio', () => {
	const labels = (controls) => visiblePages(table, controls).map((page) => page.label);
	assert.deepEqual(labels(['audio']), ['GENERAL', 'SOUND', 'UI']);
	assert.deepEqual(labels([]), ['GENERAL', 'UI']);
	assert.deepEqual(table.pages.filter((page) => page.controls === 'audio').map((page) => page.label), ['SOUND']);
});
