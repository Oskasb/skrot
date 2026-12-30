// Engine state envelope (Propulsion "envelope"): dry power from idle to military, then afterburner stages.
//
// The engine's control dynamic (e.g. DYNAMIC_ENGINE_L) carries the spooled throttle position 0..1. Below
// `military` the engine runs dry: thrust and feedback blend from idle to military. The throttle range above military
// is split evenly into the afterburner stages; each stage is a detent with its own thrust and feedback (no blending
// between stages, as zones light one after another).
//
// One state per engine drives everything that shows it: thrust (ControllableForceProcessor), the exhaust particles
// (emitter brightness / length / rate on the engine point, see ParticleNodes) and the engine lamps (LightTexture
// drivers with "engine").

const lerp = (a, b, t) => a + (b - a) * t;

/** Throttle positions where each afterburner stage starts (detents), for UIs. */
function afterburnerDetents(envelope) {
	const n = envelope.afterburner.length;
	const span = 1 - envelope.military;
	return envelope.afterburner.map((_, i) => envelope.military + (span * i) / n + 1e-4);
}

/** Target throttle position for a stage: 0 idle, 'military', or 1..n afterburner (middle of its detent band). */
function throttleForStage(envelope, stage) {
	if (stage === 'military') return envelope.military;
	if (!stage) return 0;
	const n = envelope.afterburner.length;
	const span = 1 - envelope.military;
	return envelope.military + (span * (stage - 0.5)) / n;
}

/**
 * Engine state for a throttle position.
 * @returns {{throttle:number, stage:number, dry:number, thrust:number, label:string,
 *            light:number, brightness:number, length:number, rate:number}}
 *   stage 0 = dry (dry 0..1 idle..military), 1..n = afterburner stage
 */
function engineState(envelope, throttle, out = {}) {
	const t = Math.min(1, Math.max(0, throttle || 0));
	out.throttle = t;
	const mil = envelope.military;
	const stages = envelope.afterburner;
	if (t <= mil) {
		const dry = t / mil;
		const a = envelope.idle, b = envelope.dry;
		out.stage = 0;
		out.dry = dry;
		out.thrust = envelope.militaryThrust * lerp(envelope.idleThrust, 1, dry);
		out.label = dry >= 0.999 ? 'MIL' : `${Math.round(dry * 100)}%`;
		out.light = lerp(a.light, b.light, dry);
		out.brightness = lerp(a.brightness, b.brightness, dry);
		out.length = lerp(a.length, b.length, dry);
		out.rate = lerp(a.rate, b.rate, dry);
		return out;
	}
	const index = Math.min(stages.length - 1, Math.floor(((t - mil) / (1 - mil)) * stages.length));
	const s = stages[index];
	out.stage = index + 1;
	out.dry = 1;
	out.thrust = s.thrust;
	out.label = s.label || `AB ${index + 1}`;
	out.light = s.feedback.light;
	out.brightness = s.feedback.brightness;
	out.length = s.feedback.length;
	out.rate = s.feedback.rate;
	return out;
}

export { engineState, afterburnerDetents, throttleForStage };
