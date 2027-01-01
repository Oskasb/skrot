import {MeshPhysicalMaterial, MeshStandardMaterial} from "../../../../../libs/three/materials/Materials.js";
import {getFrame} from "../../../application/utils/DataUtils.js";
import {MATH} from "../../../application/MATH.js";
import {jsonAsset, loadAssetTexture} from "../../../application/utils/AssetUtils.js";
import * as constants from "../../../../../libs/three/constants.js";
import {MeshLambertNodeMaterial, MeshStandardNodeMaterial, SpriteNodeMaterial} from "three/webgpu";
import {customTerrainUv, customOceanUv} from "../terrain/ComputeTerrain.js";
import {MeshBasicNodeMaterial, MeshPhongNodeMaterial} from "../../../../../libs/three/materials/nodes/NodeMaterials.js";
import {MeshBasicMaterial, MeshLambertMaterial} from "three";
import {customSpriteUv8x8} from "../fx/NodeParticleGeometry.js";
import {customNodes} from "./MaterialNodes.js";
import {uniform, uv, vec2} from "three/tsl";

// UV scroll per mesh: each mesh drawn with a scroll material shifts its uvs by its own userData.uvScrollU / uvScrollV
// (set by a dynamic's uv_scroll target, e.g. a tank track by its wheel rotation). One shared material for every
// instance: the uniforms read the mesh being drawn (object update), 0 where a mesh has none.
const uvScrollU = uniform(0).onObjectUpdate(({object}) => object.userData.uvScrollU || 0);
const uvScrollV = uniform(0).onObjectUpdate(({object}) => object.userData.uvScrollV || 0);

class MeshScrollUvStandardNodeMaterial extends MeshStandardNodeMaterial {
    setup( builder ) {
        builder.setContext( { ...builder.context,
            getUV: ( /*reqNode*/ ) => {
                return uv().add(vec2(uvScrollU, uvScrollV));
            }
        } );
        return super.setup( builder );
    }
}

class MeshSpecialTerrainNodeMaterial extends MeshStandardNodeMaterial {
    setup( builder ) {
        builder.setContext( { ...builder.context,
            getUV: ( /*reqNode*/ ) => {
                // The terrain gives its own (ComputeTerrain terrainSurface): every texture shares one set of lookups.
                return this.terrainUv || customTerrainUv();
            }
        } );
        return super.setup( builder );
    }
}

class MeshSpecialPhongTerrainNodeMaterial extends MeshPhongNodeMaterial {

    setup( builder ) {
        builder.setContext( { ...builder.context,
            getUV: ( /*reqNode*/ ) => {
                return customTerrainUv(); // return a custom uv
            }
        } );

        return super.setup( builder );
    }
}

class MeshSpecialOceanNodeMaterial extends MeshStandardNodeMaterial {

    setup( builder ) {
        builder.setContext( { ...builder.context,
            getUV: ( /*reqNode*/ ) => {
                return customOceanUv(); // return a custom uv
            }
        } );

        return super.setup( builder );
    }
}

class MeshSpecialPhongOceanNodeMaterial extends MeshPhongNodeMaterial {

    setup( builder ) {
        builder.setContext( { ...builder.context,
            getUV: ( /*reqNode*/ ) => {
                return customOceanUv(); // return a custom uv
            }
        } );

        return super.setup( builder );
    }
}

class MeshSpecialBasicOceanNodeMaterial extends MeshBasicNodeMaterial {

    setup( builder ) {
        builder.setContext( { ...builder.context,
            getUV: ( /*reqNode*/ ) => {
                return customOceanUv(); // return a custom uv
            }
        } );

        return super.setup( builder );
    }
}

class MeshParticleLambertNodeMaterial extends MeshLambertNodeMaterial {
    setup( builder ) {
        builder.setContext( { ...builder.context,
            getUV: ( /*reqNode*/ ) => {
                return customTerrainUv(); // return a custom uv
            }
        } );
        return super.setup( builder );
    }
}

class TiledSpriteNodeMaterial8x8 extends SpriteNodeMaterial {
    setup( builder ) {
        builder.setContext( { ...builder.context,
            getUV: ( /*reqNode*/ ) => {
                return customSpriteUv8x8(); // return a custom uv
            },
        } );
        return super.setup( builder );
    }
}

class TiledLambertNodeMaterial8x8 extends MeshLambertNodeMaterial {
    setup( builder ) {
        builder.setContext( { ...builder.context,
            getUV: ( /*reqNode*/ ) => {
                return customSpriteUv8x8(); // return a custom uv
            },
        } );
        return super.setup( builder );
    }
}

let mats = 0;
const materials = {};
materials['MeshBasicMaterial'] = MeshBasicMaterial;
materials['MeshBasicNodeMaterial'] = MeshBasicNodeMaterial;
materials['MeshLambertNodeMaterial'] = MeshLambertNodeMaterial;
materials['MeshLambertMaterial'] = MeshLambertMaterial;
materials['MeshStandardMaterial'] = MeshStandardMaterial;
materials['MeshStandardNodeMaterial'] = MeshStandardNodeMaterial;
materials['MeshPhysicalMaterial'] = MeshPhysicalMaterial;
materials['MeshSpecialTerrainNodeMaterial'] = MeshSpecialTerrainNodeMaterial
materials['MeshSpecialOceanNodeMaterial'] = MeshSpecialOceanNodeMaterial
materials['MeshSpecialPhongOceanNodeMaterial'] = MeshSpecialPhongOceanNodeMaterial
materials['MeshSpecialPhongTerrainNodeMaterial'] = MeshSpecialPhongTerrainNodeMaterial
materials['MeshSpecialBasicOceanNodeMaterial'] = MeshSpecialBasicOceanNodeMaterial;
materials['MeshParticleLambertNodeMaterial'] = MeshParticleLambertNodeMaterial;
materials['TiledSpriteNodeMaterial8x8'] = TiledSpriteNodeMaterial8x8;
materials['SpriteNodeMaterial'] = SpriteNodeMaterial;
materials['MeshPhongNodeMaterial'] = MeshPhongNodeMaterial;
materials['TiledLambertNodeMaterial8x8'] = TiledLambertNodeMaterial8x8;
materials['MeshScrollUvStandardNodeMaterial'] = MeshScrollUvStandardNodeMaterial;

class ModelMaterial {
    constructor() {
        let settings = {
            modelMaterial:this,
            fileName:""
        };
        mats++
        let ready = false;
        let subscribers = [];
        let txLoads = [];
        let callFrame = 0;

        function materialLoaded() {
            if (callFrame !== getFrame().frame) {
                MATH.callAll(subscribers, settings);
                ready = true;
                callFrame = getFrame().frame
                console.log("materialLoaded:", settings, getFrame().frame, callFrame, settings.material);
            }
            settings.material.needsUpdate = true;
        }

        function addSlotTexture(slot, tx) {
            txLoads.push({tx:tx, slot:slot});
        }

        function loadTxList() {

            function loadSlotTx(slotTx) {
                function txCB(assetTx) {
                    console.log("assetTx:", assetTx, assetTx.texture);

                    if (slotTx.slot === 'aoMap') {
                        assetTx.texture.channel = 1;
                    }
                    settings.material[slotTx.slot] = assetTx.texture;
                    if (txLoads.length === 0) {
                        materialLoaded()
                    } else {
                        loadSlotTx(txLoads.pop());
                    }
                }

                loadAssetTexture(slotTx.tx, txCB);
            }

            loadSlotTx(txLoads.pop());

        }


        function initMaterial(name) {



            function onJsonLoaded(data) {
             //   console.log("material JSON", name, data);
                settings.fileName = name;

                if (data.settings) {
                    settings.material = new materials[data.material]();

                    if (data.shadows) {
                        settings.material.userData.shadows = data.shadows;
                    }

                    if (data.nodes) {
                        for (let key in data.nodes) {
                            settings.material[key] = customNodes[data.nodes[key]];
                        }
                    }

                    let mat = settings.material;
                    let matSettings = data.settings
                    for (let key in matSettings) {
                        let values = matSettings[key];

                        if (typeof (values) === "string") {
                            mat[key] = constants[values];
                            console.log("Apply constant mat[key] ", key, values)
                        } else {
                            if (typeof mat[key] === 'object') {
                                for (let element in values) {
                                    if (mat[key] === null) {

                                    }
                                    if (typeof (mat[key][element]) === 'undefined') {
                                        console.log("No element for", mat[key], key, element)
                                    } else {
                                    //    console.log("Apply values ", key, values, element)
                                        mat[key][element] = values[element];
                                    }
                                }
                            } else {
                                console.log("Apply mat[key] ", key, values)
                                mat[key] = values;
                            }
                        }


                    }
                }

                if (data.textures) {
                    for (let i= 0; i < data.textures.length; i++ ) {
                        let slot = data.textures[i].slot;
                        let tx = data.textures[i].tx;
                        addSlotTexture(slot, tx)
                    }
                    loadTxList()
                } else {
                    materialLoaded()
                }

            }

            jsonAsset(name, onJsonLoaded)
        }

        function subscribe(cb) {
            subscribers.push(cb);
            if (ready === true) {
                cb(settings);
            }
        }

        this.call = {
            initMaterial:initMaterial,
            subscribe:subscribe
        }

    }

    initModelMaterial(materialFileName) {
        this.call.initMaterial(materialFileName);
    }

    subscribeToMaterial(callback) {
        this.call.subscribe(callback);
    }


}




export {
    ModelMaterial,
    MeshSpecialTerrainNodeMaterial,
    TiledSpriteNodeMaterial8x8,
    TiledLambertNodeMaterial8x8
};