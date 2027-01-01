// The asset that a pooled object shows now. A loaded asset calls everyone who ever asked for it, when it arrives and each
// time its file is edited, and an object can have been closed or reused for another one by then. This listens to each
// asset once and passes on only the one that is open.

class LatestAsset {
    /** load(name, callback): jsonAsset, loadBatchGeometry, ... */
    constructor(load, onAsset) {
        this.load = load;
        this.onAsset = onAsset;
        this.name = null;
        this.known = new Map(); // name -> its latest content, null until it arrives
    }

    open(name) {
        this.name = name;
        const content = this.known.get(name);
        if (content) this.onAsset(content);
        if (content !== undefined) return;
        this.known.set(name, null);
        this.load(name, (arrived) => {
            this.known.set(name, arrived);
            if (this.name === name) this.onAsset(arrived);
        });
    }

    close() {
        this.name = null;
    }
}

export { LatestAsset };
