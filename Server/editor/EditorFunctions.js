// The open pages' web sockets.

const sockets = new Set();

function addSocket(webSocket) {
    sockets.add(webSocket);
    webSocket.on("close", () => sockets.delete(webSocket));
}

function sendToClients(msg) {
    for (const socket of sockets) {
        if (socket.readyState === socket.OPEN) socket.send(msg);
    }
}

function onMessage(message) {
    console.log(message + "\n\n");
}

export {
    addSocket,
    sendToClients,
    onMessage
}
