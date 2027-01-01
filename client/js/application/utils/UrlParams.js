// Switches in the page's address: ?dev=true

const paramsMap = {};

if (typeof (window) !== 'undefined') {
    const queryString = window.location.search;
    const urlParams = new URLSearchParams(queryString);

    const entries = urlParams.entries();


    for (const entry of entries) {
        if (entry[1] === 'true') {
            paramsMap[entry[0]] = true;
        } else {
            paramsMap[entry[0]] = entry[1];
        }
    }
    console.log("urlParams:", paramsMap);
}

/** Whether the address has <param>=true. */
function getUrlParam(param) {
    return paramsMap[param] === true;
}

function isDev() {
    return getUrlParam('dev');
}

export {getUrlParam, isDev}
