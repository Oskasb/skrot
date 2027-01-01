import {uniform, vec2} from "three/tsl";
import {positionGeometry, varyingProperty} from "../../../../../libs/three/Three.TSL.js";

const TILES_8 = uniform(8);

/** The uv of a particle in its tile of an 8 x 8 sprite sheet. */
function customSpriteUv8x8() {

    const xy = varyingProperty('vec2', 'pSpriteXY')

    const offsetX = xy.x.div(TILES_8);
    const offsetY = xy.y.div(TILES_8);
    return vec2(positionGeometry.x.add(0.5).div(TILES_8).add(offsetX), positionGeometry.y.add(0.5).div(TILES_8).add(offsetY));
}

export {customSpriteUv8x8}
