import {min, uniform, texture, vec2, vec4, hash, uint, float, mix, cos, sin, fract} from "three/tsl";
import {Vector3} from "../../../../../libs/three/math/Vector3.js";
import {
    floor,
    Fn,
    instancedArray,
    instanceIndex,
    max,
    positionLocal,
    vec3,
    varyingProperty, Loop, int
} from "../../../../../libs/three/Three.TSL.js";
import {StorageInstancedBufferAttribute, Vector2, Vector4} from "three/webgpu";
import {getFrame} from "../../../application/utils/DataUtils.js";
import {customSpriteUv8x8} from "./SpriteTileUv.js";
import {ENUMS} from "../../../application/ENUMS.js";
import {MATH} from "../../../application/MATH.js";
import {AttributeType} from "../../../../../libs/three/renderers/common/Constants.js";
import {BufferCapacity} from "../BufferCapacity.js";
import {MAX_PER_UPDATE, ParticlePool, particlesPerSecond} from "./ParticlePool.js";
import {getEnvironment, getRenderer, getSetup} from "../ThreeContext.js";
import {registerPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";

// Velocity of the frame particles are drawn in, shared by every pool. The game draws in the world frame (0). A tool
// that holds a vehicle still while giving its body a velocity (the windtunnel's mount) draws in the vehicle's frame:
// it sets minus the body's velocity, so a particle is drawn where it would be relative to the moving vehicle
// (world position minus vehicle velocity times the particle's age) and exhaust trails behind as in flight.
const frameVelocity = uniform(new Vector3());

function setParticleFrameVelocity(x, y, z) {
    frameVelocity.value.set(x, y, z);
}

// Light on particles, shared by every pool: the environment's sun plus ambient colour, the values the ocean and the
// clouds use. Without an environment (the windtunnel, the effects tool) there is no light to follow: particles are
// drawn as authored.
const environmentLight = uniform(new Vector3(1, 1, 1));
const environmentLit = uniform(0);

function updateEnvironmentLight() {
    const environment = getEnvironment();
    const colors = environment && environment.enabled ? environment.world.uniforms : null;
    if (colors) environmentLight.value.copy(colors.sun).add(colors.ambient);
    environmentLit.value = colors && environmentLight.value.lengthSq() > 0 ? 1 : 0;
}

// The particles' clock, shared by every pool: the time that has passed for what is drawn. The game moves its vehicles in
// whole physics steps, a frame after they are taken and only so many per frame, so the time between two frames is not
// the time a vehicle has moved on for. Aged by the frame time, an exhaust slid along its aircraft whenever the frame rate
// changed or was low. The game gives the physics time of the poses it draws (frame.drawnTime, Client); a tool without it
// gets the frame time.
const particleTime = uniform(0);
const clock = { frame: -1, drawnTime: null, delta: 0 };

/** Moves the clock on, once per frame, and returns the time since the last frame. */
function updateParticleClock(frame) {
    if (clock.frame !== frame.frame) {
        const drawnTime = frame.drawnTime ?? null;
        clock.delta = drawnTime === null || clock.drawnTime === null ? frame.tpf : Math.max(0, drawnTime - clock.drawnTime);
        clock.drawnTime = drawnTime;
        clock.frame = frame.frame;
        particleTime.value += clock.delta;
    }
    return clock.delta;
}

// The newest particle starts this far back (seconds of its own travel along the emit direction), inside the nozzle. The
// effects are authored with one frame at 60 fps; the real frame time would move them with the frame rate.
const EMIT_LEAD = 1 / 60;

let tempVec = new Vector3();
const DEG = Math.PI / 180;

// An emitter as the compute pass reads it from the emitter buffer: vec4s in this order.
const EMITTER = {
    POSITION: 0,    // xyz
    PREVIOUS: 1,    // position at the last frame: xyz
    DIRECTION: 2,   // emit direction times emit force: xyz
    VELOCITY: 3,    // of its particles: xyz
    EMIT: 4,        // first particle (after the pool's cursor), number of particles, brightness, length
    GAIN_A: 5,      // gain factors on start size, end size, size growth, intensity
    GAIN_B: 6       // gain factors on brightness, lifetime, position spread, velocity spread
};
const EMITTER_VEC4S = Object.keys(EMITTER).length;
const EMITTER_FLOATS = EMITTER_VEC4S * 4;
const MIN_EMITTERS = 8;

// GPU particles for one pool (a geometry + material pair, see NodeParticleGeometry). Particles live in storage
// buffers; a compute pass writes the new ones each frame and the vertex / fragment nodes animate them from their
// spawn data, so a particle costs nothing on the CPU after it is emitted.
//
// The pool is as large as its live particles need (ParticlePool). To change its size the storage buffers are replaced and
// the live particles copied over on the GPU; the shaders take buffers of any length, so nothing is compiled again.
//
// Emission. Every emitter (an Object3D fed through setParticleEmitterGain) emits `count` particles in a frame,
// spread over the frame: particle i of n starts where the emitter was at sub-frame time (i+1)/n (interpolated
// between its previous and current position) and is backdated by the rest of the frame, so it has already
// travelled as far as it would have. Fast emitters and fast particles (jet flames) therefore form a continuous
// stream instead of one clump per frame. The count comes from the spawner params:
//   pEmitRate  [particles per second, max per frame]
//   pSpacing   [max gap along the emitter's path (m), max gap along the particles' travel (m)]; 0 = off
//              The max per frame and the gaps are meant for 60 fps; other frame rates get the same particles per second
//   pBurst     [min, max] particles for one-shot emitters (activateWorldEffects)
// With none of them set an emitter emits one particle per frame, as before these existed.
//
// A frame's emitters are written to a storage buffer that is as large as they need (BufferCapacity), and the compute pass
// runs once for each: a pool takes any number of them.
//
// Per particle (random between the param's min and max): lifetime, size growth (pSizeMod), start rotation
// (pRotation, degrees) and spin (pSpin, degrees per second), brightness (pBrightness) and an atlas tile offset
// (pSpriteVar: tiles to pick from, right and down of pSprite). pGravity[0] is an acceleration (m/s², negative pulls
// down), on top of the pool's shared constant gravity drift.
//
// Light. pLight [share, gain]: how much the particles are lit by the environment (0 = they glow by themselves, as
// flames do; 1 = fully lit, as water) and the factor on its sun plus ambient colour.
//
// Per emitter. The params are shared by every emitter of the pool; an emitter can scale its own particles through
// its Object3D's userData: emitBrightness (brightness), emitLength (lifetime and size growth: a longer plume) and
// emitRate (emit rate), all 1 when unset. An engine sets them from its state (PiecePropulsion: dry power,
// afterburner stages). pEmitterResponse [brightness weight, length weight] sets how much a spawner follows them
// (smoke less than flame).
//
// Gain response. A spawner's gain_response makes its params follow the gain of the effect: { param: [factor at gain 0,
// factor at gain 1] } multiplies the param (both components), in a straight line that carries on above gain 1 (an
// engine's dry exhaust in afterburner, PiecePropulsion). GAIN_PARAMS lists the params. A particle keeps the values it was
// emitted with.

// The params that can follow the gain (gain_response), in the order of the emitter's two gain factor vectors. pEmitRate
// is applied on the CPU.
const GAIN_PARAMS = ['pSizeFrom', 'pSizeTo', 'pSizeMod', 'pIntensity', 'pBrightness', 'pLifeTime', 'pPosSpread', 'pVelSpread', 'pEmitRate'];

/** Factor on a param at a gain (1 without a response). */
function gainFactor(config, key, gain) {
    const range = config && config.gain_response && config.gain_response[key];
    if (!Array.isArray(range) || range.length < 2) return 1;
    return Math.max(0, range[0] + (range[1] - range[0]) * gain);
}

class ParticleNodes {
    constructor(material, ceiling, mesh, sharedUniforms) {

        const pool = new ParticlePool(ceiling);
        const capacity = uniform( pool.capacity, 'uint' );

        const gravity = uniform( sharedUniforms['gravity'] || 0, 'float')

        const emitterObjects = new Set();

        const pIndex = uniform( 0, 'uint');
        const frameSeed = uniform( 0, 'uint');

        const tpf = uniform(0)

        const emitterSize = new BufferCapacity(MIN_EMITTERS);
        const emitterBuffer = instancedArray( emitterSize.capacity * EMITTER_VEC4S, 'vec4' ).toReadOnly();

        const positionBuffer = instancedArray( pool.capacity, 'vec4' );     // position, end size (pSizeTo)
        const velocityBuffer = instancedArray( pool.capacity, 'vec4' );     // velocity, colour intensity (pIntensity)
        const customTimeBuffer = instancedArray( pool.capacity, 'vec4' );   // spawn time, lifetime, size growth, start size (pSizeFrom)
        const customParamBuffer = instancedArray( pool.capacity, 'vec4' );  // rotation, spin, brightness, seed
        const buffers = [positionBuffer, velocityBuffer, customTimeBuffer, customParamBuffer];
        mesh.count = pool.capacity;

        const ONE = uniform( 1);
        const ZERO = uniform( 0);

        const DATA_ROWNS = 128;
        const DATA_PX_OFFSET = 0.5 / DATA_ROWNS;
        const ROW_SELECT_FACTOR = DATA_PX_OFFSET * 2;

        const dataTx = texture(material.dataTexture);
        const colorTx = texture(material.map);
        const pCurves = uniform(new Vector4());
        const pDimensions = uniform(new Vector4());

        const pPosSpread = uniform(new Vector2()) // : [0, 0.4],
        const pVelSpread = uniform(new Vector2())// : [1, 0.1],
        const pVelInherit = uniform(new Vector2())// : [1, 0.1],
        const pVelVariance = uniform(new Vector2())// : [1.0, 0.3],
        const pLifeTime = uniform(new Vector2())// : [2.2, 0.22],
        const pSizeFrom = uniform(new Vector2())// : [0.1, 0.8],
        const pSizeTo = uniform(new Vector2()) //:   [10.2, 0.9],
        const pSizeMod = uniform(new Vector2()) //:  [18.3, 4.3],
        const pIntensity = uniform(new Vector2()) //: [0.3, 1]
        const pScaleExp = uniform(new Vector2()) //: [0.3, 1]
        const pRotation = uniform(new Vector2()) // radians (data: degrees)
        const pSpin = uniform(new Vector2()) // radians per second (data: degrees per second)
        const pBrightness = uniform(new Vector2(1, 1))
        const pSpriteVar = uniform(new Vector2(1, 1))
        const pGravity = uniform(new Vector2())
        const pEmitterResponse = uniform(new Vector2(1, 1))
        const pLight = uniform(new Vector2(0, 0.5))
        const pSpriteX = uniform(0, 'uint')
        const pSpriteY = uniform(0, 'uint')

        // CPU side of the emission settings (pEmitRate, pSpacing, pBurst).
        const emission = { rate: 0, maxPerFrame: 32, spacingPath: 0, spacingTravel: 0, burstMin: 1, burstMax: 1 };
        // Per emitter, per pool: the spawners of one effect share an emitter object, so its emission state
        // (previous position, rate accumulator) must not live on the object itself.
        const emitterState = new WeakMap();
        function stateOf(obj) {
            let st = emitterState.get(obj);
            if (!st) {
                st = { prevPos: new Vector3(), prevFrame: -10, accumulator: 0 };
                emitterState.set(obj, st);
            }
            return st;
        }

        const particleAge = Fn( () => {
            const timeValues = customTimeBuffer.element(instanceIndex)
            return max(0, min(particleTime.sub(timeValues.x), timeValues.y));
        } );

        const computeScale = Fn( () => {

            const timeValues = customTimeBuffer.element(instanceIndex)
            const lifeTimeTotal = timeValues.y;
            const age = particleAge();
            const lifeTimeFraction = min(age.div(lifeTimeTotal), 1);
            const forceFade = max(0, ONE.sub(lifeTimeFraction.pow(4.5)));
            const sizeFrom     = timeValues.w;
            const sizeTo       = positionBuffer.element(instanceIndex).w;
            const sizeModulate  = timeValues.z;
            const scaleExp = pScaleExp.x;
            const sizeMod = sizeModulate.mul(lifeTimeFraction.pow(scaleExp));
            const lifecycleSize = sizeFrom.add(sizeMod).mul(ONE.sub(lifeTimeFraction).add(sizeTo.mul(lifeTimeFraction)))
            const fadedScale = forceFade.mul(lifecycleSize)
            return fadedScale

        } );

        const particleRotation = Fn( () => {
            const p = customParamBuffer.element(instanceIndex);
            return p.x.add(p.y.mul(particleAge()));
        } );

        material.scaleNode = Fn( () => {
            return computeScale()
        } )();

        material.colorNode = Fn( () => {

            const timeValues = customTimeBuffer.element(instanceIndex)
            const lifeTimeTotal = timeValues.y;
            const age = particleAge();
            const lifeTimeFraction = min(age.div(lifeTimeTotal), 1);
            const forceFade = max(0, ONE.sub(lifeTimeFraction.pow(3)))
            const brightness = customParamBuffer.element(instanceIndex).z;

            const colorIntensity = velocityBuffer.element(instanceIndex).w;
            const colorCurve    = pCurves.x
            const alphaCurve    = pCurves.y

            const colorUvRow = colorCurve.mul(ROW_SELECT_FACTOR).sub(DATA_PX_OFFSET)
            const colorStrengthCurveRow = alphaCurve.mul(ROW_SELECT_FACTOR).sub(DATA_PX_OFFSET)
            const ltCoordX = lifeTimeFraction.sub(ROW_SELECT_FACTOR).add(DATA_PX_OFFSET);

            const curveColor = dataTx.sample(vec2(ltCoordX, ONE.sub(colorUvRow)));
            const strengthColor = dataTx.sample(vec2(ltCoordX, ONE.sub(colorStrengthCurveRow))) ;
            const strengthMod = strengthColor.r.mul(forceFade);

            const colorBoost = ONE.add(max(0, colorIntensity.sub(1))).mul(brightness);

            const intensityColor = vec4(curveColor.r.mul(colorBoost).add(ONE.sub(forceFade)), curveColor.g.mul(colorBoost), curveColor.b.mul(colorBoost), strengthMod.mul(colorIntensity).mul(forceFade))

            const txColor = colorTx.sample(customSpriteUv8x8());
            const finalColor = txColor.mul(intensityColor);
            const light = mix(vec3(1, 1, 1), environmentLight.mul(pLight.y), pLight.x.mul(environmentLit));
            return vec4(finalColor.rgb.mul(light), finalColor.a);
        } )();

        const computePosition = Fn( () => {
            // Atlas tile: pSprite plus a per-particle offset within pSpriteVar tiles.
            const seed = customParamBuffer.element(instanceIndex).w;
            const x = float(pSpriteX).add(floor(seed.mul(pSpriteVar.x)));
            const y = float(pSpriteY).add(floor(fract(seed.mul(13.37)).mul(pSpriteVar.y)));
            varyingProperty('vec2', 'pSpriteXY').assign( vec2(x, y) );

            const particlePosition = positionBuffer.element(instanceIndex)
            const particlevelocity = velocityBuffer.element(instanceIndex)
            const timeValues = customTimeBuffer.element(instanceIndex)

            const pVelocityX    = particlevelocity.x;
            const pVelocityY    = gravity.add(particlevelocity.y);
            const pVelocityZ    = particlevelocity.z;
            const spawnTime     = timeValues.x;
            const lifeTimeTotal = timeValues.y.add(EMIT_LEAD);
            const age = max(0, min(particleTime.sub(spawnTime), lifeTimeTotal));
            const lifeTimeFraction = min(age.div(lifeTimeTotal), 1);
            const velocityOffset = vec3(pVelocityX, pVelocityY, pVelocityZ).mul(age)
            const frictionDrag = max(0, ONE.sub(lifeTimeFraction.mul(pVelInherit.y)))
            const fall = vec3(0, pGravity.x.mul(age).mul(age).mul(0.5), 0);

            return particlePosition.xyz.add(velocityOffset.mul(frictionDrag)).add(fall).add(frameVelocity.mul(age))

        } );

        if (material.isSpriteNodeMaterial) {
            material.positionNode = Fn( () => {
                return computePosition()
            } )();
            material.rotationNode = Fn( () => {
                return particleRotation()
            } )();
        } else {
            // Quads lie in the XZ plane; rotate them about Y.
            material.positionNode = Fn( () => {
                const angle = particleRotation();
                const c = cos(angle);
                const s = sin(angle);
                const lx = positionLocal.x;
                const lz = positionLocal.y;
                const posLoc = vec3(lx.mul(c).sub(lz.mul(s)), positionLocal.z, lx.mul(s).add(lz.mul(c)));
                return posLoc.mul(computeScale()).add(computePosition())
            } )();
        }

        // A random number in [0, 1) per particle slot, frame and channel.
        const rand = (index, channel) => hash(index.add(frameSeed.mul(uint(7919))).add(uint(channel * 104729)));

        const computeUpdate = Fn( () => {

                const emitterData = (row) => emitterBuffer.element( instanceIndex.mul(uint(EMITTER_VEC4S)).add(uint(row)) ).toVar();
                const emitterPos = emitterData(EMITTER.POSITION).xyz;
                const emitterPrev = emitterData(EMITTER.PREVIOUS).xyz;
                const emitterDirectionV3 = emitterData(EMITTER.DIRECTION).xyz;
                const emitterVelV3 = emitterData(EMITTER.VELOCITY).xyz;
                const emittParamsV4 = emitterData(EMITTER.EMIT);
                const gainA = emitterData(EMITTER.GAIN_A);
                const gainB = emitterData(EMITTER.GAIN_B);

                const inheritVelocity = pVelInherit.x;

                const emitCountOffset = uint(emittParamsV4.x);
                const emitCount = int(emittParamsV4.y)
                // This emitter's own brightness and length, weighted by the spawner's response.
                const emitBrightness = mix(ONE, emittParamsV4.z, pEmitterResponse.x);
                const emitLength = mix(ONE, emittParamsV4.w, pEmitterResponse.y);

                Loop ( emitCount, ( { i } ) => {
                    const particleIndex = pIndex.add(emitCountOffset).add(uint(i)).mod(capacity);

                    // Sub-frame placement: where the emitter was at this particle's share of the frame, and how
                    // long ago that was.
                    const emitFraction = float(i).add(1).div(float(emitCount));
                    const subFrameAge = ONE.sub(emitFraction).mul(tpf);

                    const spread = mix(pPosSpread.x, pPosSpread.y, rand(particleIndex, 1)).mul(gainB.z);
                    const posRandom = vec3(rand(particleIndex, 2), rand(particleIndex, 3), rand(particleIndex, 4)).sub( 0.5 ).mul( spread);

                    const spreadVelocity = mix(pVelSpread.x, pVelSpread.y, rand(particleIndex, 5)).mul(gainB.w);
                    const velRandom = vec3(rand(particleIndex, 6), rand(particleIndex, 7), rand(particleIndex, 8)).sub( 0.5 ).mul( spreadVelocity);

                    const varyVelocity = mix(pVelVariance.x, pVelVariance.y, rand(particleIndex, 9));
                    const emitterVel = emitterVelV3.mul(ONE.add(varyVelocity))

                    const offsetPos = emitterDirectionV3.mul(EMIT_LEAD).negate();
                    const startPos = mix(emitterPrev, emitterPos, emitFraction);

                    positionBuffer.element(particleIndex).assign(vec4(startPos.add(offsetPos).add(posRandom), pSizeTo.x.mul(gainA.y)))
                    velocityBuffer.element(particleIndex).assign(vec4(emitterVel.mul(inheritVelocity).add(emitterVel.mul(velRandom)), pIntensity.x.mul(gainA.w)))
                    customTimeBuffer.element(particleIndex).assign(vec4(
                        particleTime.sub(subFrameAge),
                        mix(pLifeTime.x, pLifeTime.y, rand(particleIndex, 10)).mul(emitLength).mul(gainB.y),
                        mix(pSizeMod.x, pSizeMod.y, rand(particleIndex, 11)).mul(emitLength).mul(gainA.z),
                        pSizeFrom.x.mul(gainA.x)
                    ))
                    customParamBuffer.element(particleIndex).assign(vec4(
                        mix(pRotation.x, pRotation.y, rand(particleIndex, 12)),
                        mix(pSpin.x, pSpin.y, rand(particleIndex, 13)),
                        mix(pBrightness.x, pBrightness.y, rand(particleIndex, 14)).mul(emitBrightness).mul(gainB.x),
                        rand(particleIndex, 15)
                    ))

                } );

        } );

        let activeParticles = 0;
        let isActive = false;

        const updateEmitters = computeUpdate().compute( 1 ) // count: the emitters that emit this frame

        /** Gives the pool another capacity: new buffers with the live particles of the old ones. */
        function resizePool(size) {
            const ranges = pool.resize(size);
            const renderer = getRenderer();
            const { backend, _attributes: attributes } = renderer;
            const encoder = backend.device.createCommandEncoder({ label: 'particle pool' });
            const replaced = [];
            for (const buffer of buffers) {
                const old = buffer.value;
                const oldGpu = backend.get(old).buffer; // not there before the first use
                const next = new StorageInstancedBufferAttribute(size, 4);
                if (oldGpu) {
                    attributes.update(next, AttributeType.STORAGE);
                    const bytes = 4 * Float32Array.BYTES_PER_ELEMENT;
                    for (const { from, to, count } of ranges) {
                        encoder.copyBufferToBuffer(oldGpu, from * bytes, backend.get(next).buffer, to * bytes, count * bytes);
                    }
                    replaced.push(old);
                }
                buffer.value = next;
            }
            backend.device.queue.submit([encoder.finish()]);
            for (const old of replaced) old.dispose();
            capacity.value = size;
            mesh.count = size;
        }

        /** Particles per second a running emitter adds, 0 for one that adds one per frame or a burst. */
        function emissionOf(obj, st, dt) {
            if (obj.userData.oneShot === true || dt <= 0) return 0;
            if (emission.rate <= 0 && emission.spacingPath <= 0 && emission.spacingTravel <= 0) return 0;
            const rateFactor = (obj.userData.emitRate ?? 1) * gainFactor(applyCfg, 'pEmitRate', obj.userData.gain);
            return particlesPerSecond(emission, rateFactor, obj.position.distanceTo(st.prevPos) / dt, obj.up.length());
        }

        /** Particles an emitter adds this frame (see the emission notes at the top). */
        function emitCountFor(obj, st, dt, perSecond) {
            if (obj.userData.oneShot === true) {
                return MATH.clamp(Math.round(MATH.randomBetween(emission.burstMin, emission.burstMax)), 1, emission.maxPerFrame);
            }
            if (emission.rate <= 0 && emission.spacingPath <= 0 && emission.spacingTravel <= 0) {
                return 1;
            }
            const due = st.accumulator + perSecond * dt;
            const count = Math.floor(due);
            st.accumulator = due - count;
            return Math.min(count, MAX_PER_UPDATE);
        }

        /** The longest an emitter's particles can live (s). */
        function lifetimeOf(obj) {
            const length = 1 + ((obj.userData.emitLength ?? 1) - 1) * pEmitterResponse.value.y;
            return Math.max(pLifeTime.value.x, pLifeTime.value.y) * length * gainFactor(applyCfg, 'pLifeTime', obj.userData.gain) + EMIT_LEAD;
        }

        /** Makes room in the emitter buffer; its content is written anew every frame. */
        function fitEmitters(now) {
            const size = emitterSize.fit(emitterObjects.size, now);
            if (size === emitterSize.capacity) return;
            const old = emitterBuffer.value;
            emitterBuffer.value = new StorageInstancedBufferAttribute(size * EMITTER_VEC4S, 4);
            old.dispose();
            emitterSize.set(size);
        }

        function update() {

            let applyCount = 0;
            let emitting = 0; // emitters in the buffer
            let lifetime = 0;
            let steady = 0; // particles the running emitters keep alive

            const frameNow = getFrame().frame;
            const dt = updateParticleClock(getFrame());
            const now = particleTime.value;
            fitEmitters(now);
            const emitterArray = emitterBuffer.value.array;

            for (const obj of emitterObjects) {
                const data = obj.userData;
                const gain = data.gain;

                // An emitter lives while something keeps feeding it (setParticleEmitterGain, every frame for a
                // running spawner, once for a burst). One that has not been fed since the previous frame was left
                // behind by whatever drove it, so it is dropped instead of emitting from where it was left.
                const stale = !(data.emitFrame >= frameNow - 1);
                const invalid = !isFinite(obj.position.x + obj.position.y + obj.position.z);
                if (stale || invalid) {
                    data.gain = 0;
                } else {
                    // The previous position is only meaningful if the emitter emitted last frame too.
                    const st = stateOf(obj);
                    if (st.prevFrame !== frameNow - 1) {
                        st.prevPos.copy(obj.position);
                        st.accumulator = 0;
                    }

                    const perSecond = emissionOf(obj, st, dt);
                    const emitCount = emitCountFor(obj, st, dt, perSecond);
                    const life = lifetimeOf(obj);
                    steady += perSecond * life;
                    lifetime = Math.max(lifetime, life);
                    if (emitCount > 0) {
                        const start = emitting * EMITTER_FLOATS;
                        const write = (row, x, y, z, w) => {
                            const at = start + row * 4;
                            emitterArray[at] = x;
                            emitterArray[at + 1] = y;
                            emitterArray[at + 2] = z;
                            emitterArray[at + 3] = w;
                        };
                        const factor = (k) => gainFactor(applyCfg, GAIN_PARAMS[k], gain);
                        tempVec.set(0, 0, data.emitForce).applyQuaternion(obj.quaternion);
                        write(EMITTER.POSITION, obj.position.x, obj.position.y, obj.position.z, 0);
                        write(EMITTER.PREVIOUS, st.prevPos.x, st.prevPos.y, st.prevPos.z, 0);
                        write(EMITTER.DIRECTION, tempVec.x, tempVec.y, tempVec.z, 0);
                        write(EMITTER.VELOCITY, obj.up.x, obj.up.y, obj.up.z, 0);
                        write(EMITTER.EMIT, applyCount, emitCount, data.emitBrightness ?? 1, data.emitLength ?? 1);
                        write(EMITTER.GAIN_A, factor(0), factor(1), factor(2), factor(3));
                        write(EMITTER.GAIN_B, factor(4), factor(5), factor(6), factor(7));
                        applyCount += emitCount;
                        emitting++;
                    }

                    st.prevPos.copy(obj.position);
                    st.prevFrame = frameNow;
                }

                if (data.gain === 0 || data.oneShot === true) emitterObjects.delete(obj); // a burst emits once
            }

            pool.expire(now);
            const size = pool.capacityFor(now, applyCount, steady);
            const rendererReady = getSetup().rendererReady;
            if (size !== pool.capacity && rendererReady) resizePool(size);
            pIndex.value = pool.add(now, applyCount, now + lifetime);
            frameSeed.value = (frameSeed.value + 1) % 1000003;

            isActive = true;
            updateEnvironmentLight();
            tpf.value = dt;
            if (emitting !== 0 && rendererReady) {
                const attribute = emitterBuffer.value;
                attribute.clearUpdateRanges();
                attribute.addUpdateRange(0, emitting * EMITTER_FLOATS);
                attribute.needsUpdate = true;
                updateEmitters.count = emitting;
                getRenderer().compute( updateEmitters );
            }
        }

        function updateParticles() {
            update();
        }

        let applyCfg = null;

        // Spawner config -> uniforms. Applied with the first emitter, and again when a tool edits the
        // config (tools/effects). Params added after the original eleven are optional; their defaults keep the
        // original behaviour.
        function applyParticleConfig(config) {
            applyCfg = config;
            let curves = config.curves;
            let colorCurve = ENUMS.ColorCurve[curves.color || 'brightMix']
            let alphaCurve = ENUMS.ColorCurve[curves.alpha || 'oneToZero']
            let spreadCurve  = ENUMS.ColorCurve[curves.spread  || 'oneToZero']
            let dragrCurve = ENUMS.ColorCurve[curves.drag  || 'zeroToOne']

            pCurves.value.set(
                colorCurve,
                alphaCurve,
                spreadCurve,
                dragrCurve
            ); // color - alpha - size - drag

            let params = config.params;
            const pair = (key, fallback) => (Array.isArray(params[key]) && params[key].length >= 2 ? params[key] : fallback);

            pDimensions.value.set(
                params.pSizeFrom[0],
                params.pSizeTo[0],
                params.pSizeMod[0],
                params.pSizeMod[1]
            );

            pSpriteX.value = params.pSprite[0];
            pSpriteY.value = params.pSprite[1];
            pPosSpread.value.set(params.pPosSpread[0], params.pPosSpread[1])
            pVelSpread.value.set(params.pVelSpread[0], params.pVelSpread[1])
            pVelInherit.value.set(params.pVelInherit[0], params.pVelInherit[1])
            pVelVariance.value.set(params.pVelVariance[0], params.pVelVariance[1])
            pLifeTime.value.set(params.pLifeTime[0], params.pLifeTime[1])
            pSizeFrom.value.set(params.pSizeFrom[0], params.pSizeFrom[1])
            pSizeTo.value.set(params.pSizeTo[0], params.pSizeTo[1])
            pSizeMod.value.set(params.pSizeMod[0], params.pSizeMod[1])
            pIntensity.value.set(params.pIntensity[0], params.pIntensity[1])
            pScaleExp.value.set(params.pScaleExp[0], params.pScaleExp[1])

            const rotation = pair('pRotation', [0, 0]);
            const spin = pair('pSpin', [0, 0]);
            const brightness = pair('pBrightness', [1, 1]);
            const spriteVar = pair('pSpriteVar', [1, 1]);
            const fall = pair('pGravity', [0, 0]);
            const response = pair('pEmitterResponse', [1, 1]);
            pEmitterResponse.value.set(response[0], response[1]);
            const light = pair('pLight', [0, 0.5]);
            pLight.value.set(light[0], light[1]);
            pRotation.value.set(rotation[0] * DEG, rotation[1] * DEG);
            pSpin.value.set(spin[0] * DEG, spin[1] * DEG);
            pBrightness.value.set(brightness[0], brightness[1]);
            pSpriteVar.value.set(Math.max(1, Math.floor(spriteVar[0])), Math.max(1, Math.floor(spriteVar[1])));
            pGravity.value.set(fall[0], fall[1]);

            const rate = pair('pEmitRate', [0, 32]);
            const spacing = pair('pSpacing', [0, 0]);
            const burst = pair('pBurst', [1, 1]);
            emission.rate = Math.max(0, rate[0]);
            emission.maxPerFrame = Math.max(1, Math.floor(rate[1] || 32));
            emission.spacingPath = Math.max(0, spacing[0]);
            emission.spacingTravel = Math.max(0, spacing[1]);
            emission.burstMin = Math.max(1, burst[0]);
            emission.burstMax = Math.max(emission.burstMin, burst[1]);
        }

        function burstOf(obj) {
            return {
                position: obj.position.clone(),
                quaternion: obj.quaternion.clone(),
                up: obj.up.clone(),
                userData: { ...obj.userData }
            };
        }

        function setParticleEmitterGain(obj3d, config) {

                obj3d.userData.emitFrame = getFrame().frame;
                // A burst is emitted from a copy: its object goes back to a pool (WorldEffect) and may be somewhere
                // else, for another effect, before the burst has been emitted.
                emitterObjects.add(obj3d.userData.oneShot === true ? burstOf(obj3d) : obj3d);

                if (applyCfg === null) {
                    applyParticleConfig(config);
                }

            activeParticles++;

            if (isActive === false) {
                registerPrerenderCallback(updateParticles);
            } else {
                if (emitterObjects.size === 0) {
                    isActive = false;
                }
            }

        }

        this.call = {
            setParticleEmitterGain:setParticleEmitterGain,
            applyParticleConfig:applyParticleConfig,
            getPool:() => pool
        }
    }
}

export { GAIN_PARAMS, ParticleNodes, setParticleFrameVelocity }
