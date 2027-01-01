// Loaded into esbuild-wasm's process before it starts (see bundle-game.mjs). It deletes all environment variables,
// and without SystemRoot Node has no random numbers on Windows, so it fails without a message. Let it delete a copy.
process.env = { ...process.env };
