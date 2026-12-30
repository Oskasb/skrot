// Per-vehicle INPUT_* / DYNAMIC_* names: the audit checks them against the piece's own docs (NAME_UNDEFINED).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAudit } from '../../tools/content/audit.js';

const FIX_SCHEMAS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'schemas');

test('INPUT_* and DYNAMIC_* names must be defined by the piece that uses them', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skrot-names-'));
	try {
		const schemas = path.join(dir, 'schemas');
		const content = path.join(dir, 'content');
		fs.mkdirSync(path.join(schemas, 'game'), { recursive: true });
		fs.mkdirSync(content);
		fs.cpSync(path.join(FIX_SCHEMAS, '_shared'), path.join(schemas, '_shared'), { recursive: true });
		fs.copyFileSync(path.join(FIX_SCHEMAS, '_shared', 'Untyped.schema.json'), path.join(schemas, 'game', 'Piece.schema.json'));

		const write = (data, schema = 'urn:skrot:shared:Untyped') => {
			const doc = { _meta: { $schema: schema, lineage: {}, status: 'DRAFT' }, data };
			fs.writeFileSync(path.join(content, `${data.id}.json`), JSON.stringify(doc));
		};
		write({ id: 'piece_a', controllable: 'veh_a', inputs: ['in_pitch'], controls: ['pc_flight'], ui: ['pu_stick'] }, 'urn:skrot:game:Piece');
		write({ id: 'in_pitch', entry_id: 'INPUT_PITCH' });
		write({ id: 'pc_flight', entry_id: 'CONTROLS_FLIGHT', file: 'controls_a' });
		write({ id: 'controls_a', items: ['ctl_roll'] });
		write({ id: 'ctl_roll', entry_id: 'INPUT_ROLL', targets: [{ dynamic: 'DYNAMIC_ROLL' }, { dynamic: 'DYNAMIC_FLAP' }] });
		write({ id: 'veh_a', control_dynamics: ['cd_roll'] });
		write({ id: 'cd_roll', entry_id: 'DYNAMIC_ROLL', file: 'dyn_roll' });
		write({ id: 'dyn_roll', dynamic: 'SURFACE_ROLL', condition: { dynamic: 'DYNAMIC_SWEEP' } });
		write({ id: 'pu_stick', entry_id: 'STICK', file: 'ui_a' });
		write({ id: 'ui_a', items: ['el_stick'] });
		write({ id: 'el_stick', input_targets: [{ target: 'INPUT_PITCH' }, { target: 'INPUT_ROLL' }, { target: 'INPUT_YAW' }] });

		const r = runAudit({ contentRoot: content, schemaRoot: schemas });
		const found = r.issues.filter((i) => i.code === 'NAME_UNDEFINED').map((i) => [i.file, i.path]).sort();
		assert.deepEqual(found, [
			['ctl_roll.json', '/data/targets/1/dynamic'],
			['dyn_roll.json', '/data/condition/dynamic'],
			['el_stick.json', '/data/input_targets/2/target'],
		]);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
