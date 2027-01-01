// What an area can be: the kind of a site (world:Site `category`) and of a piece of terrain (world:TerrainAreas `type`).
// The names are the groups SiteCategory and TerrainAreaType of data/json/enums/enums_master.json. line: the colour the
// terrain tool draws it with (LineRenderSystem.js).

const SITE_CATEGORIES = {
    city:     {label: 'City',     line: 'PURPLE'},
    village:  {label: 'Village',  line: 'PINK'},
    airport:  {label: 'Airport',  line: 'CYAN'},
    compound: {label: 'Compound', line: 'ORANGE'},
    harbour:  {label: 'Harbour',  line: 'AQUA'},
    bridge:   {label: 'Bridge',   line: 'GREY'},
    landmark: {label: 'Landmark', line: 'WHITE'},
    other:    {label: 'Other',    line: 'WHITE'}
};

const TERRAIN_AREA_TYPES = {
    forest:    {label: 'Forest',    line: 'GREEN'},
    fields:    {label: 'Fields',    line: 'PEA'},
    grassland: {label: 'Grassland', line: 'PEA'},
    hills:     {label: 'Hills',     line: 'ORANGE'},
    mountains: {label: 'Mountains', line: 'GREY'},
    cliffs:    {label: 'Cliffs',    line: 'RED'},
    beach:     {label: 'Beach',     line: 'WHITE'},
    reef: {label: 'Coral reef', line: 'AQUA'},
    wetland:   {label: 'Wetland',   line: 'AQUA'}
};

/** The entry of an area's type, whichever kind it is. */
function areaType(kind, type) {
    return (kind === 'site' ? SITE_CATEGORIES : TERRAIN_AREA_TYPES)[type] || {label: type || 'No type', line: 'WHITE'};
}

export { SITE_CATEGORIES, TERRAIN_AREA_TYPES, areaType };
