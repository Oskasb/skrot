// What clouds are made of: puffs (soft balls) at fixed places. A cloud has one of these shapes, turned and sized its own
// way. In a shape the cloud's middle is at 0 and everything fits within a sphere of radius 1.

const SPRITES = 4; // different pictures of a puff

/** kind: what a layer asks for (world:Clouds layers[].kind). spread: [x, height, z] of the cloud, towers: bumps on it. */
const SHAPES = [
    {kind: 'cumulus', spread: [0.7, 0.13, 0.55], towers: 4, puffs: 34, size: [0.2, 0.34], seed: 3},
    {kind: 'cumulus', spread: [0.78, 0.09, 0.5], towers: 5, puffs: 36, size: [0.17, 0.3], seed: 11},
    {kind: 'cumulus', spread: [0.58, 0.2, 0.55], towers: 3, puffs: 34, size: [0.22, 0.36], seed: 23},
    {kind: 'cumulus', spread: [0.8, 0.11, 0.4], towers: 4, puffs: 32, size: [0.18, 0.3], seed: 37},
    {kind: 'stratus', spread: [0.74, 0.05, 0.56], towers: 0, puffs: 30, size: [0.18, 0.3], seed: 41},
    {kind: 'stratus', spread: [0.78, 0.04, 0.3], towers: 0, puffs: 26, size: [0.14, 0.26], seed: 59},
];

/** Random numbers 0..1 that are the same each time. */
function randomFrom(seed) {
    let state = seed * 7919 + 1;
    return () => {
        state = (state + 0x6D2B79F5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** The puffs of a shape: {x, y, z, radius, spin, sprite, normal: [x, y, z] away from the cloud, height: 0 (base) .. 1}. */
function makePuffs({spread, towers, puffs, size, seed}) {
    const random = randomFrom(seed);
    const bumps = [];
    for (let i = 0; i < towers; i++) bumps.push({x: (random() - 0.5) * 1.5 * spread[0], z: (random() - 0.5) * 1.5 * spread[2], rise: 0.5 + random() * 1.2});
    const made = [];
    for (let i = 0; i < puffs; i++) {
        const around = random() * Math.PI * 2, out = Math.sqrt(random());
        const x = Math.cos(around) * out * spread[0], z = Math.sin(around) * out * spread[2];
        // Flat below, highest over the towers, thin at the rim.
        let top = (1 - out ** 4) * spread[1];
        for (const b of bumps) top += b.rise * spread[1] * Math.exp(-((x - b.x) ** 2 + (z - b.z) ** 2) / 0.11);
        const radius = (size[0] + (size[1] - size[0]) * random()) * (1 - out * 0.25);
        made.push({x, y: top * random(), z, radius, spin: random() * Math.PI * 2, sprite: Math.floor(random() * SPRITES)});
    }
    const low = Math.min(...made.map((p) => p.y - p.radius * 0.6)), high = Math.max(...made.map((p) => p.y + p.radius * 0.6));
    const middle = (low + high) / 2;
    const reach = Math.max(...made.map((p) => Math.hypot(p.x, p.y - middle, p.z) + p.radius));
    return made.map((p) => {
        const y = p.y - middle;
        const normal = [p.x / spread[0], (y + 0.05) / Math.max(spread[1] * 2, 0.12), p.z / spread[2]];
        const length = Math.hypot(...normal) || 1;
        const scale = Math.min(length, 1) / length;
        return {
            x: p.x / reach, y: y / reach, z: p.z / reach, radius: p.radius / reach, spin: p.spin, sprite: p.sprite,
            normal: normal.map((v) => v * scale), height: (p.y - low) / (high - low),
        };
    });
}

const cloudShapes = SHAPES.map((shape) => ({kind: shape.kind, puffs: makePuffs(shape)}));

export { SPRITES, cloudShapes };
