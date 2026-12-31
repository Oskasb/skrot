class KeyState {
    constructor(key) {
        this.key = key
        this.press = false;
        this.updateFrame = 0
        this.pressFrame = -Infinity;
    }

    updateKeyState(press, frame) {
        if (press && !this.press) this.pressFrame = frame;
        this.press = press;
        this.updateFrame = frame;
    }

    // The game reads the keys once per frame: a tap that is over before the next frame still counts as pressed in it.
    pressed(frame) {
        return this.press || frame <= this.pressFrame + 1;
    }

}

export {KeyState}