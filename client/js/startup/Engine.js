// Starts the engine of a page: the game (skrot/html/app.html) and every tool that draws with the game's own code.
// The page loads libs/ammo/ammo.wasm.js first, which makes the global Ammo.

import {ENUMS} from "../application/ENUMS.js";
import {evt} from "../application/event/evt.js";
import {initPipelineAPI, loadEditIndex} from "../application/utils/DataUtils.js";
import {setPhysicalWorld} from "../application/utils/PhysicsUtils.js";
import {AmmoAPI} from "../application/physics/AmmoAPI.js";
import {GameScreen} from "../application/ui/GameScreen.js";
import {setRefDiv} from "../application/ui/dom/DomUtils.js";
import {showLoadProgress} from "../application/ui/dom/DomLoadProgress.js";
import {ThreeAPI} from "../3d/three/ThreeAPI.js";
import {initPools} from "./GamePools.js";

const INDEX_URL = 'data/json/index.json';

/** The parts without loading: events, pools, the screen and the renderer's API (no scene yet: initThreeScene). */
function createEngine({renderer = true} = {}) {
    evt.setEventKeys(ENUMS.Event);
    initPools();
    window.GameScreen = new GameScreen();
    window.GameScreen.registerAppContainer(document.body);
    if (renderer) window.ThreeAPI = new ThreeAPI();
    setRefDiv(document.body);
}

/** onReady(world, lib) when the physics world exists; lib: the Ammo library. */
function startPhysics(onReady) {
    window.AMMO = new Ammo();
    window.AmmoAPI = new AmmoAPI(() => {
        const world = window.AmmoAPI.initPhysics();
        setPhysicalWorld(world);
        if (onReady) onReady(world, window.AmmoAPI.getAmmo());
    });
}

/** onReady() when the data pipeline can load its index; from here on a page shows what it is loading. */
function startPipeline(onReady) {
    showLoadProgress();
    initPipelineAPI(onReady);
}

/** onReady() when the content index has loaded: documents and assets can be asked for from then on. */
function loadContentIndex(onReady) {
    startPipeline(() => loadEditIndex(INDEX_URL, onReady));
}

/**
 * All of it, for a tool: the physics, then the content index, then onReady().
 * setState(text) tells the user what is loading; onPhysics(world, lib) runs before anything loads.
 */
function startEngine({setState, onPhysics, onReady}) {
    createEngine();
    startPhysics((world, lib) => {
        if (onPhysics) onPhysics(world, lib);
        setState('Loading content index…');
        loadContentIndex(onReady);
    });
}

export {createEngine, startPhysics, startPipeline, loadContentIndex, startEngine, INDEX_URL}
