import {PCFShadowMap} from "../../../../../libs/three/constants.js";
import {CSMShadowNode} from "../../../../../libs/jsm/csm/CSMShadowNode.js";
import {CSMHelper} from "../../../../../libs/jsm/csm/CSMHelper.js";
import {renderConfig} from "../RenderConfig.js";

class ThreeShadows {
    // cfg: config_render shadows (the tools pass none: the current render config)
    constructor(store, cfg = renderConfig.shadows) {
        let camera, scene, renderer;
        camera = store.camera;
        scene = store.scene;
        renderer = store.renderer;

        let sunDirLight = store.env.sun;

        const params = {
            orthographic: false,
            fade: true,
            shadows: cfg.enabled,
            maxFar: cfg.maxFar,
            mode: cfg.mode,
            lightX: - 1,
            lightY: - 1,
            lightZ: - 1,
            margin: 100,
            shadowNear: cfg.near,
            shadowFar: cfg.far,
            autoUpdateHelper: true
        };
        renderer.shadowMap.enabled = params.shadows;
        renderer.shadowMap.type = PCFShadowMap; // soft since r182/r186 (PCFSoftShadowMap removed)

        sunDirLight.castShadow = true;
        sunDirLight.shadow.mapSize.width = cfg.mapSize;
        sunDirLight.shadow.mapSize.height = cfg.mapSize;
        sunDirLight.shadow.camera.near = params.shadowNear;
        sunDirLight.shadow.camera.far = params.shadowFar;
        sunDirLight.shadow.camera.top = cfg.extent;
        sunDirLight.shadow.camera.bottom = - cfg.extent;
        sunDirLight.shadow.camera.left = - cfg.extent;
        sunDirLight.shadow.camera.right = cfg.extent;
        sunDirLight.shadow.bias = cfg.bias;

        let csm = new CSMShadowNode( sunDirLight, { cascades: cfg.cascades, maxFar: params.maxFar, mode: params.mode } );
        sunDirLight.shadow.shadowNode = csm;

        let csmHelper = new CSMHelper( csm );
        csmHelper.visible = false;
        scene.add( csmHelper );

    }

}

export { ThreeShadows }