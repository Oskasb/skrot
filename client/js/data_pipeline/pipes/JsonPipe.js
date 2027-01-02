"use strict";
import { DataWorker } from '../DataWorker.js';
import { ENUMS} from "../../application/ENUMS.js";
import { assemblePayload, directEntryRefs, entryUrl, isContentEnvelope } from "../ContentEnvelope.js";
import { contentStore } from "../ContentStore.js";
import { beginLoad, currentScope, runInScope } from "../../application/load/LoadTracker.js";

// Each document is handed on in a task of its own, as when it comes over the network: a whole scenario from the store in
// one go would be one long frame.
const tasks = [];
const channel = new MessageChannel();
channel.port1.onmessage = () => tasks.shift()();
const nextTask = () => new Promise((resolve) => { tasks.push(resolve); channel.port2.postMessage(null); });

class JsonPipe {

    constructor(pipeReadyCB, pipelineMessageCB) {
        this.dataWorker = new DataWorker(ENUMS.Worker.JSON_PIPE, pipeReadyCB, pipelineMessageCB);
    }

		pollDelay = 0.2;
		pollCountdown = this.pollDelay;
		loadedData = {};
		lastPolledIndex = 0;
		pollIndex = [];
		pollCallbacks = {};
		errorCallback = function() {};

		options = {
			"polling":{
				"enabled":false,
				"frequency":5
			}
		};

    resetPollState() {
        this.loadedData = {};
        this.lastPolledIndex = 0;
	}

		registerPollCallback = function(url, onUpdateCallback) {
            this.pollCallbacks[url] = onUpdateCallback;
            this.pollIndex.push(url);
		};

        pollUrl = function(url) {
            if (!this.pollCallbacks[url]) return;
            if (this.pollIndex.indexOf(url) === -1) {
                this.pollIndex.push(url);
            }
        };

    pruneUrlsExceptFor(urls) {
        let keepCalls = []
        this.pollIndex.length = 0;
        /*    /**/
                for (let i =0; i < urls.length; i++) {
                    let url ='client/json'+urls[i];

                    if (typeof(this.pollCallbacks[url])) {
                        keepCalls.push([url,this.pollCallbacks[url]])
                    }
                }

                this.pollCallbacks = {};
                for (let i = 0; i < keepCalls.length; i++) {
                    this.pollCallbacks[keepCalls[i][0]] = keepCalls[i][1];
                }

        for (let i = 0; i < urls.length; i++) {
            this.pollIndex.push('client/json'+urls[i]);
        }
    }

        removeUrlPoll = function(url) {
            if (this.pollIndex.indexOf(url) !== -1) {
                this.pollIndex.splice(pollIndex.indexOf(url));
            }
        };

		storeConfig(url, config, success) {
			this.loadedData[url] = config;
			success(url, config);
		};

		// --- Content documents with entry documents (see ContentEnvelope.js) ---------------------
		// A loaded document's list entries are separate files. They are fetched (next to the parent, by the
		// parent's URL), cached, and inlined before game code sees the payload. When an entry file changes,
		// refreshEntry() reassembles every document that uses it and calls its update callback again.

		rawDocuments = {};  // root url -> the document as loaded
		entryCache = {};    // entry id -> entry document
		entryRoots = {};    // entry id -> { root url: true }

		fetchEntryDocument(url, id) {
			const file = beginLoad('json', id);
			const loaded = contentStore.knows(url) ? contentStore.text(url) : fetch(this.dataWorker.resolveUrl(url), { cache: 'no-store' }).then(function(res) {
				if (!res.ok) throw new Error('Entry document ' + url + ': HTTP ' + res.status);
				return res.text();
			});
			return loaded.then(function(text) {
				const doc = JSON.parse(text);
				file.complete(null, text.length);
				return doc;
			}).catch(function(error) {
				file.fail(error);
				throw error;
			});
		};

		loadEntryDocuments(envelope, url, rootUrl) {
			const _this = this;
			const scope = currentScope(); // gone in the promises
			return Promise.all(directEntryRefs(envelope).map(function(id) {
				const childUrl = entryUrl(url, id);
				(_this.entryRoots[id] = _this.entryRoots[id] || {})[rootUrl] = true;
				const cached = _this.entryCache[id];
				const ready = cached ? Promise.resolve(cached) : _this.fetchEntryDocument(childUrl, id).then(function(doc) {
					_this.entryCache[id] = doc;
					return doc;
				});
				return ready.then(function(doc) {
					return runInScope(scope, function() { return _this.loadEntryDocuments(doc, childUrl, rootUrl); });
				});
			}));
		};

		assembleDocument(url, envelope) {
			const _this = this;
			this.rawDocuments[url] = envelope;
			return this.loadEntryDocuments(envelope, url, url).then(function() {
				return assemblePayload(envelope, function(id) { return _this.entryCache[id]; });
			});
		};

		/** An entry file changed: reload it and re-deliver every document that uses it. Returns false if unused. */
		refreshEntry(entryId) {
			const roots = this.entryRoots[entryId];
			if (!roots) return false;
			delete this.entryCache[entryId];
			const _this = this;
			Object.keys(roots).forEach(function(rootUrl) {
				const callback = _this.pollCallbacks[rootUrl];
				const envelope = _this.rawDocuments[rootUrl];
				if (!callback || !envelope) return;
				_this.assembleDocument(rootUrl, envelope).then(function(payload) {
					_this.storeConfig(rootUrl, payload, callback);
				}).catch(function(err) {
					_this.errorCallback("Json: ", err);
				});
			});
			return true;
		};

		/** Entry files changed: they are fetched again the next time. Returns the urls of the documents that use them. */
		forgetEntries(entryIds) {
			const urls = new Set();
			for (const id of entryIds) {
				delete this.entryCache[id];
				for (const rootUrl in this.entryRoots[id]) urls.add(rootUrl);
			}
			return [...urls];
		};

		loadJsonFromUrl(url, dataUpdated, fail) {
		    let _this = this;
			const scope = currentScope(); // gone when the worker answers

            let onLoaded = function(config, fileUrl) {
                _this.storeConfig(fileUrl, config, dataUpdated);
                _this.registerPollCallback(fileUrl, dataUpdated);
			};

            let onWorkerOk = function(resUrl, res) {
				// Every JSON load (initial, cache and polled reloads) passes here: hand game code the payload,
				// with entry documents inlined.
				if (isContentEnvelope(res) && directEntryRefs(res).length) {
					runInScope(scope, function() { return _this.assembleDocument(resUrl, res); }).then(function(payload) {
						onLoaded(payload, resUrl);
					}).catch(function(err) {
						fail("Assemble fail: " + resUrl + " " + err);
					});
				} else {
					onLoaded(assemblePayload(res), resUrl);
				}
			};

            let onWorkerFail = function(res) {
				fail("Worker fail: "+ res)
			};

			if (contentStore.knows(url)) {
				contentStore.text(url).then(function(text) {
					const doc = JSON.parse(text);
					return nextTask().then(() => doc);
				}).then((doc) => onWorkerOk(url, doc), (error) => onWorkerFail(url + ' ' + error.message));
			} else {
				this.dataWorker.fetchJsonData(url, onWorkerOk, onWorkerFail);
			}
		};

		saveJsonToUrl = function(json, url) {
            this.dataWorker.saveJsonData(json, url);
		};
		
		tickJsonPipe = function(tpf) {
			if (!this.options.polling.enabled) return;
            this.pollDelay = 1/this.options.polling.frequency;
            this.pollCountdown -= this.pollIndex.length*tpf/(this.pollIndex.length+1);
			if (this.pollCountdown < 0) {
                this.lastPolledIndex += 1;
				if (this.lastPolledIndex >= this.pollIndex.length) {
                    this.lastPolledIndex = 0;
				}
                let pollFail = (err) => {
                    this.errorCallback("Json: ", err);
				};
				this.loadJsonFromUrl(this.pollIndex[this.lastPolledIndex], this.pollCallbacks[this.pollIndex[this.lastPolledIndex]], pollFail, false);
                this.pollCountdown = this.pollDelay;
			}
		};

		setJsonPipeOpts = function(opts, pipelineErrorCb, ConfigCache) {
            this.options = opts;
            this.errorCallback = pipelineErrorCb;

            let statusUpdate = function(key, value) {
				if (value) {

				} else {

				}

                opts.polling.enabled = value;
			};
			ConfigCache.cacheCategoryKey('STATUS', "PIPELINE", statusUpdate)
		};


	}

export { JsonPipe }