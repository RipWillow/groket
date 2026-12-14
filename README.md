# Groket

Groket is an **original** open-world city driving sandbox that runs in the browser with no download. It is not affiliated with or based on any other game franchise. All names, code and art are original, and every texture is generated procedurally at runtime.

**Play:** https://ripwillow.github.io/groket/

## Features
- Small procedural city: a 6x6 block grid with streets, lane markings, crosswalks, sidewalks, varied buildings with normal-mapped facades and emissive windows, parks, street lamps, trees and parked cars
- A large open field with instanced grass blades: wind gusts, per-blade color, height and lean variation, distance LOD, translucency, and trampling that leaves trails
- Traffic AI that follows the road grid, slows for obstacles and honks at you. Pedestrians walk the sidewalks and flee or get knocked over (no gore)
- Third-person character: walk, run, and enter or exit any car with E/F
- Arcade car physics with handbrake drifting, skid marks, and collisions with buildings and other cars
- A 1-5 star heat system that sends pursuing police cars, decays once you get away, and can end in getting busted
- Mission "Hot Parcel": pick up a package and deliver it across town against the clock
- HUD with a minimap, speedometer, waypoint arrow and stars. Touch joystick and buttons on mobile
- Sun with shadows, a procedural sky, time-of-day slider and day/night cycle, fog, ACES tone mapping, bloom at night, and GTAO ambient occlusion on High
- Quality presets (Low/Med/High) for grass density, shadow resolution, resolution and post effects

## Controls
WASD/arrows to move or drive · Shift to run · Space for the handbrake · E/F to enter or exit · mouse drag or Q/R to look around · V for camera distance · H for the horn · T toggles the day/night cycle · P/Esc to pause

## Tech
three.js (r187) and the source in `src/` are bundled with esbuild into a single `game.js`, so there are no CDN or network requests and it works offline. To rebuild: `npx esbuild src/main.js --bundle --minify --format=esm --outfile=game.js` (requires `npm i three@0.187.0 esbuild`).
