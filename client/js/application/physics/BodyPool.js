
        
class BodyPool {
    constructor(shape, createFunc) {
            let physicsShape = shape;
            let pool = [];

            this.pool = pool;

            var addPatch = function() {
                return createFunc(physicsShape)
            };

            this.generatePatch = function() {
                pool.push(addPatch());
            };
        };

        push(patch) {

            return this.pool.push(patch);
        };

        pop() {
            if (!this.pool.length) {
                this.generatePatch();
            }
            return this.pool.pop()
        };


        shift() {
            if (!this.pool.length) {
                this.generatePatch();
            }
            return this.pool.shift()
        };

        getFromPool() {
            return this.shift()
        };

        returnToPool(body) {
            this.push(body)
        };

        wipePool() {
            this.pool = [];
        };

    }

/**
 * The pool a body belongs to. A pool's bodies share their mass and collision shape, so everything that decides those is
 * in the key: aircraft can have the same outer box and differ in weight and hulls.
 */
function bodyPoolKey(name, scaleKey, mass, convex, children) {
    return name + '_' + scaleKey + '_mass_' + (mass || 0) + (convex ? '_convex' : '') + (children ? '_' + JSON.stringify(children) : '');
}

export {BodyPool, bodyPoolKey}
