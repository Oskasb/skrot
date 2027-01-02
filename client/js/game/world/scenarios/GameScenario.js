import {Vector3} from "../../../../../libs/three/Three.Core.js";
import {jsonAsset} from "../../../application/utils/AssetUtils.js";
import {MATH} from "../../../application/MATH.js";
import {DomWorldButtonLayer} from "../../../application/ui/dom/DomWorldButtonLayer.js";
import {getCameraControls, getGamePlayer} from "../../../application/utils/GameUtils.js";
import {getGameWorld} from "../../../application/utils/GameUtils.js";
import {DomMinimap} from "../../../application/ui/dom/DomMinimap.js";
import {ENUMS} from "../../../application/ENUMS.js";
import {getCarrierControl} from "../../player/CarrierControl.js";
import {DomThumbstick} from "../../../application/ui/dom/ui/DomThumbstick.js";
import {activateSites, closeSiteButtons, editSites} from "../sites/SiteSystem.js";
import {startOnApproach} from "./ApproachStart.js";
import {carrierTarget, levelTarget, runwayTarget} from "./ApproachTarget.js";
import {approachGround, levelApproach, runwayApproach} from "../../../application/utils/LandingRunway.js";
import {failOnWater} from "./WaterFail.js";
import {AttackMission} from "./AttackMission.js";
import {activePieces} from "../../pieces/ActivePieces.js";
import {WeaponCannon} from "../../pieces/weapons/WeaponCannon.js";
import {DomControlButton} from "../../../application/ui/dom/ui/DomControlButton.js";
import {CameraDynamicPoint} from "../../player/CameraDynamicPoint.js";
import {isPressed} from "../../../application/ui/input/KeyboardState.js";
import {activatePhysicsProbe, debugDrawPhysLodGrid} from "../../../application/physics/PhysicsLodGrid.js";
import {loadWorldTerrain} from "../WorldLoader.js";
import {initWorldTerrain} from "../WorldTerrain.js";
import {FOCUS_RADIUS, setTerrainFocus} from "../../../3d/three/terrain/TerrainLoader.js";
import {whenDetailed} from "../../../3d/three/terrain/TerrainStreaming.js";
import {enterState, openScope} from "../../../application/load/LoadTracker.js";
import {getCamera} from "../../../3d/three/ThreeContext.js";
import {registerPrerenderCallback, unregisterPrerenderCallback} from "../../../application/utils/FrameCallbacks.js";

let minimap = null;
let latestScope = null;

// The edit-mode cannon of a scenario without edit_weapon.
const DEFAULT_EDIT_WEAPON = 'cannon_vulcan';

// The piece the player was still in when its scenario closed: closed when the next one has given the player another.
const leftBehind = [];

function givePlayer(ctrlPiece) {
    getGamePlayer().call.setPlayerActiveControllable(ctrlPiece);
    while (leftBehind.length) {
        leftBehind.pop().closeControllablePiece();
    }
}

// A scenario piece starts parked: brake on, flaps and slats engaged.
function applyParkedStatus(ctrlPiece) {
    const status = ctrlPiece.assetInstance.status;
    status.setStatusKey(ENUMS.InstanceStatus.STATUS_BRAKE, 0.01);
    status.setStatusKey(ENUMS.InstanceStatus.FLAP_ENGAGE, 1.01);
    status.setStatusKey(ENUMS.InstanceStatus.SLAT_ENGAGE, 1.01);
}

// The ground a piece starts from: where it stands, or the place it flies to and the start of that approach.
function groundOf(cfg) {
    if (cfg['pos']) return [{x: cfg['pos'][0], z: cfg['pos'][2]}];
    const {runway, level} = cfg['approach'] || {};
    if (!runway && !level) return [];
    const approach = runway ? runwayApproach(runway, runway.over, runway.touchdown) : levelApproach(level.at, level.bearing);
    return [0, cfg['approach'].distance].map((distance) => approachGround(approach, distance)).map(([x, z]) => ({x, z}));
}

class GameScenario {
    /**
     * @param {string} fileName  a game:Scenario
     * @param {object} [chosen]  what the player has put together (DomSetupForm), instead of the scenario's own: controllables
     *   (each the data of a game:ScenarioControllable; those to destroy with their armour) and attack (AttackMission)
     */
    constructor(fileName, chosen = null) {

        let json = null;
        this.json = json;
        const pieces = [];
        const scenarioUi = {};
        const hostPiece = getCarrierControl().piece;
        const hostControllable = getGamePlayer().call.getPlayerControllable() || hostPiece;
        let stopEditing = null;
        let stopWaterFail = null;
        let mission = null;

        // What the scenario loads: its terrain, then its pieces one after the other. Timers go back into the scope.
        const name = fileName.replace('scenario_', '').replace(/^./, (c) => c.toUpperCase());
        const loadScope = openScope('scenario', fileName, name, null);
        latestScope = loadScope;
        // The scope of the pieces: the scenario's, and one of its own for those that follow once the player has a piece.
        let pieceScope = loadScope;
        let closed = false;
        enterState('Loading ' + name);
        loadScope.onEnd = function() {
            if (latestScope === loadScope) enterState('Playing ' + name);
        };

        function worldElementClick(e) {
            const ctrlPiece = e.target.value
            hostControllable.detachUi();
            console.log("Click Controllable Button", ctrlPiece);
            givePlayer(ctrlPiece);
            buttonLayer.call.close(buttonLayer);

            const ctrl = getCarrierControl();
            setTimeout(function() {
                if (ctrlPiece.closed) return;
                const point = ctrlPiece.assetInstance.call.getObj3d().userData.attachedToPoint;
                ctrl.call.activateCatapultPoint(point, ctrlPiece)
            }, 5000)

        }
        const buttonLayer = new DomWorldButtonLayer();
        buttonLayer.initWorldButtonLayer(pieces, 'PICK', worldElementClick);



        function loadCarrierControllable(cfg) {

            const id = cfg['id'];
            const pointId = cfg['point'];
            const point = hostPiece.getDynamicPoint(pointId);
            const status = cfg['status'];
            const ctrl = getCarrierControl();

            if (status) {
                for (let i = 0; i < status.length; i++) {
                    ctrl.call.setInstanceStatus(status[i].key, status[i].value);
                }
            }

            function scenarioPieceLoaded(ctrlPiece) {
                if (closed) return dropPiece(ctrlPiece);
                ctrlPiece.addToScene();
                ctrlPiece.attachPieceToDynamicPoint(point);

                if (cfg['auto_launch']) {
                    hostControllable.detachUi();
                    givePlayer(ctrlPiece);
                    applyParkedStatus(ctrlPiece);
                    buttonLayer.call.close(buttonLayer);
                    loadScope.seal();

                    setTimeout(function() {
                        if (ctrlPiece.closed) return;
                        ctrl.call.activateCatapultPoint(point, ctrlPiece)
                    }, 8000)

                } else {
                    pieces.push(ctrlPiece);
                    applyParkedStatus(ctrlPiece);
                    loadControlable(json)
                }
            }

            point.updateDynamicPoint(0.05)
            const posArray = [];
            const rotArray = [];
            MATH.vec3ToArray(point.getPos(), posArray);
            MATH.rotObj3dToArray(point.getObj3d(), rotArray);
            getGameWorld().call.loadGamePiece(id, scenarioPieceLoaded, posArray, rotArray, () => loadControlable(json))
        }

        function loadWorldControllable(cfg) {
            const id = cfg['id'];

            // The ground has a body only near what is in the world already: a piece that comes far from all of that would
            // fall through before it gets one.
            function makeGround() {
                activatePhysicsProbe(new Vector3().fromArray(cfg['pos']));
            }

            function scenarioPieceLoaded(ctrlPiece) {
                if (closed) return dropPiece(ctrlPiece);
                makeGround(); // again: an unused one is removed after a while
                ctrlPiece.addToScene();

                if (cfg['auto_launch']) {
                    hostControllable.detachUi();
                    givePlayer(ctrlPiece);
                    applyParkedStatus(ctrlPiece);
                    buttonLayer.call.close(buttonLayer);
                    // The pieces listed after the player's own stand by in the world: they come while the player plays.
                    loadInBackground();
                } else {
                    if (mission && cfg['armour']) mission.addTarget(ctrlPiece, cfg['armour']);
                    else pieces.push(ctrlPiece);
                    applyParkedStatus(ctrlPiece);
                    loadControlable(json)
                }
            }

            function failed() {
                if (mission && cfg['armour']) mission.targetMissing();
                loadControlable(json);
            }

            const posArray = cfg['pos'];
            const rotArray = cfg['rot'];
            makeGround();
            getGameWorld().call.loadGamePiece(id, scenarioPieceLoaded, posArray, rotArray, failed)
        }

        // A character in a room of the carrier. The carrier sails on while it loads: it is put there once it has.
        function loadAboardCharacter(cfg) {
            const point = hostPiece.getDynamicPoint(cfg['aboard']);
            if (!point) {
                console.warn('Scenario ' + fileName + ': the carrier has no point ' + cfg['aboard']);
                loadControlable(json);
                return;
            }

            function scenarioPieceLoaded(ctrlPiece) {
                if (closed) return dropPiece(ctrlPiece);
                ctrlPiece.addToScene();
                point.updateDynamicPoint();
                const facing = new Vector3(0, 0, 1).applyQuaternion(point.getQuat());
                ctrlPiece.assetInstance.placeAt(point.getPos(), Math.atan2(facing.x, facing.z));
                ctrlPiece.assetInstance.body.setVelocity(hostPiece.assetInstance.getAssetBodyVelocity());
                if (cfg['auto_launch']) {
                    hostControllable.detachUi();
                    givePlayer(ctrlPiece);
                    buttonLayer.call.close(buttonLayer);
                    loadInBackground();
                } else {
                    loadControlable(json);
                }
            }

            point.updateDynamicPoint();
            getGameWorld().call.loadGamePiece(cfg['id'], scenarioPieceLoaded, point.getPos().toArray(), [0, 0, 0], () => loadControlable(json));
        }

        // On the landing approach to the carrier or a runway, for the player to fly (ApproachStart).
        function loadApproachControllable(cfg) {
            let target = null;
            function scenarioPieceLoaded(ctrlPiece) {
                if (closed) return dropPiece(ctrlPiece);
                ctrlPiece.addToScene();
                startOnApproach(ctrlPiece, target, cfg['approach'], () => givePlayer(ctrlPiece), function() {
                    if (json['water_fail'] && !closed) {
                        stopWaterFail = failOnWater(ctrlPiece, json['water_fail'], () => getGameWorld().call.loadScenario(fileName, chosen));
                    }
                    if (mission && !closed) mission.begin(ctrlPiece);
                    loadInBackground();
                }, () => loadScope.seal());
            }

            function load() {
                const pos = target.point(cfg['approach'].distance, new Vector3()).toArray();
                getGameWorld().call.loadGamePiece(cfg['id'], scenarioPieceLoaded, pos, [0, 0, 0], () => loadControlable(json));
            }

            if (cfg['approach']['runway']) {
                target = runwayTarget(cfg['approach']['runway']);
                load();
                return;
            }
            if (cfg['approach']['level']) {
                target = levelTarget(cfg['approach']['level']);
                load();
                return;
            }
            // The landing aid gives the place: it comes with the carrier's lights.
            hostPiece.lights.whenReady(() => {
                if (closed) return loadScope.seal();
                target = carrierTarget(hostPiece);
                loadScope.run(load);
            });
        }

        // The scenario was closed while the piece was loading.
        function dropPiece(ctrlPiece) {
            ctrlPiece.closeControllablePiece();
            pieceScope.seal();
        }

        function loadInBackground() {
            if (json['controllables'].length) {
                loadScope.announce([]);
                pieceScope = openScope('standby', fileName, 'Vehicles', null);
            }
            pieceScope.run(() => loadControlable(json));
            loadScope.seal();
        }

        function announcePieces() {
            pieceScope.announce((json['controllables'] || []).map((cfg) => ({kind: 'piece', id: cfg['id']})));
        }

        function loadControlable(json) {
            if (json['controllables'].length && !closed) {
                const cfg = json['controllables'].shift()
                announcePieces();
                if (cfg['point']) {
                    loadCarrierControllable(cfg)
                } else if (cfg['aboard']) {
                    loadAboardCharacter(cfg)
                } else if (cfg['approach']) {
                    loadApproachControllable(cfg)
                } else if (cfg['pos']) {
                    loadWorldControllable(cfg)
                } else {
                    console.warn('Scenario ' + fileName + ': ' + cfg['id'] + ' has no point or position');
                    loadControlable(json)
                }
            } else {
                pieceScope.seal(); // the last piece is asked for
            }
        }

        function worldLoaded() {
            setTimeout(function() {
                loadScope.run(() => loadControlable(json))
            }, 500)
        }

        function onJson(jsn) {
            // The list is used up while loading: the document itself stays whole for the next time.
            json = {...jsn, ...chosen};
            json['controllables'] = [...(json['controllables'] || [])];
            if (closed) {
                loadScope.seal();
                return;
            }
            announcePieces();
            if (json['attack']) mission = new AttackMission(json['attack'], () => getGameWorld().call.loadScenario(fileName, chosen));

            if (json['keep_ui'] !== true) {
                hostControllable.detachUi();
            }

            if (json['edit_mode'] === true) {
                scenarioUi.thumbstick = new DomThumbstick();
                scenarioUi.trigger    = new DomControlButton();

                // The camera's cannon: the WeaponCannon attachment of the scenario's edit_weapon (game:Weapon).
                let editCannon = null;
                const cannonPoint = new CameraDynamicPoint();
                const weaponId = json['edit_weapon'] || DEFAULT_EDIT_WEAPON;
                jsonAsset(weaponId, function(weapon) {
                    const attachments = (weapon && weapon['attachments']) || [];
                    const cannon = attachments.find((a) => a['attach'] === 'WeaponCannon');
                    if (!cannon) {
                        console.warn('Edit weapon ' + weaponId + ' has no WeaponCannon attachment');
                        return;
                    }
                    if (editCannon === null) editCannon = new WeaponCannon();
                    editCannon.call.applyHardpointOptions(cannonPoint, cannon['options']);
                });


                    const csMap = {};

                    let updateTrigger = null;

                    function cannonUiReady() {
                        if (closed) {
                            setTimeout(scenarioUi.trigger.call.closeElement, 0); // handed over just now
                            return;
                        }
                        let keydown = false;
                        function update() {

                            if (isPressed(' ')) {
                                keydown = true;
                                csMap['PRESS'] = 1;
                            } else {
                                if (keydown) {
                                    csMap['PRESS'] = 0;
                                    keydown = false;
                                }
                            }

                            const active = csMap['PRESS'];
                            scenarioUi.trigger.call.update();
                            if (editCannon !== null) editCannon.call.onAttachmentStateChange(active);
                            activatePhysicsProbe(getGamePlayer().getPos())

                        //    debugDrawPhysLodGrid()

                        }
                        updateTrigger = update;
                        registerPrerenderCallback(update);
                    }

                    scenarioUi.trigger.call.initElement(csMap, 'ui/ui_control_cannon', 'ui_cannon', cannonUiReady)



                stopEditing = function() {
                    if (updateTrigger) unregisterPrerenderCallback(updateTrigger);
                    if (editCannon !== null) editCannon.call.onAttachmentStateChange(0);
                    scenarioUi.trigger.call.closeElement();
                    scenarioUi.thumbstick.call.closeElement();
                    closeSiteButtons();
                };

                function stickReady() {
                    if (closed) {
                        setTimeout(scenarioUi.thumbstick.call.closeElement, 0);
                        return;
                    }
                    getGamePlayer().call.releasePlayerActiveControllable();
                    editSites()
                }



                const sMap = {
                    camera:getCamera(),
                    controls:getCameraControls(),
                    player:getGamePlayer()
                };

                scenarioUi.thumbstick.call.initElement(sMap, 'ui/ui_thumb_stick', 'ui_flight_stick', stickReady)
            }

            if (json['terrain']) {

                const terrainScope = openScope('terrain', String(json['terrain']), 'Terrain');

                // The ground the pieces will stand on comes with full detail; the rest follows in the background.
                const focus = (json['controllables'] || []).flatMap(groundOf);
                setTerrainFocus(focus);

                function terrainReady() {
                    terrainScope.run(() => whenDetailed(focus, FOCUS_RADIUS, groundReady));
                }

                function groundReady() {
                    terrainScope.seal();
                    if (closed) {
                        loadScope.seal();
                        return;
                    }
                    if (minimap === null) {
                        setTimeout(function () {
                            if (!closed && minimap === null) minimap = new DomMinimap();
                        }, 2000)
                    }
                    loadScope.run(activateSites)
                    worldLoaded()
                }

                // "terrain": true loads the default world (world_main); a string names the world:World to load.
                terrainScope.run(() => loadWorldTerrain(typeof json['terrain'] === 'string' ? json['terrain'] : null, function() {
                    initWorldTerrain(terrainReady)
                }))
            } else {
                worldLoaded();
            }
        }

        // Everything but the carrier and its escort goes: also what came with the pieces (drivers, missiles in flight). The piece the
        // player is in, and its driver with it, only when the player has another.
        function close() {
            closed = true;
            if (latestScope === loadScope) latestScope = null;
            if (stopEditing) stopEditing();
            if (stopWaterFail) stopWaterFail();
            if (mission) mission.close();
            buttonLayer.call.close();
            pieces.length = 0;
            const playerPiece = getGamePlayer().call.getPlayerControllable();
            for (const piece of [...activePieces]) {
                if (piece === hostPiece || piece.isEscort || (playerPiece && piece === playerPiece.driver)) continue;
                if (piece === playerPiece) leftBehind.push(piece);
                else piece.closeControllablePiece();
            }
        }

        this.call = {
            close:close
        }


        loadScope.run(() => jsonAsset(fileName, onJson))

    }

}

/** What outlives a scenario: the minimap and the piece the player was left in. */
function clearScenarios() {
    while (leftBehind.length) leftBehind.pop().closeControllablePiece();
    if (minimap !== null) minimap.close();
    minimap = null;
}

export { GameScenario, clearScenarios }