const trackBasemaps = {
    tracks: 'https://demotiles.maplibre.org/style.json',
    city: {
        version: 8,
        sources: {
            osm: {
                type: 'raster',
                tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
                tileSize: 256,
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors'
            }
        },
        layers: [
            { id: 'city-road-background', type: 'background', paint: { 'background-color': '#f5f7f8' } },
            {
                id: 'city-road-network', type: 'raster', source: 'osm',
                paint: {
                    'raster-opacity': .58,
                    'raster-saturation': -.82,
                    'raster-contrast': -.32,
                    'raster-brightness-max': .98
                }
            }
        ]
    }
};
