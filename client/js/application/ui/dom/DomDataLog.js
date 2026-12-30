"use strict";


define([
        'evt',
        'PipelineAPI',
        'ui/dom/DomElement'
    ],
    function(
        evt,
        PipelineAPI,
        DomElement
    ) {

        // Legacy AMD module (not loaded by the ES client). The log channel colours it used are in the LogChannels doc
        // (data/json/ui/config/ui_log_channels.json), read through logChannels() in ui/config/UiConfig.js.


        var DomDataLog = function(domElem, logData) {
            this.addDataField(domElem, logData);

            this.active = false;


        };

        DomDataLog.prototype.addDataField = function(domElem, logData) {

            var logElem = new DomElement(domElem.element, logData.style);

            var texts = [];

            var text = ''

            var renderTexts = function() {

                text = '';

                for (var i = 0; i < texts.length; i++) {
                    text += texts[i]+'\n';
                    logElem.setText(text)
                }
                if (texts.length > logData.entry_count) {
                    texts.shift();
                }
            };


            var logMessage = function(msg, color) {
                texts.push("<span style='color:"+color+"'>"+ msg +"</span>");
                renderTexts(texts)
            };
            
            
            var callback = function(e) {
                if (logData.channels.indexOf(evt.args(e).channel) != -1) {
        //            logMessage(evt.args(e)[logData.argument], logChannels().channels[evt.args(e).channel]);
                } else {
        //            console.log("Not logging", evt.args(e).channel, evt.args(e)[logData.argument])
                }
            };

            if (this.active) return;
         //   evt.on(evt.list()[logData.eventId], callback)
            this.active = true;
        };
        
        return DomDataLog;

    });


