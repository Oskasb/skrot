import {poolFetch} from "../../application/utils/PoolUtils.js";
import {GameScenario, clearScenarios} from "./scenarios/GameScenario.js";
import {restoreSites} from "./sites/SiteSystem.js";
import {restoreForest} from "./woods/ForestPhysics.js";
import {closeLandingSetup} from "../../application/ui/dom/DomLandingSetup.js";
import {currentScope, openScope, runInScope} from "../../application/load/LoadTracker.js";
import {updateCurrentArea} from "./areas/AreaSystem.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {addPostrenderCallback} from "../../application/utils/FrameCallbacks.js";

let pieces = []

class GameWorld {
    constructor() {

        let activeScenario = null;

        // The piece loads in a scope of its own, in the scope this is called in; callback runs in the caller's again.
        // onFailed: the piece will not come, a file it needs failed to load.
        function loadGamePiece(name, callback, pos, rot, onFailed) {
            const caller = currentScope();
            const scope = openScope('piece', name, name.replace('controllable_', '').toUpperCase());
            let controllable = poolFetch('ControllablePiece');
            let delivered = false;
            scope.onEnd = function() {
                if (!delivered && onFailed) runInScope(caller, onFailed);
            };
            function pieceLoaded(piece) {
                delivered = true;
                scope.label = piece.getLabel();
                runInScope(caller, () => callback(piece));
            }
            scope.run(() => controllable.initControllable(name, pieceLoaded, pos, rot));
            scope.seal();
        }

        function update() {
            updateCurrentArea(getFrame().tpf);
        }

        /** chosen: controllables instead of the scenario's own (GameScenario). */
        function loadScenario(fileName, chosen = null) {
            closeLandingSetup();
            if (activeScenario !== null) {
                activeScenario.call.close();
            }
            restoreSites();
            restoreForest();
            console.log("Load Scenario: ", fileName)
            activeScenario = new GameScenario(fileName, chosen);
        }

        /** No scenario: its pieces, UI and timers are gone. The world's terrain stays loaded. */
        function closeScenario() {
            closeLandingSetup();
            if (activeScenario !== null) activeScenario.call.close();
            activeScenario = null;
            clearScenarios();
        }

        this.call = {
            closeScenario:closeScenario,
            loadScenario:loadScenario,
            loadGamePiece:loadGamePiece,
            update:update
        }

    }

    initGameWorld() {
        addPostrenderCallback(this.call.update);
    }

}

export { GameWorld }