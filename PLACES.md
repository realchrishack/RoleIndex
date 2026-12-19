# Place names and coordinates

The offline index uses [U.S. Census Bureau, 2026 U.S. Gazetteer Files, Places](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.2026.html), retrieved December 18, 2026.

The index combines 32,363 places in the 50 states, the District of Columbia and Puerto Rico. These include incorporated places and census-designated places. It does not cover every neighborhood or local nickname. Different places can have the same name within one state.

The Census Bureau supplies a representative point for each place. The app uses those points to estimate straight-line distances. Actual work locations, driving routes and commute times may differ, especially in large or irregularly shaped cities.

## How the index was made

The source files are in the [2026 Gazetteer directory](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2026_Gazetteer/). Each state file follows the naming convention `2026_gaz_place_SS.txt`, where `SS` is the two-digit state or territory code. The app uses the following fields.

| CSV column | Census field | Change |
| --- | --- | --- |
| city | NAME | Common place-type suffixes and trailing balance designations removed for searching |
| state | USPS | Preserved two-letter abbreviation |
| lat | INTPTLAT | Representative latitude in decimal degrees |
| lon | INTPTLONG | Representative longitude in decimal degrees |

The geographic data come from the Census Bureau. The search logic, distance estimates and job results are produced by Live Job Scan.
