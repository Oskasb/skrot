import {jsonAsset} from "../../application/utils/AssetUtils.js";
import {poolFetch} from "../../application/utils/PoolUtils.js";

class PieceHardpoint {
    constructor(pointName, controllablePiece) {
        this.id = pointName;
        const attachments = [];
        let retries = 0;

        // The asset instance and its point lists load asynchronously after the piece: wait for the point to exist
        // (getDynamicPoint gives null until then), and give up with a warning if it never shows up.
        function retryLater(json, what) {
            retries++;
            if (retries > 30) {
                console.warn(`Hardpoint ${pointName}: ${what} after ${retries - 1} s; attachment not set up`, controllablePiece);
                return;
            }
            setTimeout(function() {
                setJson(json);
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
        }

        function setHardpointAttachment(fileName) {
            jsonAsset(fileName, setJson);
        }

        this.call = {
            setHardpointAttachment:setHardpointAttachment
        }

    }


}

export { PieceHardpoint };