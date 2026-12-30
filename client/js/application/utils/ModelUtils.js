import {Vector3} from "../../../../libs/three/math/Vector3.js";
import {Object3D} from "../../../../libs/three/core/Object3D.js";
import {Box3} from "../../../../libs/three/math/Box3.js";
import * as SkeletonUtils from "../../../../libs/jsm/utils/SkeletonUtils.js";


let tempBox = new Box3();
let tempVec = new Vector3()
let tempVec2 = new Vector3()
let tempObj = new Object3D()
function inheritAsParent(childObj, parentObj) {
    childObj.position.multiply(parentObj.scale)
    childObj.quaternion.premultiply(parentObj.quaternion);
    childObj.position.applyQuaternion(parentObj.quaternion)

    childObj.position.add(parentObj.position);
    childObj.scale.x *= parentObj.scale.x;
    childObj.scale.y *= parentObj.scale.y;
    childObj.scale.z *= parentObj.scale.z;

}

function aaBoxTestVisibility(center, sizeX, sizeY, sizeZ) {
    tempBox.min.x = center.x - sizeX*0.5;
    tempBox.min.y = center.y;
    tempBox.min.z = center.z - sizeZ*0.5;

    tempBox.max.x = center.x + sizeX*0.5;
    tempBox.max.y = center.y + sizeY;
    tempBox.max.z = center.z + sizeZ*0.5;

    return ThreeAPI.testBoxIsVisible(tempBox);
}


function borrowBox() {
    return tempBox;
}

function  getObj3dScaleKey(obj3d, scaleConf) {
    return '_scale_'+obj3d.scale.x*scaleConf[0]+'_'+obj3d.scale.y*scaleConf[1]+'_'+obj3d.scale.z*scaleConf[2];
}


function getGroupMesh(children) {

    for (let j = 0; j < children.length; j++) {

        if (children[j].type === 'Group') {
            return getGroupMesh(children[j]);
        }

        if (children[j].type === 'SkinnedMesh') {
        //    console.log("Use the SkinnedMesh", children[j]);
            return children[j];
        }

        if (children[j].type === 'Mesh') {
        //    console.log("Use the SkinnedMesh", children[j]);
            return children[j];
        }

        if (children[j].children.length) {
            return getGroupMesh(children[j].children);
        }
    }
}


export {
    getGroupMesh,
    getObj3dScaleKey,
    borrowBox,
    aaBoxTestVisibility,
    inheritAsParent
}