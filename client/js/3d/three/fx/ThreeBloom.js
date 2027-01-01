import {NearestFilter, RenderPipeline} from "../../../../../libs/three/Three.WebGPU.js";
import {emissive, metalness, mrt, output, pass, normalView} from "../../../../../libs/three/Three.TSL.js";
import {bloom} from "../../../../../libs/jsm/tsl/display/BloomNode.js";
import {addPostProcess} from "../ThreeContext.js";

class ThreeBloom{
    constructor() {


        // bloomCfg: config_render bloom { strength, radius, threshold }
        function initBloom(scene, camera, renderer, bloomCfg) {

          //  return;

            const scenePass = pass( scene, camera, { minFilter: NearestFilter, magFilter: NearestFilter } );
            scenePass.setMRT( mrt( {
                output: output,
                normal: normalView,
                metalness: metalness,
                emissive:emissive
            } ) );
            /*
            const scenePass = pass( scene, camera );
            scenePass.setMRT( mrt( {
                output,
                emissive
            } ) );
*/
            const outputPass = scenePass.getTextureNode( 'output' );
        //    const scenePassColor = scenePass.getTextureNode( 'output' );
        //    const emissivePass = scenePass.getTextureNode( 'emissive' );

        //    const bloomPass = bloom( emissivePass, 1.8, 1.02, 0 );


            let postBloomProcessing = new RenderPipeline( renderer );

            const bloomAll = bloom( outputPass, bloomCfg.strength, bloomCfg.radius, bloomCfg.threshold );






            postBloomProcessing.outputNode = outputPass.add(bloomAll)
            addPostProcess(postBloomProcessing)
        }



        this.call = {


            initBloom:initBloom
        }

    }

}

export {ThreeBloom}