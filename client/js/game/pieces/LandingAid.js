// The optical landing aid of a carrier (the "meatball"): a column of cells beside the runway, between two rows of
// green datum lights. Each cell is seen from its own slice of height, so the pilot sees one ball of light that stands
// level with the datums on the glideslope, above them when too high, and sinks to the red cells when too low. Outside
// the slices, or too far to the side, there is no ball.
//
// solve() is plain geometry for any point in the world, for game logic (score, hints, an autopilot, wave-off rules).
// The lamps show what the pilot of the landing aircraft sees (LandingView.js), or the camera without one. The aid is stabilised: heights are measured against the horizon, so the
// ship's pitch and roll do not move the beam, only the place of the lens.
//
// Config: landingAid of a LightTexture document. Ship axes: +Z bow, +X port, +Y up. Angles are in degrees.

import { Vector3 } from 'three';
import { MATH } from '../../application/MATH.js';

const DEG = 180 / Math.PI;
const AZIMUTH_FADE = 1.5; // degrees over which the ball fades at the side of the beam
const lensWorld = new Vector3(), ahead = new Vector3(), toEye = new Vector3(), start = new Vector3();

class LandingAid {

	/**
	 * @param {object} config  landingAid of the LightTexture document
	 * @param {Map<string, {id, lamps: Array<{id, at}>}>} groups  resolved lamp groups by id
	 */
	constructor(config, groups) {
		this.config = config;
		const lampsOf = (id) => (groups.get(id) || { lamps: [] }).lamps;
		this.cells = lampsOf(config.ball); // top cell first
		const datums = lampsOf(config.datums), line = lampsOf(config.centreline);
		if (this.cells.length < 2 || !datums.length || line.length < 2) throw new Error('landingAid: ball, datums and centreline need lamps with positions');

		// The ball is centred in the cell level with the datums.
		const level = datums.reduce((sum, l) => sum + l.at[1], 0) / datums.length;
		this.centre = 0;
		this.cells.forEach((cell, i) => { if (Math.abs(cell.at[1] - level) < Math.abs(this.cells[this.centre].at[1] - level)) this.centre = i; });
		this.lens = new Vector3().fromArray(this.cells[this.centre].at);

		// The runway's centreline, from the stern to the bow.
		this.lineStart = new Vector3().fromArray(line[0].at);
		this.lineAhead = new Vector3().fromArray(line[line.length - 1].at).sub(this.lineStart).setY(0).normalize();

		this.waveOff = false;
		this.state = this.createState(); // what the lamps show, renewed by updateLamps
	}

	/**
	 * Metres the glideslope lies below the lens, so that a pilot who keeps the ball centred puts the hook down at the
	 * touchdown point: the eye comes in above and ahead of the hook.
	 */
	drop() {
		const aim = this.config.touchdown;
		if (!aim) return 0;
		const lensAlong = (this.lens.x - this.lineStart.x) * this.lineAhead.x + (this.lens.z - this.lineStart.z) * this.lineAhead.z;
		const toLens = lensAlong - aim.distance - aim.eyeAhead;
		return this.lens.y + Math.tan(this.config.glideslope / DEG) * toLens - this.lineStart.y - aim.eyeAbove;
	}

	createState() {
		return { distance: 0, angle: 0, error: 0, ball: 0, azimuth: 0, lineup: 0, beam: 0, visible: false, brightness: 0, waveOff: false };
	}

	/** True: the red wave-off lights flash, and the ball and datums go dark. */
	setWaveOff(on) {
		this.waveOff = on === true;
	}

	/** Horizontal direction of a landing, in the world. */
	landingDirection(shipObj3d, out) {
		return out.copy(this.lineAhead).applyQuaternion(shipObj3d.quaternion).setY(0).normalize();
	}

	/**
	 * How the approach looks from a point in the world.
	 * @param {Object3D} shipObj3d
	 * @param {Vector3} eye  world position, e.g. of the approaching aircraft
	 * @param {object} [out]  a state to fill (createState), to save garbage
	 * @returns {{distance, angle, error, ball, azimuth, lineup, beam, visible, brightness, waveOff}}
	 *   distance   metres to go along the landing direction to the lens; negative once past it
	 *   angle      degrees above the horizon, seen from the lens
	 *   error      degrees above (+) or below (-) the glideslope
	 *   ball       cells above (+) or below (-) the datums
	 *   azimuth    degrees to the right (+) or left (-) of the beam's middle, seen by the pilot
	 *   lineup     metres to the right (+) or left (-) of the runway's centreline, seen by the pilot
	 *   beam       0..1, how well the point is inside the beam sideways; 0 beside or past it
	 *   visible    the ball can be seen from there (it is dark during a wave-off all the same)
	 *   brightness 0..1, fading at the sides of the beam
	 */
	solve(shipObj3d, eye, out = this.createState()) {
		const { glideslope, cellAngle, azimuth } = this.config;
		this.landingDirection(shipObj3d, ahead);
		const rightOf = (v) => -v.x * ahead.z + v.z * ahead.x;

		lensWorld.copy(this.lens).applyQuaternion(shipObj3d.quaternion).add(shipObj3d.position);
		lensWorld.y -= this.drop();
		toEye.copy(eye).sub(lensWorld);
		out.distance = -(toEye.x * ahead.x + toEye.z * ahead.z);
		out.angle = Math.atan2(toEye.y, out.distance) * DEG;
		out.error = out.angle - glideslope;
		out.ball = out.error / cellAngle;
		out.azimuth = Math.atan2(rightOf(toEye), out.distance) * DEG;

		start.copy(this.lineStart).applyQuaternion(shipObj3d.quaternion).add(shipObj3d.position);
		out.lineup = rightOf(toEye.copy(eye).sub(start));

		const inBeam = out.distance > 0 ? MATH.clamp((azimuth - Math.abs(out.azimuth)) / AZIMUTH_FADE, 0, 1) : 0;
		out.beam = inBeam;
		const cell = this.centre - out.ball;
		out.visible = inBeam > 0 && cell > -1 && cell < this.cells.length;
		out.brightness = out.visible ? inBeam : 0;
		out.waveOff = this.waveOff;
		return out;
	}

	/** World point on the approach: metres before the lens, degrees off the glideslope, metres right of the centreline. */
	approachPoint(shipObj3d, distance, error = 0, lineup = 0, out = new Vector3()) {
		this.landingDirection(shipObj3d, ahead);
		lensWorld.copy(this.lens).applyQuaternion(shipObj3d.quaternion).add(shipObj3d.position);
		lensWorld.y -= this.drop();
		start.copy(this.lineStart).applyQuaternion(shipObj3d.quaternion).add(shipObj3d.position);
		const along = (lensWorld.x - start.x) * ahead.x + (lensWorld.z - start.z) * ahead.z - distance;
		out.copy(start).addScaledVector(ahead, along);
		out.x -= ahead.z * lineup;
		out.z += ahead.x * lineup;
		out.y = lensWorld.y + Math.tan((this.config.glideslope + error) / DEG) * distance;
		return out;
	}

	/**
	 * Brightness of a cell: the ball moves smoothly, shared by the two cells it stands between. The light a lamp gives
	 * grows with the square of its level, so the shares are roots and the ball is equally bright everywhere.
	 */
	cellLevel(i, state) {
		return Math.sqrt(Math.max(0, 1 - Math.abs(i - (this.centre - state.ball)))) * state.brightness;
	}

	/** Sets the lamps as seen from the eye: multiplies the levels the ball's cells have from their group. */
	updateLamps(shipObj3d, eye, levels) {
		const state = this.solve(shipObj3d, eye, this.state);
		this.cells.forEach((cell, i) => levels.set(cell.id, (levels.get(cell.id) || 0) * this.cellLevel(i, state)));
	}
}

export { LandingAid };
