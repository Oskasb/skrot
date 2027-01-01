import {ThreeModel} from './ThreeModel.js';
import {ThreeRig} from './ThreeRig.js';
import {ThreeMaterial} from './ThreeMaterial.js';
import {ThreeTexture} from './ThreeTexture.js';
import {ThreeModelSettings} from './ThreeModelSettings.js';
import {ThreeModelFile} from './ThreeModelFile.js';
import {ThreeMaterialSettings} from './ThreeMaterialSettings.js';
import {ThreeTextureSettings} from './ThreeTextureSettings.js';
import {ThreeImage} from './ThreeImage.js';
import {LoadSequencer} from "./LoadSequencer.js";
import {pipelineAPI} from "../../../application/utils/DataUtils.js";


class AssetLoader {
    constructor() {

        this.loadSequencer = new LoadSequencer();
        this.assetMap = {
            MODELS_:            ThreeModel,
            RIGS_:              ThreeRig,
            MATERIALS_:         ThreeMaterial,
            TEXTURES_:          ThreeTexture,
            MODEL_SETTINGS_:    ThreeModelSettings,
            MATERIAL_SETTINGS_: ThreeMaterialSettings,
            TEXTURE_SETTINGS_:  ThreeTextureSettings,
            FILES_GLB_:         ThreeModelFile,
            FILES_IMAGES_:      ThreeImage
        };

        this.assets = {};

        };

        buildAssetMapConfig(configs) {
            let assets = configs['ASSETS'];
            assets.CONFIGS = {};
            for (let key in this.assetMap) {
                let str = ""+key;
                str = str.slice(0, -1);
                let map = assets[str];

                for (let i = 0; i < map.length; i++) {
                    let entry = map[i];
                    let cfgId = str+"_"+entry.id;
                    assets.CONFIGS[cfgId] = entry.config;
                }

            //    for (let cfg in map) {

             //   }
            }

        }

        initAssetConfigs = function() {

            let loadList = function(src, data) {
                this.loadAssetConfigs(data);
            }.bind(this);

            pipelineAPI.cacheCategoryKey('ASSETS', 'LOAD', loadList);
        };

        loadAssetConfigs = function(assets) {

            let assetData = function(src, data) {

                for (let i = 0; i < data.length; i++) {
                    this.setAssetConfig(src, data[i].id, data[i]);
                }

            }.bind(this);

            for (let i = 0; i < assets.length; i++) {
                pipelineAPI.cacheCategoryKey('ASSETS', assets[i], assetData);
            }

        };

        setAssetConfig = function(assetType, assetId, data) {
            pipelineAPI.setCategoryKeyValue('CONFIGS', assetType+'_'+assetId, data);
        };

        getAsset(assetKey) {
            return this.assets[assetKey]
        }

        loadAsset = function(assetType, assetId, callback) {

            let loadSequencer = this.loadSequencer;
            let assetMap = this.assetMap;
            let assets = this.assets;

            let initLoadAsset = function(assetType, assetId, lcallback) {
                let assetKey = assetType+assetId;
                let cachedAsset = pipelineAPI.readCachedConfigKey('ASSET', assetKey);
                if (cachedAsset === assetKey) {
                    loadSequencer.sequenceAssetLoad(assets, assetMap, assetType, assetId, lcallback);
                } else {
                    lcallback(cachedAsset);
                }
            };

            initLoadAsset(assetType, assetId, callback)
        };
    }

export { AssetLoader };