import {jsonAsset} from "../../application/utils/AssetUtils.js";
import {poolFetch} from "../../application/utils/PoolUtils.js";
import {currentScope, runInScope} from "../../application/load/LoadTracker.js";

class PieceHardpoint {
    constructor(pointName, controllablePiece) {
        this.id = pointName;
        const attachments = [];
        let retries = 0;
        let loadScope = null;  // the piece is not loaded before its weapon hangs on the point
        let release = null;

        function waitOver() {
            if (release) release();
            release = null;
        }

        // The asset instance and its point lists load asynchronously after the piece: wait for the point to exist
        // (getDynamicPoint gives null until then), and give up with a warning if it never shows up.
        function retryLater(json, what) {
            retries++;
            if (retries === 1) {
                loadScope = currentScope();
                release = loadScope ? loadScope.hold(`hardpoint ${pointName}`) : null;
            }
            if (retries > 30) {
                waitOver();
                console.warn(`Hardpoint ${pointName}: ${what} after ${retries - 1} s; attachment not set up`, controllablePiece);
                return;
            }
            setTimeout(function() {
                runInScope(loadScope, () => setJson(json));
            }, 1000)
        }

        function setJson(json) {
            if (!controllablePiece.assetInstance) {
                retryLater(json, 'no asset instance');
                return;
            }
            let point = controllablePiece.getDynamicPoint(pointName);
            if (!point) {
                retryLater(json, 'no dynamic point with this id');
                return;
            }
            retries = 0;
            while (attachments.length) {
                let attachment = attachments.pop();
                point.call.removePointStateChangeCallback(attachment.call.onAttachmentStateChange);
            }

            for (let i = 0; i < json['attachments'].length; i++) {
                let attach = json['attachments'][i]['attach'];
                let opts = json['attachments'][i]['options'];
                let attachment = poolFetch(attach);
                // The piece is passed too, for attachments that need it (missiles: their rack and launch velocity).
                attachment.call.applyHardpointOptions(point, opts, controllablePiece);
                point.call.addPointStateChangeCallback(attachment.call.onAttachmentStateChange);
                attachments.push(attachment);
            }
            waitOver();
        }

        function setHardpointAttachment(fileName) {
            jsonAsset(fileName, setJson);
        }

        this.call = {
            setHardpointAttachment:setHardpointAttachment,
            getAttachments:() => attachments
        }

    }


}

export { PieceHardpoint };