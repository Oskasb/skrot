import { engineState } from "./EngineEnvelope.js";

// An engine of a piece. Without an envelope its thrust is throttle * force. With one (Propulsion "envelope") the
// throttle maps to dry power and afterburner stages (EngineEnvelope), and the engine's state also drives its exhaust
// particles: brightness, length and rate go on the engine point's Object3D, which the particle emitter reads
// (ParticleNodes, weighted per spawner by pEmitterResponse).
class PiecePropulsion {
    constructor(pointName, json) {
        this.id = pointName;
        this.json = json;
        this.force = json.force;
        this.envelope = json.envelope || null;
        this.state = { throttle: 0, stage: 0, dry: 0, thrust: 0, label: '0%', light: 0, brightness: 1, length: 1, rate: 1 };
    }

    /** Engine state for the spooled throttle (the engine control dynamic's value). */
    updateState(throttle) {
        if (this.envelope) {
            engineState(this.envelope, throttle, this.state);
        } else {
            const t = Math.max(0, throttle || 0);
            Object.assign(this.state, { throttle: t, stage: 0, dry: t, thrust: t * this.force, label: `${Math.round(t * 100)}%`, light: t, brightness: 1, length: 1, rate: 1 });
        }
        return this.state;
    }

    /** Exhaust feedback onto the engine point's emitter. */
    applyExhaust(point) {
        if (!this.envelope || !point) return;
        const data = point.getObj3d().userData;
        data.emitBrightness = this.state.brightness;
        data.emitLength = this.state.length;
        data.emitRate = this.state.rate;
    }
}

export { PiecePropulsion };
