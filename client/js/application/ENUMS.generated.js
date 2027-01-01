// Generated from data/json/enums/enums_master.json by tools/content/cli/generate-enums.mjs. Do not edit:
// change the master doc and run `npm run gen:enums`. ENUMS.js copies these groups into ENUMS.

export const InstanceStatus = Object.freeze({
    STATUS_THROTTLE: 'STATUS_THROTTLE',
    STATUS_BRAKE: 'STATUS_BRAKE',
    PARKING_BRAKE: 'PARKING_BRAKE',
    STATUS_MASS: 'STATUS_MASS',
    STEERING_YAW: 'STEERING_YAW',
    STATUS_PITCH_INPUT: 'STATUS_PITCH_INPUT',
    SUSP_COMP_WHEEL_0: 'SUSP_COMP_WHEEL_0',
    SUSP_COMP_WHEEL_1: 'SUSP_COMP_WHEEL_1',
    SUSP_COMP_WHEEL_2: 'SUSP_COMP_WHEEL_2',
    SUSP_COMP_WHEEL_3: 'SUSP_COMP_WHEEL_3',
    ROTATION_WHEEL_0: 'ROTATION_WHEEL_0',
    ROTATION_WHEEL_1: 'ROTATION_WHEEL_1',
    ROTATION_WHEEL_2: 'ROTATION_WHEEL_2',
    ROTATION_WHEEL_3: 'ROTATION_WHEEL_3',
    STEERING_WHEEL_0: 'STEERING_WHEEL_0',
    STEERING_WHEEL_1: 'STEERING_WHEEL_1',
    STEERING_WHEEL_2: 'STEERING_WHEEL_2',
    STEERING_WHEEL_3: 'STEERING_WHEEL_3',
    WEIGHT_ON_WHEELS: 'WEIGHT_ON_WHEELS',
    WEIGHT_ON_WATER: 'WEIGHT_ON_WATER',
    TAXI_SLOW: 'TAXI_SLOW',
    SPEED_AIR: 'SPEED_AIR',
    FLAP_ENGAGE: 'FLAP_ENGAGE',
    SLAT_ENGAGE: 'SLAT_ENGAGE',
    CANARD_ENGAGE: 'CANARD_ENGAGE',
    SWEEP_ENGAGE: 'SWEEP_ENGAGE',
    CAT_1_LAUNCH: 'CAT_1_LAUNCH',
    CAT_2_LAUNCH: 'CAT_2_LAUNCH',
    CAT_3_LAUNCH: 'CAT_3_LAUNCH',
    CAT_4_LAUNCH: 'CAT_4_LAUNCH',
    SHIELD_1: 'SHIELD_1',
    SHIELD_2: 'SHIELD_2',
    SHIELD_3: 'SHIELD_3',
    SHIELD_4: 'SHIELD_4',
    ELEVATOR_1: 'ELEVATOR_1',
    ELEVATOR_2: 'ELEVATOR_2',
    ELEVATOR_3: 'ELEVATOR_3',
    ELEVATOR_4: 'ELEVATOR_4',
    DOOR_1: 'DOOR_1',
    DOOR_2: 'DOOR_2',
    DOOR_3: 'DOOR_3',
    DOOR_4: 'DOOR_4',
    FORCE_G: 'FORCE_G',
    RADAR_SPIN: 'RADAR_SPIN'
});

export const ControllableStatus = Object.freeze({
    CONTROLLABLE_ID: 'CONTROLLABLE_ID',
    STATUS_AOA_Y: 'STATUS_AOA_Y',
    STATUS_AOA_X: 'STATUS_AOA_X',
    STATUS_PITCH: 'STATUS_PITCH',
    STATUS_ROLL: 'STATUS_ROLL',
    STATUS_YAW: 'STATUS_YAW',
    STATUS_ANGLE_PITCH: 'STATUS_ANGLE_PITCH',
    STATUS_ANGLE_ROLL: 'STATUS_ANGLE_ROLL',
    STATUS_ANGLE_YAW: 'STATUS_ANGLE_YAW',
    STATUS_ANGLE_NORTH: 'STATUS_ANGLE_NORTH',
    STATUS_ANGLE_EAST: 'STATUS_ANGLE_EAST',
    STATUS_ANGLE_SOUTH: 'STATUS_ANGLE_SOUTH',
    STATUS_ANGLE_WEST: 'STATUS_ANGLE_WEST',
    STATUS_CLIMB_RATE: 'STATUS_CLIMB_RATE',
    STATUS_TORQUE_PITCH: 'STATUS_TORQUE_PITCH',
    STATUS_TORQUE_YAW: 'STATUS_TORQUE_YAW',
    STATUS_PITCH_RATE: 'STATUS_PITCH_RATE',
    STATUS_ELEVATION: 'STATUS_ELEVATION',
    STATUS_CLIMB_0: 'STATUS_CLIMB_0',
    STATUS_CLIMB_1: 'STATUS_CLIMB_1',
    STATUS_CLIMB_2: 'STATUS_CLIMB_2',
    STATUS_CLIMB_3: 'STATUS_CLIMB_3',
    STATUS_CLIMB_4: 'STATUS_CLIMB_4',
    STATUS_FORWARD: 'STATUS_FORWARD',
    STATUS_SPEED: 'STATUS_SPEED',
    SPEED_MACH: 'SPEED_MACH',
    STATUS_FORCE_G: 'STATUS_FORCE_G',
    STATUS_CAN_EXIT: 'STATUS_CAN_EXIT'
});

export const PointStatus = Object.freeze({
    FORCE_X: 'FORCE_X',
    FORCE_Y: 'FORCE_Y',
    FORCE_Z: 'FORCE_Z'
});

export const JointCall = Object.freeze({
    applyBoneScale: 'applyBoneScale',
    applyBoneRotation: 'applyBoneRotation',
    setBoneRotation: 'setBoneRotation',
    setBonePosition: 'setBonePosition'
});

export const LightTextureValue = Object.freeze({
    pitch: 'pitch',
    roll: 'roll',
    heading: 'heading',
    altitude: 'altitude',
    speed: 'speed',
    climb: 'climb',
    aoa: 'aoa'
});

export const LightTextureInstrument = Object.freeze({
    digits: 'digits',
    ruler: 'ruler',
    tape: 'tape',
    ladder: 'ladder',
    rose: 'rose'
});

export const WeaponClass = Object.freeze({
    WeaponCannon: 'WeaponCannon',
    WeaponMissile: 'WeaponMissile'
});

export const RoadSurfaceType = Object.freeze({
    runway: 'runway',
    apron: 'apron'
});

export const SiteCategory = Object.freeze({
    city: 'city',
    village: 'village',
    airport: 'airport',
    compound: 'compound',
    harbour: 'harbour',
    bridge: 'bridge',
    landmark: 'landmark',
    other: 'other'
});

export const TerrainAreaType = Object.freeze({
    forest: 'forest',
    fields: 'fields',
    grassland: 'grassland',
    hills: 'hills',
    mountains: 'mountains',
    cliffs: 'cliffs',
    beach: 'beach',
    reef: 'reef',
    wetland: 'wetland'
});

export const ModuleApplyState = Object.freeze({
    applyForce: 'applyForce',
    applyModuleTargetState: 'applyModuleTargetState',
    applyRotationX: 'applyRotationX',
    applyRotationY: 'applyRotationY',
    cameraMode: 'cameraMode',
    effectEmitter: 'effectEmitter',
    flightComputerMasterSystem: 'flightComputerMasterSystem',
    lightMasterSystem: 'lightMasterSystem',
    limitByTargetControlState: 'limitByTargetControlState',
    limitByTargetModuleState: 'limitByTargetModuleState',
    linkControlTargetStates: 'linkControlTargetStates',
    rotateShape: 'rotateShape',
    trimControl: 'trimControl'
});

export const ParticleGeometryType = Object.freeze({
    Sprite: 'Sprite',
    Quad: 'Quad'
});

export const GENERATED_ENUMS = Object.freeze({InstanceStatus, ControllableStatus, PointStatus, JointCall, LightTextureValue, LightTextureInstrument, WeaponClass, RoadSurfaceType, SiteCategory, TerrainAreaType, ModuleApplyState, ParticleGeometryType});
