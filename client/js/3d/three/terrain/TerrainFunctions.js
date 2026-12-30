import {Triangle, Vector3} from "../../../../../libs/three/Three.Core.js";
import {MATH} from "../../../application/MATH.js";
import {evt} from "../../../application/event/evt.js";
import {ENUMS} from "../../../application/ENUMS.js";

let  p1  = new Vector3();
let  p2  = new Vector3();
let  p3  = new Vector3();

let  p0  = {x:0, y:0, z:0};
let  triangle = new Triangle();

let points = [];

let calcVec1 = new Vector3();
let calcVec2 = new Vector3();
let scaleVec = new Vector3();
let physicsApi;
let iWeightCurve;
let jWeightCurve;

let  defaultoptions = {
    "type":"array",
    "state":true,
    "three_terrain":"plain_ground",
    "vegetation_system":"basic_grassland",
    "terrain_size":400,
    "terrain_segments":255,
    "invert_hill":false,
    "terrain_edge_size":100,
    "edge_easing":"clampSin",
    "max_height":15,
    "min_height":-4,
    "frequency":3,
    "steps":6
};




let clampSin = function() {
    return function(value) {
        return Math.sin(value*Math.PI*0.5)
    }
};


let setTri = function(tri, x, y, z) {
    tri.x = x;
    tri.y = y;
    tri.z = z;
}

let getTriangleAt = function(array1d, segments, x, y, terrainScale, terrainOrigin, groundData, unitScale) {

    let zScale = terrainScale.y;
    let zOffset = terrainOrigin.y;

    let  xc = Math.ceil(x);
    let  xf = Math.floor(x);
    let  yc = Math.ceil(y);
    let  yf = Math.floor(y);

    let  fracX = x - xf;
    let  fracY = y - yf;

    p1.x = xf;
    p1.y = yc;

    p1.z = getAt(array1d, segments, xf, yc, groundData)*zScale +zOffset;


    setTri(p1, xf, yc, getAt(array1d, segments,xf, yc, groundData)*zScale +zOffset);
    setTri(p2, xc, yf, getAt(array1d, segments,xc, yf, groundData)*zScale +zOffset);


    if (fracX < 1-fracY) {
        setTri(p3,xf,yf,getAt(array1d, segments,xf, yf, groundData)*zScale +zOffset);
    } else {
        setTri(p3, xc, yc, getAt(array1d, segments,xc, yc, groundData)*zScale +zOffset);
    }


    points[0] = p1;
    points[1] = p2;
    points[2] = p3;
    return points;
};

let getDisplacedHeight = function(array1d, segments, unitScale, x, z, htP, htN, normalStore, terrainScale, terrainOrigin, groundData) {
 //   console.log(groundData)
 //   let unitScale = groundData.unitScale;
    let  tx = displaceAxisDimensions(x, htN, htP, segments);
    let  tz = displaceAxisDimensions(z, htN, htP, segments);

    return getPreciseHeight(array1d, segments, unitScale, tx, tz, normalStore, htN, htP, terrainScale, terrainOrigin, groundData);

};

let getHeightAt = function(pos, array1d, unitScale, terrainSize, segments, normalStore, terrainScale, terrainOrigin, groundData) {

    let x = pos.x;
    let z = pos.z;

    let htP = segments * unitScale;
    let htN = 0;

    if (x < htN || z < htN || x > htP  || z > htP) {
    //    console.log("Terrain HEIGHT", pos.x, pos.z, htP, htN ,"Is Outside");
        if (normalStore) {
            normalStore.set(0, 1, 0)
        }
        return -200;
    }

    return getDisplacedHeight(array1d, segments, unitScale, x, z, htP, htN, normalStore, terrainScale, terrainOrigin, groundData);
};

// groundRatio: ground map texels per height texel along a side (4096 / 2048 = 2 for the current datasets).
let getGroundDataAt = function(pos, array1d, unitScale, terrainSize, segments, dataStore, groundRatio = 2) {
    let htP = segments * unitScale;
    let htN = 0;

    if (pos.x < htN || pos.z < htN || pos.x > htP  || pos.z > htP) {
    //    console.log("Terrain!", pos.x, pos.z, htP, htN ,"Is Outside WORKER");
    //    GuiAPI.printDebugText("Is Outside Terrain at "+pos.x < htN+" "+pos.z < htN)
        return false;
    }

    return getDisplacedGround(array1d, segments, pos.x, pos.z, htP, htN, dataStore, groundRatio);
}

let getRGBAAt = function(array1d, segments, x, y, dataStore) {

    let  yFactor = (y) * (segments+1);
    let  xFactor = x;

    let  idx = (yFactor + xFactor);

    ThreeAPI.tempVec3.x = x -segments*0.5;
    ThreeAPI.tempVec3.z = y -segments*0.5;

    ThreeAPI.tempVec3.y = array1d[idx * 4]/255 +0.02;

    dataStore.x = array1d[idx * 4] / 255;
    dataStore.y = array1d[idx * 4 + 1] / 255;
    dataStore.z = array1d[idx * 4 + 2] / 255;
    dataStore.w = array1d[idx * 4 + 3] / 255;
};

let getGroundTexel = function(array1d, segments, x, y, dataStore) {

   // let  xc = Math.ceil(x);
    let  xf = Math.floor(x);
    //let  yc = Math.ceil(y);
    let  yf = Math.floor(y);

    getRGBAAt(array1d, segments, xf, yf, dataStore);
    return dataStore;
};

let getDisplacedGround = function(array1d, segments, x, z, htP, htN, dataStore, groundRatio) {
    let  tx = displaceAxisDimensions(x*groundRatio, htN, htP, segments);
    let  tz = displaceAxisDimensions(z*groundRatio, htN, htP, segments);
    return getGroundTexel(array1d, segments, tx, tz, dataStore);
};



let centerRGBA = "rgba(0, 0, 215, 1)";
let edgeRGA = "rgba(0, 0, 0, 1)";
let fillRgba = [0, 0, 0, 0];
let updateRect = {
    minX:0,
    minY:0,
    maxX:0,
    maxY:0
}
let tempCanvas = document.createElement('canvas');
let tempCtx = tempCanvas.getContext('2d', { willReadFrequently:true})
// get a height at point from matrix
let displaceAxisDimensions = function(axPos, axMin, axMax, quadCount) {
    let  matrixPos = axPos-axMin;
    return quadCount*matrixPos/(axMax - axMin);
};


let returnToWorldDimensions = function(axPos, axMin, axMax, quadCount) {
    let  quadSize = (axMax-axMin) / quadCount;
    let  insidePos = axPos * quadSize;
    return axMin+insidePos;
};



// get the value at the precise integer (x, y) coordinates
let getAt = function(array1d, segments, x, y, groundData) {

    let  yFactor = (y) * (segments+1);
    let  xFactor = x;
    let  idx = (yFactor + xFactor);

    return array1d[idx];
};

// get the value at the precise integer (x, y) coordinates
let getPreciseHeight = function(array1d, segments, unitScale, x, z, normalStore, htN, htP, terrainScale, terrainOrigin, groundData) {

    let  tri = getTriangleAt(array1d, segments, x, z, terrainScale, terrainOrigin, groundData, unitScale);

    setTri(p0, x, z, 0);

    let  find = MATH.barycentricInterpolation(tri[0], tri[1], tri[2], p0);


    if (normalStore) {

        triangle.a.x =  returnToWorldDimensions(tri[0].x, htN, htP, segments);
        triangle.a.z =  returnToWorldDimensions(tri[0].y, htN, htP, segments);
        triangle.a.y =  tri[0].z;

        triangle.b.x =  returnToWorldDimensions(tri[1].x, htN, htP, segments);
        triangle.b.z =  returnToWorldDimensions(tri[1].y, htN, htP, segments);
        triangle.b.y =  tri[1].z;

        triangle.c.x =  returnToWorldDimensions(tri[2].x, htN, htP, segments);
        triangle.c.z =  returnToWorldDimensions(tri[2].y, htN, htP, segments);
        triangle.c.y =  tri[2].z;
/*
        if (triangle.a.equals(triangle.b)) {
            //    console.log("TrianglePoint is the same..., A & B");
            if (triangle.b.equals(triangle.c)) {
                //     console.log("TrianglePoint is the same..., B & C");

                //    if (triangle.a.equals(triangle.c)) {
                console.log("TrianglePoint is the same..., A, B & C", x, z);
                //    }
            }

        }
*/
        triangle.getNormal(normalStore);

        if (normalStore.y < 0) {
            normalStore.negate();
        }
/*
        evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, {pos:triangle.a, color:'GREEN', size:0.2});
        evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, {pos:triangle.b, color:'GREEN', size:0.2});
        evt.dispatch(ENUMS.Event.DEBUG_DRAW_CROSS, {pos:triangle.c, color:'GREEN', size:0.2});



        evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:triangle.a, to:triangle.b, color:'AQUA'});
        evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:triangle.b, to:triangle.c, color:'AQUA'});
        evt.dispatch(ENUMS.Event.DEBUG_DRAW_LINE, {from:triangle.c, to:triangle.a, color:'AQUA'});
    */
    }

    return find.z;
};


export {
    getHeightAt,
    getGroundDataAt
}