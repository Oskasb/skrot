// The classes that are pooled (application/utils/PoolUtils.js), by the name poolFetch is asked for. Every page that runs
// the engine calls initPools once before anything is fetched. Only the startup code may import this: it reaches everything.
import {VegetationPatch} from "../3d/three/terrain/vegetation/VegetationPatch.js";
import {Plant} from "../3d/three/terrain/vegetation/Plant.js";
import {SpatialTransition} from "../application/utils/SpatialTransition.js";
import {HtmlElement} from "../application/ui/dom/HtmlElement.js";
import {ScalarTransition} from "../application/utils/ScalarTransition.js";
import {Vector3} from "../../../libs/three/math/Vector3.js";
import {ModelAsset} from "../3d/three/assets/ModelAsset.js";
import {ModelMaterial} from "../3d/three/assets/ModelMaterial.js";
import {ModelGeometry} from "../3d/three/assets/ModelGeometry.js";
import {AssetInstance} from "../3d/three/assets/AssetInstance.js";
import {AssetTexture} from "../3d/three/assets/AssetTexture.js";
import {ControllablePiece} from "../game/pieces/ControllablePiece.js";
import {DomFlightstick} from "../application/ui/dom/ui/DomFlightstick.js";
import {DomThumbstick} from "../application/ui/dom/ui/DomThumbstick.js";
import {DomYawPedals} from "../application/ui/dom/ui/DomYawPedals.js";
import {DomSweep} from "../application/ui/dom/ui/DomSweep.js";
import {DomGear} from "../application/ui/dom/ui/DomGear.js";
import {DomHook} from "../application/ui/dom/ui/DomHook.js";
import {DomLandingAid} from "../application/ui/dom/ui/DomLandingAid.js";
import {DomPower} from "../application/ui/dom/ui/DomPower.js";
import {DomBrake} from "../application/ui/dom/ui/DomBrake.js";
import {DomTrim} from "../application/ui/dom/ui/DomTrim.js";
import {OceanSplash} from "../3d/three/water/OceanSplash.js";
import {NodeParticleEmitter} from "../3d/three/fx/NodeParticleEmitter.js";
import {NodeParticleSpawner} from "../3d/three/fx/NodeParticleSpawner.js";
import {TerrainForestSection} from "../game/world/woods/TerrainForestSection.js";
import {ForestTreeLodable} from "../game/world/woods/ForestTreeLodable.js";
import {BatchInstance} from "../3d/three/assets/BatchInstance.js";
import {BatchedPlant} from "../game/world/plants/BatchedPlant.js";
import {DomControlButton} from "../application/ui/dom/ui/DomControlButton.js";
import {DomControlButtonRow} from "../application/ui/dom/ui/DomControlButtonRow.js";
import {WeaponCannon} from "../game/pieces/weapons/WeaponCannon.js";
import {WeaponMissile} from "../game/pieces/weapons/WeaponMissile.js";
import {ActiveBullet} from "../game/pieces/weapons/ActiveBullet.js";
import {WorldEffect} from "../3d/three/assets/WorldEffect.js";
import {GeometryInstance} from "../3d/three/assets/GeometryInstance.js";
import {DomStatusFlight} from "../application/ui/dom/ui/DomStatusFlight.js";
import {BatchedShape} from "../game/world/sites/BatchedShape.js";
import {SiteBuilding} from "../game/world/sites/SiteBuilding.js";
import {BuildingStructure} from "../game/world/sites/BuildingStructure.js";
import {StructureShape} from "../game/world/sites/StructureShape.js";
import {registerPools} from "../application/utils/PoolUtils.js";

function initPools() {
    registerPools({
        VegetationPatch,
        Plant,
        Vector3,
        SpatialTransition,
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

export {initPools}
