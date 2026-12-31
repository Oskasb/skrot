// The missiles of one kind on a piece (WeaponMissile, one slot per hardpoint). A trigger press goes to every hardpoint
// in the same frame; the rack releases one missile for it, in the order of the piece's hardpoints list.
//
// Weapon options (game:Weapon, WeaponMissile):
//   salvo { input, interval }  while the input (a toggle) is on, a press releases every missile left, one each interval
//                              seconds; switching it off stops the stream
//   rearm                      seconds after the last missile left until the whole rack is loaded again
// Both count physics time.

const racks = new WeakMap(); // piece -> { missile piece id -> rack }

function rackFor(carrier, opts) {
    if (!racks.has(carrier)) racks.set(carrier, {});
    const own = racks.get(carrier);
    if (!own[opts.piece]) own[opts.piece] = new MissileRack(carrier);
    own[opts.piece].configure(opts);
    return own[opts.piece];
}

class MissileRack {
    constructor(carrier) {
        this.carrier = carrier;
        this.slots = [];
        this.salvo = null;
        this.rearm = 0;
        this.pressFrame = -1;
        this.streaming = false;
        this.nextRelease = 0;
        this.rearmIn = 0;
        this.stepping = false;
        this.step = this.step.bind(this);
    }

    configure(opts) {
        this.salvo = opts.salvo || null;
        this.rearm = opts.rearm || 0;
    }

    /** slot: { id, isLoaded(), isEmpty(), load(), launch(), unload() }. A slot set up again replaces its old one. */
    addSlot(slot) {
        const old = this.slots.findIndex((other) => other.id === slot.id);
        if (old !== -1) this.slots.splice(old, 1)[0].unload();
        this.slots.push(slot);
        const order = (this.carrier.json['hardpoints'] || []).map((hardpoint) => hardpoint.point);
        this.slots.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    }

    /** The trigger was pressed (called by every hardpoint of the rack; the first call in a frame counts). */
    press(frame) {
        if (this.pressFrame === frame) return;
        this.pressFrame = frame;
        if (this.streaming || !this.releaseNext()) return;
        if (this.isSalvo()) {
            this.streaming = true;
            this.nextRelease = this.salvo.interval;
            this.startStepping();
        }
    }

    isSalvo() {
        return !!this.salvo && !!this.carrier.inputs[this.salvo.input] && this.carrier.getInputState(this.salvo.input) > 0.5;
    }

    releaseNext() {
        const slot = this.slots.find((other) => other.isLoaded());
        if (!slot) return false;
        slot.launch();
        if (this.rearm > 0 && this.slots.every((other) => other.isEmpty())) {
            this.rearmIn = this.rearm;
            this.startStepping();
        }
        return true;
    }

    /** The slot whose missile leaves next: of a rack that is loaded again, the first one while it is empty. */
    nextSlot() {
        return this.slots.find((other) => other.isLoaded()) || (this.rearm > 0 ? this.slots[0] : null);
    }

    startStepping() {
        if (this.stepping) return;
        this.stepping = true;
        AmmoAPI.registerPhysicsStepCallback(this.step);
    }

    step(stepTime) {
        if (this.carrier.closed) {
            this.streaming = false;
            this.rearmIn = 0;
        }
        if (this.streaming) {
            this.nextRelease -= stepTime;
            if (!this.isSalvo()) {
                this.streaming = false;
            } else if (this.nextRelease <= 0) {
                this.nextRelease += this.salvo.interval;
                this.streaming = this.releaseNext();
            }
        }
        if (this.rearmIn > 0) {
            this.rearmIn -= stepTime;
            if (this.rearmIn <= 0) {
                for (let i = 0; i < this.slots.length; i++) this.slots[i].load();
            }
        }
        if (!this.streaming && !(this.rearmIn > 0)) {
            this.stepping = false;
            AmmoAPI.unregisterPhysicsStepCallback(this.step);
        }
    }
}

export { rackFor };
