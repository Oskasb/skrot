// Terrain bodies: a static heightfield each. Which ones exist when: 3d/three/terrain/TerrainPhysics.js.

import {getPhysicsWorldConfig} from "./PhysicsConfig.js";
import {COLLISION_GROUPS, TERRAIN_DROP} from "./AmmoConstants.js";
import {createTerrainShape, releaseTerrainShape} from "./AmmoShapes.js";
import {Ammo} from "./AmmoAux.js";

const worldCfg = getPhysicsWorldConfig();

function createPhysicalTerrain(world, data, totalSize, posx, posz, minHeight, maxHeight, maxProp, shapeKey) {

   //     console.log("createPhysicalTerrain", totalSize, posx, posz, minHeight, maxHeight);



    let heightDiff = maxHeight-minHeight;
    let heightScale = heightDiff/100
    let margin = worldCfg.terrain.margin // * heightScale;

    let restitution =  worldCfg.terrain.restitution;
    let damping     =  worldCfg.terrain.damping;
    let friction    =  worldCfg.terrain.friction;

        console.log("Ground minY maxY: ", minHeight, maxHeight)

    // Margin not accounted for by raycasts... need to make two layers to work?
    let groundMass = 0;
    let groundShape = createTerrainShape( data, totalSize, maxHeight, minHeight, margin, shapeKey);

    let groundTransform = new Ammo.btTransform();
    groundTransform.setIdentity();
    // Shifts the terrain, since bullet re-centers it on its bounding box.
    let posY = minHeight*2 + heightDiff*0.5;
    groundTransform.setOrigin( new Ammo.btVector3(posx, posY-margin-TERRAIN_DROP ,posz) );

    let groundLocalInertia = new Ammo.btVector3( 0, 0, 0 );
    let groundMotionState = new Ammo.btDefaultMotionState( groundTransform );


    let rbInfo = new Ammo.btRigidBodyConstructionInfo( groundMass, groundMotionState, groundShape, groundLocalInertia )
    rbInfo.set_m_linearSleepingThreshold(0);
    rbInfo.set_m_angularSleepingThreshold(0);

    let groundBody = new Ammo.btRigidBody(rbInfo);
    groundBody.setWorldTransform(groundTransform);
    groundBody.setRestitution(restitution);
    groundBody.setFriction(friction);
    groundBody.setDamping(damping, damping);
    const {TERRAIN, STATIC, ALL} = COLLISION_GROUPS;
    world.addRigidBody( groundBody, TERRAIN, ALL ^ STATIC ^ TERRAIN );

    return groundBody;
}

/** Remove a terrain body made by createPhysicalTerrain; releaseShape: also free its heightfield shape (last user). */
function removePhysicalTerrain(world, body, shapeKey, releaseShape) {
    world.removeRigidBody(body);
    const motionState = body.getMotionState();
    Ammo.destroy(body);
    if (motionState) Ammo.destroy(motionState);
    if (releaseShape) {
        releaseTerrainShape(shapeKey);
    }
}

export {createPhysicalTerrain, removePhysicalTerrain}
