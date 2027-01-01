// The way of an aircraft the game flies: straight at each of its points in turn, in curves it could fly.

const TURN_RATE = 0.06;     // rad/s
const CLIMB_RATE = 0.08;    // the most it climbs or sinks, per metre ahead
const REACHED = 400;        // m from a point, or past it: on to the next
const BANK = 9;             // rad of bank for 1 rad/s of turn

class FlightRoute {
    /** @param {number[][]} points  @param {number} speed  m/s */
    constructor(points, speed) {
        this.points = points;
        this.speed = speed;
        this.next = 1;
        [this.x, this.y, this.z] = points[0];
        this.heading = this.courseTo(points[1]); // rad, 0 is +Z, as an object's rotation about Y
        this.climb = 0;     // m up per metre ahead
        this.bank = 0;      // rad, to the left
    }

    courseTo([x, , z]) {
        return Math.atan2(x - this.x, z - this.z);
    }

    step(seconds) {
        const point = this.points[this.next];
        let turn = 0;
        if (point) {
            const ahead = (point[0] - this.x) * Math.sin(this.heading) + (point[2] - this.z) * Math.cos(this.heading);
            const distance = Math.hypot(point[0] - this.x, point[2] - this.z);
            if (distance < REACHED || ahead < 0 && distance < REACHED * 10) {
                this.next++;
            } else {
                const off = this.courseTo(point) - this.heading;
                turn = clamp(Math.atan2(Math.sin(off), Math.cos(off)), TURN_RATE);
                this.climb += clamp(clamp((point[1] - this.y) / distance, CLIMB_RATE) - this.climb, 0.02 * seconds);
            }
        } else {
            this.climb -= clamp(this.climb, 0.02 * seconds);
        }
        this.bank += (turn * BANK - this.bank) * Math.min(1, seconds);
        this.heading += turn * seconds;
        this.x += Math.sin(this.heading) * this.speed * seconds;
        this.z += Math.cos(this.heading) * this.speed * seconds;
        this.y += this.climb * this.speed * seconds;
    }
}

function clamp(value, limit) {
    return Math.max(-limit, Math.min(limit, value));
}

export {FlightRoute};
