# Map data

`ne_110m_land.geojson`: the land outlines of the world at 1:110m, from Natural Earth (public domain, naturalearthdata.com).
Downloaded once from github.com/nvkelso/natural-earth-vector, folder `geojson`, commit ca96624a56bd078437bca8184e78163e5039ad19.
SHA-256 9e0729ee253ca7d7a5c4ae9395fb1902264c5377c52e224d13dd85010e2835d9. Land only: no country borders are used anywhere.
`globe.py` reads it to make `models/globe.glb`.
