// The states of a story (story:Narrative): which one is active, and which trigger leads on. It knows nothing of the
// game; what is true in it comes from the caller, so the tests and the Story tool can play a story without it.

class StoryMachine {
    /**
     * @param {object} narrative  a story:Narrative
     * @param {function(object)} onEnter  (state), for each state as it begins
     */
    constructor(narrative, onEnter) {
        this.narrative = narrative;
        this.onEnter = onEnter;
        this.state = null;
        this.time = 0; // s in the state
        this.reached = new Set(); // ids of checkpoints
    }

    start() {
        this.enter(this.narrative.start);
    }

    enter(id) {
        const state = this.narrative.states.find((other) => other.id === id);
        if (!state) throw new Error('Story ' + this.narrative.label + ' has no state "' + id + '"');
        this.state = state;
        this.time = 0;
        if (state.checkpoint) this.reached.add(state.checkpoint);
        this.onEnter(state);
    }

    /** The checkpoints of the mission in their order: [{id, label, reached}]. */
    checkpoints() {
        return (this.narrative.checkpoints || []).map(({id, label}) => ({id, label, reached: this.reached.has(id)}));
    }

    /** The triggers that count now: the state's own, then those of several states. An ending has none. */
    triggers() {
        const {state, narrative} = this;
        if (state === null || state.ending) return [];
        const shared = (narrative.triggers || []).filter(({from}) => !from || from.includes(state.id));
        return (state.triggers || []).concat(shared);
    }

    /**
     * @param {number} seconds  since the last call
     * @param {function(object): boolean} isTrue  (trigger), for all but TIMER
     */
    update(seconds, isTrue) {
        this.time += seconds;
        const next = this.triggers().find((trigger) => trigger.type === 'TIMER' ? this.time >= trigger.seconds : isTrue(trigger));
        if (next) this.enter(next.goto);
    }
}

export {StoryMachine};
