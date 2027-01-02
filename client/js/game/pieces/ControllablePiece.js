import {jsonAsset, loadAssetInstance} from "../../application/utils/AssetUtils.js";
import {SimpleStatus} from "../../application/setup/SimpleStatus.js";
import {PieceControl} from "../controls/PieceControl.js";
import {PieceInput} from "../controls/PieceInput.js";
import {ControlState} from "../controls/ControlState.js";
import {PiecePropulsion} from "../controls/PiecePropulsion.js";
import {ControllableForceProcessor} from "./ControllableForceProcessor.js";
import {PieceSurface} from "../controls/PieceSurface.js";
import {ControllableStatusProcessor} from "./ControllableStatusProcessor.js";
import {PieceHardpoint} from "../controls/PieceHardpoint.js";
import {PieceLightTexture} from "./PieceLightTexture.js";
import {PieceInstruments} from "./PieceInstruments.js";
import {ShipHelm} from "./ShipHelm.js";
import {TurretControl} from "./TurretControl.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {ENUMS} from "../../application/ENUMS.js";
import {loadDoc} from "../../application/load/ConfigDocs.js";
import {CharacterInstance} from "../characters/CharacterInstance.js";
import {activePieces} from "./ActivePieces.js";
import {MATH} from "../../application/MATH.js";
import {getRenderer, getSetup} from "../../3d/three/ThreeContext.js";
import {addPrerenderCallback, unregisterPrerenderCallback} from "../../application/utils/FrameCallbacks.js";

let tempArray = [];

let index = 0;

class ControllablePiece {
    constructor() {
        let status = new SimpleStatus()
        this.status = status;

        this.inputs = {};
        this.ui = {};
        this.controlStates = {};
        this.surfaces = {};
        this.propulsion = {};
        this.hardpoints = {};

        this.forceProcessor = new ControllableForceProcessor(this);
        this.statusProcessor = null;
        this.lights = null;
        this.instruments = null;
        this.helm = null;
        this.turrets = null;
        this.assist = null; // helps the player fly it (HuntPilot)
        this.closed = false;
    }

    getLabel() {
        return this.json['label'] || "-GO-"
    }
    getObj3d() {
        return this.getAssetInstance().call.getObj3d()
    }

    getPos() {
        return this.getAssetInstance().call.getObj3d().position;
    }

    addToScene() {
        this.getAssetInstance().call.addToScene()
    }

    getStatus(key) {
        return this.status.getStatus(key);
    }

    setStatusKey(key, status) {
        this.status.setStatusKey(key, status);
    }

    getAssetInstance() {
        return this.assetInstance
    }

    getDynamicPoint(id) {
        if (this.assetInstance) {
            return this.assetInstance.call.getPointById(id);
        }
        return null;
    }

    getControlByName(name) {
        if (this.assetInstance) {
            return this.assetInstance.getControlDynamicByName(name);
        }
    }

    /** Lets the UI open again after detachUi: the player gets the piece. */
    attachUi() {
        for (let key in this.ui) {
            this.ui[key].call.open()
        }
    }

    detachUi() {
        for (let key in this.ui) {
            this.ui[key].call.close()
        }
    }

    initControllable(id, callback, pos, rot) {

        index++;
        this.pieceId = id;
        this.setStatusKey(ENUMS.ControllableStatus.CONTROLLABLE_ID, id+'_'+index);
        this.mirrorsResolved = false;

        let _this = this;


        function controllableLoaded(assetInstance) {
            console.log("assetInstance Loaded:", assetInstance);
            _this.assetInstance = assetInstance;
            _this.statusProcessor = new ControllableStatusProcessor(_this);
            _this.startLights();
            _this.startInstruments();
            _this.startShip();
            activePieces.push(_this);
            callback(_this)
        }

        let inputs = this.inputs;
        let ui = this.ui;
        let controlStates = this.controlStates;
        let props = this.propulsion;
        let surfs = this.surfaces;
        let hps = this.hardpoints;

        function attachInput(input) {
            inputs[input.id] = new PieceControl(_this, input.id, input.state);
        }

        // A game:PieceUi entry: its widgets (the vehicles:Ui file), with the piece's own placement and texts for them
        // (layout, labels, styles: made in the UI design tool) added to each widget's config.
        function attachUi(entry) {
            function attach(json) {
                for (let i = 0; i < json.length; i++) {
                    const config = Object.assign({}, json[i]);
                    if (entry.layout) config.layout = entry.layout;
                    if (entry.labels) config.labels = entry.labels;
                    if (entry.styles) config.styles = entry.styles;
                    ui[json[i].id] = new PieceInput(_this, json[i].id, config)
                }
            }
            jsonAsset(entry.file, attach)
        }

        function attachControls(id, fileName) {
            function attachControlList(data) {
                console.log("Attach Controls List", data)
                for (let i = 0; i < data.length; i++) {
                    controlStates[data[i].id] = new ControlState(_this, data[i].id, data[i]);
                }
            }
            jsonAsset(fileName, attachControlList)
        }

        function attachPropulsion(point, fileName) {
            console.log("attachPropulsion", point, fileName)
            function attachProp(data) {
                    props[point] = new PiecePropulsion(point, data);
                }

            jsonAsset(fileName, attachProp)
        }

        function attachSurface(point, fileName) {
            function attachProp(data) {
                surfs[point] = new PieceSurface(_this, point, data);
            }
            jsonAsset(fileName, attachProp)
        }

        function attachHardpoint(point, fileName) {
            hps[point] = new PieceHardpoint(point, _this)
            hps[point].call.setHardpointAttachment(fileName);
        }

        function onData(json) {
            _this.json = json;

            // The flight schedule (game:FlightSchedule) the status processor applies; pieces without one skip it.
            _this.flightSchedule = null;
            if (json['flightSchedule']) {
                loadDoc(json['flightSchedule'], function(schedule) {
                    _this.flightSchedule = schedule;
                });
            }
            if (json.inputs) {
                for (let i = 0; i < json.inputs.length; i++) {
                    attachInput(json.inputs[i])
                }
            }

            let ui = json['ui'];

            if (ui.length) {
                for (let i = 0; i < ui.length; i++) {
                    attachUi(ui[i])
                }
            }

            let controls = json['controls'];

            if (controls.length) {
                for (let i = 0; i < controls.length; i++) {
                    attachControls(controls[i].id, controls[i].file)
                }
            }

            let propulsion = json['propulsion'];
            if (propulsion) {
                for (let i = 0; i < propulsion.length; i++) {
                    attachPropulsion(propulsion[i].point, propulsion[i].file);
                }
            }

            let surfaces = json['surfaces']
            _this.surfaceEntryCount = surfaces ? surfaces.length : 0;
                if (surfaces) {
                    for (let i = 0; i < surfaces.length; i++) {
                        attachSurface(surfaces[i].point, surfaces[i].file);
                    }
                }

            let hardpoints = json['hardpoints']
            if (hardpoints) {
                for (let i = 0; i < hardpoints.length; i++) {
                    attachHardpoint(hardpoints[i].point, hardpoints[i].file);
                }
            }

            if (json['character']) {
                // A character moves itself (CharacterBody): no engine, surface or flight forces.
                _this.forceProcessor.close();
                new CharacterInstance(_this).load(json['character'], pos, rot, controllableLoaded);
            } else {
                loadAssetInstance(json['controllable'], pos, rot, controllableLoaded)
            }
        }

        jsonAsset(id, onData)

    }

    // A surface on a mirrored point (Point "mirror") also acts on the point's derived partner. The piece lists the
    // surface once; the partner surface is added here once the surface and its point have both loaded. Called by
    // the force processor every step until everything is resolved.
    resolveMirroredSurfaces() {
        if (this.mirrorsResolved === true || !this.assetInstance) {
            return;
        }
        let pending = false;
        let owners = 0;
        for (let key in this.surfaces) {
            let surface = this.surfaces[key];
            if (surface.mirrorOf) {
                continue;
            }
            owners++;
            if (surface.mirrorChecked === true) {
                continue;
            }
            let point = this.getDynamicPoint(key);
            if (!point) {
                pending = true;
                continue;
            }
            surface.mirrorChecked = true;
            let mirrorId = point.json['mirror'];
            if (mirrorId && !this.surfaces[mirrorId]) {
                let mirrored = new PieceSurface(this, mirrorId, surface.json);
                mirrored.mirrorOf = key;
                mirrored.mirrorChecked = true;
                this.surfaces[mirrorId] = mirrored;
            }
        }
        if (pending === false && owners >= (this.surfaceEntryCount || 0)) {
            this.mirrorsResolved = true;
        }
    }

    // Lamps and cockpit screens (the piece's "lightTexture"), renewed before every rendered frame. The lights are
    // there at once and ready when their files have loaded: this.lights.whenReady(callback).
    startLights() {
        const id = this.json['lightTexture'];
        if (!id) {
            return;
        }
        const lights = new PieceLightTexture(this, id);
        this.lights = lights;
        this.updateLights = function() {
            const setup = getSetup();
            if (setup.rendererReady) {
                lights.update(getRenderer(), getFrame().systemTime);
            }
        };
        addPrerenderCallback(this.updateLights);
    }

    closeLights() {
        if (this.lights) {
            unregisterPrerenderCallback(this.updateLights);
            this.lights.dispose();
            this.lights = null;
        }
    }

    /** The cockpit's needles and controls (game:Instruments, the Piece doc's instruments); pieces without one skip it. */
    startInstruments() {
        this.instruments = null;
        if (!this.json['instruments']) return;
        loadDoc(this.json['instruments'], (instruments) => {
            if (!this.closed) this.instruments = new PieceInstruments(this, instruments);
        });
    }

    /** The engines and rudder of a ship (the Piece doc's ship) and its gun turrets (game:Turrets, its turrets). */
    startShip() {
        this.helm = this.json['ship'] ? new ShipHelm(this, this.json['ship']) : null;
        this.turrets = null;
        if (!this.json['turrets']) return;
        loadDoc(this.json['turrets'], (turrets) => {
            if (this.closed) return;
            if (this.turrets) this.turrets.close(); // the doc was edited
            this.turrets = new TurretControl(this, turrets);
        });
    }

    getInputState(id) {
        return this.inputs[id].getValue();
    }

    setInputTargetState(id, value) {
        return this.inputs[id].setValue(value);
    }

    /** Puts an input at a value and its control on the screen with it (which would set the old value again). */
    restInput(id, value) {
        for (let key in this.ui) {
            this.ui[key].call.restInput(id, value);
        }
        this.setInputTargetState(id, value);
    }

    applyControlState(id, value) {
        if (this.controlStates[id]) {
            this.controlStates[id].call.setControlState(value)
        }
    }

    getControlStateTargets(id) {

        if (this.controlStates[id]) {
            return this.controlStates[id].call.getControlStateDynamicTargets();
        } else {
            return tempArray;
        }
    }

    getControlStateValue(id) {
        if (this.controlStates[id]) {
            return this.controlStates[id].call.getControlCurrentValue();
        } else {
            return 0;
        }
    }

    getAmmoBody() {
        if (this.assetInstance) {
            return this.getObj3d().userData.body;
        }
    }

    getMass() {
        if (this.assetInstance) {
            return this.getObj3d().userData.mass;
        } else {
            return 0;
        }
    }

    getAssetInstanceStatus(key) {
        if (this.assetInstance) {
            return this.assetInstance.status.getStatus(key);
        } else {
            return 0;
        }
    }

    /** Removes the piece from the world: UI, triggers, force and status updates, physics body, effects and visual. */
    closeControllablePiece() {
        if (this.closed) return;
        this.closed = true;
        this.detachUi();
        // A trigger held now would keep its gun firing.
        for (const point of (this.assetInstance && this.assetInstance.dynamicPoints) || []) point.call.setPointStateValue(0);
        MATH.splice(activePieces, this);
        if (this.driver) {
            this.driver.closeControllablePiece(); // the character in its seat (VehicleBoarding)
            this.driver = null;
        }
        this.forceProcessor.close();
        if (this.statusProcessor) this.statusProcessor.close();
        this.closeLights();
        if (this.turrets) this.turrets.close();
        if (this.assetInstance) this.assetInstance.call.closeInstance();
    }

    attachPieceToDynamicPoint(point) {
        this.assetInstance.call.attachToPoint(point);
    }


}

export {ControllablePiece}