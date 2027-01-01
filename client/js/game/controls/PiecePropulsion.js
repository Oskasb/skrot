import { engineState } from "../../application/utils/EngineEnvelope.js";
import { DynamicEffect } from "../../3d/three/assets/DynamicEffect.js";

// An engine of a piece. Without an envelope its thrust is throttle * force. With one (Propulsion "envelope") the
// throttle maps to dry power and afterburner stages (EngineEnvelope), and the engine runs its exhaust as two effects
// on its point (envelope "exhaust"):
//   - dry: the regular power exhaust, while the engine runs; it follows the dry feedback from idle to military and
//     holds the military feedback in afterburner. Its gain is the throttle as a share of military power, so above 1 in
//     afterburner: a spawner's gain_response (ParticleNodes) can follow a nozzle that opens on through the stages
//   - afterburner: the flame, only in the afterburner stages, with each stage's feedback
// Feedback brightness / length / rate scale the effect's particles (NodeParticleSpawner modulation, weighted per
// spawner by pEmitterResponse).
class PiecePropulsion {
    constructor(pointName, json) {
        this.id = pointName;
        this.json = json;
        this.force = json.force;
        this.envelope = json.envelope || null;
        this.state = { throttle: 0, stage: 0, dry: 0, thrust: 0, label: '0%', light: 0, brightness: 1, length: 1, rate: 1 };
        this.effects = null;
        this.dryModulation = { brightness: 1, length: 1, rate: 1 };
        this.flameModulation = { brightness: 1, length: 1, rate: 1 };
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

    /** The exhaust effects for the current state (envelopes with an "exhaust" only). */
    updateExhaust(piece) {
        const exhaust = this.envelope && this.envelope.exhaust;
        const instance = piece.assetInstance;
        if (!exhaust || !instance) return;
        if (!this.effects) {
            this.effects = {
                dry: exhaust.dry ? new DynamicEffect(instance, this.id, [exhaust.dry]) : null,
                flame: exhaust.afterburner ? new DynamicEffect(instance, this.id, [exhaust.afterburner]) : null,
            };
            instance.closeCallbacks.push(() => this.closeExhaust());
        }
        const st = this.state;
        const running = st.throttle > 0.001;
        const afterburner = st.stage > 0;
        if (this.effects.dry) {
            const fb = afterburner ? this.envelope.dry : st;
            this.dryModulation.brightness = fb.brightness;
            this.dryModulation.length = fb.length;
            this.dryModulation.rate = fb.rate;
            this.effects.dry.call.setModulation(this.dryModulation);
            this.effects.dry.call.applyStateValue(running ? Math.max(0.05, st.throttle / this.envelope.military) : 0);
        }
        if (this.effects.flame) {
            if (afterburner) {
                this.flameModulation.brightness = st.brightness;
                this.flameModulation.length = st.length;
                this.flameModulation.rate = st.rate;
                this.effects.flame.call.setModulation(this.flameModulation);
            }
            this.effects.flame.call.applyStateValue(afterburner ? 1 : 0);
        }
    }

    closeExhaust() {
        if (!this.effects) return;
        if (this.effects.dry) this.effects.dry.call.close();
        if (this.effects.flame) this.effects.flame.call.close();
        this.effects = null;
    }
}

export { PiecePropulsion };
