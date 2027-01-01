import { ExpandingPool } from "./ExpandingPool.js";
import {VegetationPatch} from "../../3d/three/terrain/vegetation/VegetationPatch.js";
import {Plant} from "../../3d/three/terrain/vegetation/Plant.js";
import {GuiScreenSpaceText} from "../ui/gui/widgets/GuiScreenSpaceText.js";
import {SpatialTransition} from "./SpatialTransition.js";
import { WorldActorStatusUI } from "../ui/gui/systems/WorldActorStatusUI.js";
import {HtmlElement} from "../ui/dom/HtmlElement.js";
import {ScalarTransition} from "./ScalarTransition.js";
import {Vector3} from "../../../../libs/three/math/Vector3.js";
import {ModelAsset} from "../../3d/three/assets/ModelAsset.js";
import {ModelMaterial} from "../../3d/three/assets/ModelMaterial.js";
import {ModelGeometry} from "../../3d/three/assets/ModelGeometry.js";
import {AssetInstance} from "../../3d/three/assets/AssetInstance.js";
import {AssetTexture} from "../../3d/three/assets/AssetTexture.js";
import {ControllablePiece} from "../../game/pieces/ControllablePiece.js";
import {DomFlightstick} from "../ui/dom/ui/DomFlightstick.js";
import {DomThumbstick} from "../ui/dom/ui/DomThumbstick.js";
import {DomYawPedals} from "../ui/dom/ui/DomYawPedals.js";
import {DomSweep} from "../ui/dom/ui/DomSweep.js";
import {DomGear} from "../ui/dom/ui/DomGear.js";
import {DomHook} from "../ui/dom/ui/DomHook.js";
import {DomLandingAid} from "../ui/dom/ui/DomLandingAid.js";
import {DomPower} from "../ui/dom/ui/DomPower.js";
import {DomBrake} from "../ui/dom/ui/DomBrake.js";
import {DomTrim} from "../ui/dom/ui/DomTrim.js";
import {OceanSplash} from "../../3d/three/water/OceanSplash.js";
import {NodeParticleEmitter} from "../../3d/three/fx/NodeParticleEmitter.js";
import {NodeParticleSpawner} from "../../3d/three/fx/NodeParticleSpawner.js";
import {TerrainForestSection} from "../../game/world/woods/TerrainForestSection.js";
import {ForestTreeLodable} from "../../game/world/woods/ForestTreeLodable.js";
import {BatchInstance} from "../../3d/three/assets/BatchInstance.js";
import {BatchedPlant} from "../../game/world/plants/BatchedPlant.js";
import {DomControlButton} from "../ui/dom/ui/DomControlButton.js";
import {DomControlButtonRow} from "../ui/dom/ui/DomControlButtonRow.js";
import {WeaponCannon} from "../../game/pieces/weapons/WeaponCannon.js";
import {WeaponMissile} from "../../game/pieces/weapons/WeaponMissile.js";
import {ActiveBullet} from "../../game/pieces/weapons/ActiveBullet.js";
import {WorldEffect} from "../../3d/three/assets/WorldEffect.js";
import {GeometryInstance} from "../../3d/three/assets/GeometryInstance.js";
import {DomStatusFlight} from "../ui/dom/ui/DomStatusFlight.js";
import {BatchedShape} from "../../game/world/sites/BatchedShape.js";
import {SiteBuilding} from "../../game/world/sites/SiteBuilding.js";
import {BuildingStructure} from "../../game/world/sites/BuildingStructure.js";
import {StructureShape} from "../../game/world/sites/StructureShape.js";


let pools = {}
const poolOfClass = new Map();
let stats = {};

function initPools() {

    registerPools({
        VegetationPatch,
        Plant,
        Vector3,
        GuiScreenSpaceText,

        SpatialTransition,

        WorldActorStatusUI,
        HtmlElement,
        ScalarTransition,
        ModelAsset,
        ModelMaterial,
        ModelGeometry,
        AssetInstance,
        AssetTexture,
        ControllablePiece,
        DomFlightstick,
        DomThumbstick,
        DomStatusFlight,
        DomYawPedals,
        DomSweep,
        DomGear,
        DomHook,
        DomLandingAid,
        DomPower,
        DomBrake,
        DomTrim,
        OceanSplash,
        NodeParticleEmitter,
        NodeParticleSpawner,
        TerrainForestSection,
        ForestTreeLodable,
        BatchInstance,
        BatchedPlant,
        DomControlButton,
        DomControlButtonRow,
        WeaponCannon,
        WeaponMissile,
        ActiveBullet,
        WorldEffect,
        GeometryInstance,
        BatchedShape,
        SiteBuilding,
        BuildingStructure,
        StructureShape,
    });
}

/** classes: { name: class }, the name being what poolFetch is asked for. (A class's own name is shortened in the published code.) */
function registerPools(classes) {
    for (const dataKey in classes) {
        const DataObj = classes[dataKey];
        if (pools[dataKey]) continue;
        pools[dataKey] = new ExpandingPool(dataKey, (key, cb) => cb(new DataObj()));
        poolOfClass.set(DataObj, pools[dataKey]);
    }
}

let fetched = null;
let fetcher = function(entry) {
    fetched = entry;
}

function poolFetch(dataKey) {
   // if (!pools[dataKey])

    pools[dataKey].getFromExpandingPool(fetcher)
    let entry = fetched;
    fetched = null;
    if (!entry) {
        console.log("fetcher() is giving nothing... fix!")
    }
    entry.poolFetched = true;
    return entry;
}

function poolReturn(entry) {
    if (entry === null) {
        console.log("null entry returned to pool, assume double tap")
        return;
    }
    poolOfClass.get(entry.constructor).returnToExpandingPool(entry)
}

export {
    initPools,
    registerPools,
    poolFetch,
    poolReturn
}