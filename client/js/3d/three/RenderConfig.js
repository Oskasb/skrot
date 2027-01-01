import {followDoc} from "../../application/load/ConfigDocs.js";
import {
    ACESFilmicToneMapping, AgXToneMapping, CineonToneMapping, LinearToneMapping, NeutralToneMapping, NoToneMapping, ReinhardToneMapping
} from "../../../../libs/three/constants.js";

// Renderer and camera settings from config docs (config:render:Render, config:render:Camera). The objects below hold
// the fallback values (equal to config_render.json / config_camera.json) until the docs load; the docs are merged in
// place, so modules can keep a reference and read the current values. Hot reloads merge again and call onChange.

const RENDER_DOC = 'config_render';
const CAMERA_DOC = 'config_camera';

const renderConfig = {
    toneMapping: 'ACESFilmic',
    shadows: { enabled: true, mapSize: 1024, cascades: 4, mode: 'practical', maxFar: 2500, near: 1, far: 2400, extent: 1000, bias: -0.0005 },
    bloom: { strength: 0.2, radius: 1, threshold: 0.85 },
    terrainLod: { centerSize: 60, layers: 4, pagePool: 256, streamRadius: 1.5, groundRadius: 2.5, seaDepth: 5, pinnedLevels: 2 },
};

const cameraConfig = {
    lens: { fov: 45, near: 0.25, far: 40000 },
    modes: {
        CAM_ORBIT: { min: 0.5, max: 8000, point: 'CREW_VIEW_PILOT' },
        CAM_FOLLOW: { min: 50, max: 50, point: 'CREW_VIEW_PILOT', lead: 3 },
        CAM_PILOT: { min: 0.35, max: 0.35, point: 'CREW_VIEW_PILOT' },
        CAM_WORLD: { min: 0.5, max: 8000 },
        CAM_POINT: { min: 0.5, max: 8000 },
    },
};

/** Load both docs; onReady(renderConfig, cameraConfig) once both are in, onChange() on each hot reload after. */
function loadRenderConfig(onReady, onChange) {
    let waiting = 2;
    const done = () => { if (--waiting === 0 && onReady) onReady(renderConfig, cameraConfig); };
    followDoc(RENDER_DOC, renderConfig, done, onChange);
    followDoc(CAMERA_DOC, cameraConfig, done, onChange);
}

const TONE_MAPPINGS = {
    None: NoToneMapping, Linear: LinearToneMapping, Reinhard: ReinhardToneMapping, Cineon: CineonToneMapping,
    ACESFilmic: ACESFilmicToneMapping, AgX: AgXToneMapping, Neutral: NeutralToneMapping,
};

function toneMappingFor(name) {
    return TONE_MAPPINGS[name] ?? ACESFilmicToneMapping;
}

/** Set a perspective camera's fov / near / far from cameraConfig.lens. */
function applyCameraLens(camera, lens = cameraConfig.lens) {
    camera.fov = lens.fov;
    camera.near = lens.near;
    camera.far = lens.far;
    camera.updateProjectionMatrix();
}

export { renderConfig, cameraConfig, loadRenderConfig, toneMappingFor, applyCameraLens };
