// Shader nodes (TSL) that read the terrain: its height and ground map at a world position, and the texture coordinates
// of the ground and of the sea floor seen through the water.

import {float, floor, max, positionLocal, time, varyingProperty, vec3} from "../../../../../libs/three/Three.TSL.js";
import {min, uniform, vec2} from "three/tsl";
import {GROUND_TILES} from "./GroundAtlas.js";
import {HEIGHT_MIN, HEIGHT_STEP} from "./TerrainData.js";
import {worldToTerrainLocal} from "./TerrainInstances.js";
import {datasetInfoAt, pageGroundLocal, pageHeightLocal, pageReader} from "./TerrainPages.js";

// m: the ground tile textures repeat on this scale, whatever the height spacing of the terrain.
const GROUND_TEXTURE_UNIT = 10;
// Fragment normals: three height lookups this many height samples around the fragment; heights count this share of
// their metres (the slope the old height texture gave on the 10 m main island, softer than the true one).
const NORMAL_SHIFT_SAMPLES = 0.35;
const NORMAL_HEIGHT_SCALE = 0.2625;

const ONE = uniform(1);
const ZERO = uniform(0);

/** TSL: a height (m) in units of the old height texture's B channel step (HEIGHT_STEP m) above HEIGHT_MIN. */
function encodedHeight(h) {
    return h.sub(HEIGHT_MIN).div(HEIGHT_STEP);
}

/** TSL: the ground map RGBA (R biome, G vegetation, B paved) at a world x / z, from the ground pages. */
function terrainGroundAtNode(worldX, worldZ) {
    const local = worldToTerrainLocal(worldX, worldZ);
    return pageGroundLocal(local.x, local.y, local.z);
}

/**
 * World terrain height (m) at a world x / z, from the height pages (TSL; for shaders that need the ground under them,
 * such as the ocean's water depth). Bilinear between the height samples of the instance there.
 */
function terrainHeightAtNode(worldX, worldZ) {
    const local = worldToTerrainLocal(worldX, worldZ);
    return pageHeightLocal(local.x, local.y, local.z);
}

function customOceanUv() {

    const tileSize = ZERO.add(GROUND_TEXTURE_UNIT);
    const tileFraction = tileSize.div(GROUND_TILES).mul(4);

    const pxScale = ONE.div(4096).mul(4)

    const scalePxInverse = tileFraction.mul(4);
    const modBy = tileFraction;
    const scaleDiv = GROUND_TILES.add(2.2)
    const scaleTile = GROUND_TILES.mul(0.55)
    const vPosition = varyingProperty( 'vec3', 'v_positionFinal' );
    const vFoam = varyingProperty( 'float', 'foam' );

    const posx = vPosition.x //.sub(positionWorld.x)
    const posy = vPosition.y //.sub(positionWorld.z)
    const offsetX = time.mul(0.3).add(posx.add(posy.mul(0.01)).mul(0.02)).sin().sub(0.5)
    const offsetY = time.mul(0.5).add(posy.add(posx.mul(0.01)).mul(0.02)).cos().sub(0.5)
    const timeSin = offsetX.add(offsetY).mul(0.5);

    const foam = vFoam.add(timeSin);

    const posXLoc = vPosition.x;
    const posZLoc = vPosition.y.mul(-1);

    const txXy = vec2(posXLoc.div(scalePxInverse).mod(modBy).div(scaleDiv).add(pxScale), posZLoc.div(scalePxInverse).mod(modBy).div(scaleDiv)).div(scaleTile).add(pxScale);

    const rgbSum = encodedHeight(terrainHeightAtNode(posXLoc, posZLoc));
  //  const shoreline =  max(0, min(1, height.pow(4)));
    const shoreline = max(0, floor(rgbSum.mul(99).add(foam)));
//
//    const terrainRGBA = terrainTx.sample(globalUV);

   //  If( height > 1.5).discard()

    const offsetXSum = min(shoreline, 7);

    const uvOffsetted = vec2(txXy.x.add(offsetXSum.div(GROUND_TILES)), txXy.y.add(ONE.sub(ONE.div(GROUND_TILES))));

    return uvOffsetted // .add(addUv) // globalUV // .mul(elevXYZA.x.div(244));
}
/** TSL: the terrain's texture uv at a fragment; surface: its lookups there (terrainSurface), shared with other nodes. */
function customTerrainUv(surface = terrainSurface()) {

    const tileSize = ZERO.add(GROUND_TEXTURE_UNIT);

    const scaleFactor = 4;

    const resFactor = 4;

    const tileFraction = tileSize.div(GROUND_TILES).mul(scaleFactor) // .div(resFactor);
    const pxScale = ONE.div(4096).mul(scaleFactor).div(resFactor)
    const scalePxInverse = tileFraction.mul(scaleFactor).div(resFactor);

    const modBy = tileFraction;
    const scaleDiv = GROUND_TILES.add(2.2)
    const scaleTile = GROUND_TILES.mul(0.55)
    const posXLoc = positionLocal.x;
    const posZLoc = positionLocal.z;

    const txXy = vec2(posXLoc.div(scalePxInverse).mod(modBy).div(scaleDiv).add(pxScale), posZLoc.div(scalePxInverse).mod(modBy).div(scaleDiv)).div(scaleTile).add(pxScale);


    const terrainRGBA = surface.ground;

    const biomeRowIndex = floor(terrainRGBA.r.div(0.5)).mul(3);

    const civIndex = floor(terrainRGBA.b.mul(GROUND_TILES).mul(0.99));
    const civRowAdd = min(1, civIndex);

    const blockByCiv = ONE.sub(civRowAdd)

    const vegetationIndex = floor(terrainRGBA.g.mul(GROUND_TILES).mul(0.99)).mul(blockByCiv);
    const vegRowAdd = min(1, vegetationIndex);
    const blockByVeg = ONE.sub(vegRowAdd);

    const vNormal = surface.normal;
 //   const modulate = positionLocal.x.add(positionLocal.z.mul(0.8)).mul(0.05).sin().add(1).mul(0.02)
    const slope = min(0.99, max(0, ONE.sub(vNormal.y.pow(4)))) // .add(modulate)));

    const slopeIndex = floor(slope.mul(GROUND_TILES)).mul(blockByCiv).mul(blockByVeg);
    const offsetRow = biomeRowIndex.add(vegRowAdd).add(civRowAdd.mul(2));
    const offsetXSum = slopeIndex.add(civIndex).add(vegetationIndex);

    const uvOffsetted = vec2(txXy.x.add(offsetXSum.div(GROUND_TILES)), txXy.y.add(offsetRow.div(GROUND_TILES)));

    return uvOffsetted // .add(addUv) // globalUV // .mul(elevXYZA.x.div(244));
}

/**
 * TSL: what the terrain's fragment nodes read from the pages, each once, whatever number of textures and nodes use it:
 * { normal, ground (the ground map RGBA), height (m) }.
 */
function terrainSurface() {
    const local = worldToTerrainLocal(positionLocal.x, positionLocal.z).toVar();
    const page = pageReader(local.x, local.y, local.z);
    return {
        normal: terrainNormal(page, datasetInfoAt(local.z).x.mul(NORMAL_SHIFT_SAMPLES)).toVar(),
        ground: page.ground().toVar(),
        height: page.heightAt(float(0), float(0))
    };
}

/** TSL: from three heights e metres around the fragment. */
function terrainNormal(page, e) {
    const h0 = page.heightAt(e, e).mul(NORMAL_HEIGHT_SCALE);
    const h1 = page.heightAt(e.negate(), e).mul(NORMAL_HEIGHT_SCALE);
    const h2 = page.heightAt(e, e.negate()).mul(NORMAL_HEIGHT_SCALE);

    const point0 = vec3(e, h0, e);
    const point1 = vec3(e.negate(), h1, e);
    const point2 = vec3(e, h2, e.negate());

    const tangent = point2.sub(point0);
    const biTangent = point1.sub(point0);
    return tangent.cross(biTangent).normalize();
}

export {
    encodedHeight,
    terrainSurface,
    customTerrainUv,
    customOceanUv,
    terrainGroundAtNode,
    terrainHeightAtNode
}
