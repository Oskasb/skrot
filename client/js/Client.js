
import {notifyDomResize, removeDivElement, setRefDiv} from "./application/ui/dom/DomUtils.js";
import {evt} from "./application/event/evt.js";
import {
    Timer
} from "../../libs/three/Three.Core.js";
import {getFrame, loadEditIndex} from "./application/utils/DataUtils.js";
import {INDEX_URL} from "./startup/Engine.js";
import {ENUMS} from "./application/ENUMS.js";
import {updateKeyboardFrame} from "./application/ui/input/KeyboardState.js";
import {MATH} from "./application/MATH.js";
import {setupSocket} from "./application/utils/SocketUtils.js";
import {openMainMenu} from "./application/ui/dom/DomMainMenu.js";
import {showAreaNames} from "./application/ui/dom/DomAreaBanner.js";
import {DomWorldHud} from "./application/ui/dom/DomWorldHud.js";
import {ThreeBloom} from "./3d/three/fx/ThreeBloom.js";
import {DebugLines} from "./application/debug/lines/DebugLines.js";
import {GameWorld} from "./game/world/GameWorld.js";
import {GameAudioAdapter} from "./game/audio/GameAudioAdapter.js";
import {getGameWorld, setCameraControls, setGamePlayer, setGameReset, setGameWorld} from "./application/utils/GameUtils.js";
import {GamePlayer} from "./game/player/GamePlayer.js";
import {PlayerCamera} from "./game/player/PlayerCamera.js";
import {ThreeShadows} from "./3d/three/fx/ThreeShadows.js";
import {applyCameraLens, loadRenderConfig, toneMappingFor} from "./3d/three/RenderConfig.js";
import {CarrierControl, getCarrierControl} from "./game/player/CarrierControl.js";
import {EscortControl} from "./game/player/EscortControl.js";
import {TargetSelection} from "./game/player/TargetSelection.js";
import {FlightModes} from "./game/player/FlightModes.js";
import {VehicleBoarding} from "./game/player/VehicleBoarding.js";
import {WeaponSight} from "./game/pieces/weapons/WeaponSight.js";
import {keepPiecesOnGround} from "./game/pieces/PieceGround.js";
import {resetSites} from "./game/world/sites/SiteSystem.js";
import {restoreForest} from "./game/world/woods/ForestPhysics.js";
import {activePieces} from "./game/pieces/ActivePieces.js";
import {loadDoc} from "./application/load/ConfigDocs.js";
import {enterState, loadReport, openScope, setLoadStorage} from "./application/load/LoadTracker.js";
import {initEnvironment, initThreeScene, requestFrameRender} from "./3d/three/ThreeAPI.js";
import {getSetup, updateCamera, updateSceneMatrixWorld} from "./3d/three/ThreeContext.js";

// The host carrier is the first controllable of the start scenario (game:Scenario); without the doc, these values.
// Yaw pi: the carrier faces +Z in its own frame, and sails towards world -Z here as it always has.
const START_SCENARIO = 'scenario_start';
const HOST_DEFAULT = {id: 'controllable_enterprise', pos: [-2800, 0, 18000], rot: [0, Math.PI, 0]};


// The totals of earlier loads, so a progress bar knows its length before the documents naming the files are in.
const LOAD_TOTALS_KEY = 'skrot_load_totals';
const loadTotals = {
    load() {
        try {
            return JSON.parse(localStorage.getItem(LOAD_TOTALS_KEY));
        } catch (e) {
            return null; // storage blocked or unreadable: progress from the files known so far
        }
    },
    save(totals) {
        try {
            localStorage.setItem(LOAD_TOTALS_KEY, JSON.stringify(totals));
        } catch (e) {
            // storage blocked: see load
        }
    }
};
let startScope = null;

// The address may name a story to start with, as the Story tool does: app.html#story=<story:Narrative id>. Once per page.
let linkedStory = new URLSearchParams(window.location.hash.slice(1)).get('story');

function startLinkedStory() {
    if (linkedStory) gameWorld.call.startStory(linkedStory);
    else openMainMenu({onUiSound: () => audioAdapter?.playUi()});
    linkedStory = null;
}

let audioAdapter = null;
let gameWorld = new GameWorld({onScenarioChange: (id) => audioAdapter?.setScenario(id)});
let player = new GamePlayer();
let orbitControls;

setGamePlayer(player);
setGameReset(resetGame);

let time = 0;
function loadTick() {
    time++
    document.getElementById('load_tick').innerHTML = time;
    tickTO = setTimeout(loadTick, 1000);
}

let tickTO;

// The carrier of the start: the main menu is over it.
let startHost = null;
let hostReady = false;

// The ships that sail with the carrier, through every scenario: the start scenario's controllables with an escort station.
let escorts = [];

function spawnEscorts(carrier) {
    for (const escort of escorts) {
        const pos = [carrier.getPos().x + 1000, 0, carrier.getPos().z]; // clear of the carrier until it is put on station
        getGameWorld().call.loadGamePiece(escort.id, function(ship) {
            if (carrier.closed) return ship.closeControllablePiece();
            ship.isEscort = true;
            ship.addToScene();
            new EscortControl(ship, carrier, escort.escort.station);
        }, pos, HOST_DEFAULT.rot);
    }
}

function spawnHost(host) {
    startHost = host;
    enterState('Loading the carrier');
    getGameWorld().call.loadGamePiece(host.id, function(boat) {
        boat.addToScene();
        new CarrierControl(boat).call.playerControl(true);
        hostReady = true;
        enterState('Ready');
        spawnEscorts(boat);
        startLinkedStory();
    }, host.pos, host.rot || HOST_DEFAULT.rot);
}

/**
 * Back to the main menu without loading the page again: every piece, scenario and building state goes, and a
 * new carrier comes as at the start. Settings, loaded files and the terrain stay. False while the carrier still loads.
 */
function resetGame() {
    if (!hostReady) return false;
    hostReady = false;
    enterState('Resetting');
    player.call.releasePlayerActiveControllable();
    gameWorld.call.closeScenario();
    const carrier = getCarrierControl();
    for (const piece of [...activePieces]) {
        if (piece !== carrier.piece) piece.closeControllablePiece();
    }
    carrier.call.close();
    resetSites();
    restoreForest();
    const position = player.getPos().fromArray(startHost.pos);
    player.getQuat().identity();
    orbitControls.resetView(position);
    spawnHost(startHost);
    return true;
}

function startGameWorld() {
    removeDivElement(document.getElementById('load_splash'));
    clearTimeout(tickTO);
    startScope.seal();
    audioAdapter = new GameAudioAdapter();
    new DomWorldHud(audioAdapter.getUiCallbacks());
    showAreaNames();
    setGameWorld(gameWorld);
    gameWorld.initGameWorld();
    new VehicleBoarding(player);
    new WeaponSight(player);
    new TargetSelection(player);
    new FlightModes(player);
    keepPiecesOnGround();

    let spawned = false; // the doc callback runs again on every reload
    loadDoc(START_SCENARIO, function(scenario) {
        if (spawned) return;
        spawned = true;
        const host = scenario && scenario['controllables'] && scenario['controllables'][0];
        if (host && host.id && host.pos) {
            escorts = scenario['controllables'].filter((cfg) => cfg.escort);
            spawnHost(host);
        } else {
            console.warn(START_SCENARIO + ' has no host controllable with a position: using the default');
            spawnHost(HOST_DEFAULT);
        }
    }, function() {
        spawnHost(HOST_DEFAULT);
    });

}

function init3d(onReady) {

    let store = initThreeScene(document.body, 1, false)
    initEnvironment(store, onReady);

    let camera, scene, renderer;
    camera = store.camera;
    scene = store.scene;
    renderer = store.renderer;

    // Post processing, shadows and the camera lens come from config_render / config_camera.
    loadRenderConfig(function(render, cam) {
        applyCameraLens(camera, cam.lens);
        renderer.toneMapping = toneMappingFor(render.toneMapping);
        new ThreeBloom().call.initBloom(scene, camera, renderer, render.bloom)
        new ThreeShadows(store, render.shadows)
    }, function(render, cam) {
        applyCameraLens(camera, cam.lens);
    })
    new DebugLines()

    orbitControls = new PlayerCamera(camera, renderer, player)
    setCameraControls(orbitControls);

    setRefDiv(document.body)

    function onWindowResize() {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize( window.innerWidth, window.innerHeight );
        GameScreen.notifyResize()
        notifyDomResize();
    }
    window.addEventListener( 'resize', onWindowResize );

    const timer = new Timer();
    let frame = getFrame();

    function triggerFrame() {


        frame.frame ++;
        window.AmmoAPI.updatePhysicsSimulation(frame.tpf);

        updateKeyboardFrame(frame.frame);
        timer.update();
        frame.tpf = MATH.clamp(timer.getDelta(), 0, 0.5);
        frame.avgTpf = getSetup().avgTpf;
        frame.elapsedTime = timer.getElapsed();

    //    pingTime+=frame.tpf;

        updateCamera();

        requestFrameRender(frame)

        evt.dispatch(ENUMS.Event.FRAME_READY, frame);
        requestAnimationFrame( triggerFrame );

        frame.gameTime = frame.systemTime;
        frame.systemTime += frame.tpf;


        updateSceneMatrixWorld();
        frame.drawnTime = window.AmmoAPI.getSimulatedTime(); // of the poses set after this render, for the next one

    }

    triggerFrame();


}
let loadDiv;

class Client{
    constructor() {
        loadTick()
        setLoadStorage(loadTotals);
        window.loadReport = loadReport; // console: what loaded when, and what the application waits for
        startScope = openScope('start', 'start', 'Starting');
        enterState('Starting');
    }

    loadDataIndex(loadCB) {
        startScope.run(() => loadEditIndex(INDEX_URL, loadCB))
    }

    initClient() {
        if (window.islocal) {
            setupSocket()
        }

        startScope.run(() => init3d(startGameWorld));
    }

}

export {
    Client
}