import {poolFetch} from "../../application/utils/PoolUtils.js";
import {GameScenario, clearScenarios} from "./scenarios/GameScenario.js";
import {restoreSites} from "./sites/SiteSystem.js";
import {restoreForest} from "./woods/ForestPhysics.js";
import {closeMainMenu} from "../../application/ui/dom/DomMainMenu.js";
import {currentScope, openScope, runInScope} from "../../application/load/LoadTracker.js";
import {updateCurrentArea} from "./areas/AreaSystem.js";
import {loadDoc} from "../../application/load/ConfigDocs.js";
import {StoryRunner} from "../story/StoryRunner.js";
import {getGamePlayer} from "../../application/utils/GameUtils.js";
import {getFrame} from "../../application/utils/DataUtils.js";
import {addPostrenderCallback} from "../../application/utils/FrameCallbacks.js";

let pieces = []

class GameWorld {
    constructor({onScenarioChange = () => {}} = {}) {

        let activeScenario = null;
        let activeStory = null;
        let storyAsked = 0; // counts up with every start and end of one

        function notifyScenarioChange(id) {
            try {
                onScenarioChange(id);
            } catch (error) {
                console.warn('Scenario change callback failed', error);
            }
        }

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

        function closeStory() {
            storyAsked++;
            if (activeStory !== null) activeStory.close();
            activeStory = null;
        }

        /**
         * Starts a story:Narrative in its scenario: from its beginning, or taken up again from {state, reached}
         * (StoryRunner). It ends with the next scenario, or closeStory.
         */
        function startStory(id, from) {
            closeStory();
            const asked = storyAsked;
            let started = false; // the doc callback runs again on every reload
            loadDoc(id, function(narrative) {
                if (started || asked !== storyAsked) return;
                started = true;
                const leftBehind = getGamePlayer().call.getPlayerControllable();
                loadScenario(narrative.scenario);
                activeStory = new StoryRunner(id, narrative, leftBehind, from);
            });
        }

        /** chosen: parts of the scenario instead of its own (GameScenario). */
        function loadScenario(fileName, chosen = null) {
            closeMainMenu();
            closeStory();
            if (activeScenario !== null) {
                activeScenario.call.close();
                activeScenario = null;
                notifyScenarioChange(null);
            }
            restoreSites();
            restoreForest();
            console.log("Load Scenario: ", fileName)
            notifyScenarioChange(fileName);
            activeScenario = new GameScenario(fileName, chosen);
        }

        /** No scenario: its pieces, UI and timers are gone. The world's terrain stays loaded. */
        function closeScenario() {
            closeMainMenu();
            closeStory();
            if (activeScenario !== null) activeScenario.call.close();
            activeScenario = null;
            notifyScenarioChange(null);
            clearScenarios();
        }

        this.call = {
            closeScenario:closeScenario,
            loadScenario:loadScenario,
            startStory:startStory,
            closeStory:closeStory,
            getStory:() => activeStory,
            loadGamePiece:loadGamePiece,
            update:update
        }

    }

    initGameWorld() {
        addPostrenderCallback(this.call.update);
    }

}

export { GameWorld }