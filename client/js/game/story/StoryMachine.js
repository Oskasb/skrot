// The states of a story (story:Narrative): which one is active, and which trigger leads on. It knows nothing of the
// game; what is true in it comes from the caller, so the tests and the Story tool can play a story without it.

class StoryMachine {
    /**
     * @param {object} narrative  a story:Narrative
     * @param {function(object)} onEnter  (state), for each state as it begins
     * @param {string[]} reached  ids of the checkpoints made before, when the story is taken up again
     */
    constructor(narrative, onEnter, reached = []) {
        this.narrative = narrative;
        this.onEnter = onEnter;
        this.state = null;
        this.time = 0; // s in the state
        this.reached = new Set(reached); // ids of checkpoints
    }

    /** @param {string} [state]  where to take it up again, instead of at its start */
    start(state = this.narrative.start) {
        this.enter(state);
    }

    /** Whether a trigger or marker counts: every checkpoint of its "after" was made, and none of its "unless". */
    counts({after, unless}) {
        return (after || []).every((id) => this.reached.has(id)) && !(unless || []).some((id) => this.reached.has(id));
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

    /** The markers of the state that count now. */
    markers() {
        return (this.state.markers || []).filter((marker) => this.counts(marker));
    }

    /** The triggers that count now: the state's own, then those of several states. An ending has none. */
    triggers() {
        const {state, narrative} = this;
        if (state === null || state.ending) return [];
        const shared = (narrative.triggers || []).filter(({from}) => !from || from.includes(state.id));
        return (state.triggers || []).concat(shared).filter((trigger) => this.counts(trigger));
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
