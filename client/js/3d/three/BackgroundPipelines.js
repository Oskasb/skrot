// Render pipelines of the scene are built by the browser in the background: a mesh drawn for the first time appears
// when its pipeline is ready, a few frames later, instead of holding up the frame. (The renderer builds them so only in
// compileAsync; it skips meshes whose pipeline is not ready.)
//
// A mesh that is already seen and changes its material still waits for the new pipeline: it would blink otherwise.
// Everything outside the scene (post processing, generated textures) is built at once too.

/** For a WebGPURenderer, before it renders: scene is the one drawn each frame. */
function buildPipelinesInBackground(renderer, scene) {
    const backend = renderer.backend;
    const create = backend.createRenderPipeline;
    const latest = new WeakMap(); // object -> WeakMap(render context -> its latest pipeline): color and shadow passes

    function isSeen(object, context) {
        const pipeline = latest.has(object) && latest.get(object).get(context);
        return !!pipeline && !!backend.get(pipeline).pipeline;
    }

    backend.createRenderPipeline = function(renderObject, promises) {
        const { object, context, pipeline } = renderObject;
        if (!promises && renderObject.scene === scene) {
            if (!isSeen(object, context)) promises = [];
            if (!latest.has(object)) latest.set(object, new WeakMap());
            latest.get(object).set(context, pipeline);
        }
        return create.call(backend, renderObject, promises);
    };
}

export { buildPipelinesInBackground };
