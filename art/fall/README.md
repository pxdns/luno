# The falling film

An 11.5 second upright film: a laptop falls out of the sky with all its tabs behind it, lands on a rooftop on the
drop of the song, the tabs fly back into the screen on the beat, and luno's home page is left. Everything is made
in Blender 5.3; nothing in it was filmed.

## How it was edited

Four recordings of the real program. A script (`making_of.py`) presses the buttons. The first part runs at twice its speed. They have no sound.

| Part | What happens |
| --- | --- |
| [1-the-landing-scene.mp4](making-of/1-the-landing-scene.mp4) | The landing, through the camera and from outside, and what the dust is |
| [2-the-cut.mp4](making-of/2-the-cut.mp4) | The six shots go in one after the other, on the marks of the song |
| [3-light-and-colour.mp4](making-of/3-light-and-colour.mp4) | The way through the white of the cloud, the flash of the landing, the colours |
| [4-the-sounds.mp4](making-of/4-the-sounds.mp4) | The sound effects, and the whole film |

## Open it in your own editor

`timeline` has the six shots (1080 × 1920, colours and flashes included), the sound effects and the cut:

- **DaVinci Resolve**: File > Import > Timeline, then `fall.otio` or `fall.fcpxml`
- **After Effects**: File > Scripts > Run Script File, then `fall.jsx`

These files were checked for mistakes, but nobody has opened them in Resolve or After Effects yet.

## The song

It was cut to "STRUCT (Slowed)" by UdieNnx. The song is not in this repository, because only its owners may give it
away. Start it at 1:16.97 and the drop falls on the landing. For Instagram or TikTok, add it from the app's own music library.

## Make it again

`ASSETS` is a folder of your choice.

1. `python3 fetch.py ASSETS/polyhaven` gets the sky, the concrete and the things on the roof.
2. `blender -b --python clouds.py -- ASSETS/clouds 1024 28 1,2,3,4,5,6` makes the clouds.
3. Put pictures of luno's window in `ASSETS/pages`, 16:10 (`../advert/real_sites.py` takes such pictures). `fall.py` names
   the ones it wants in `PAGES`, and also `s01.png` (on the screen), `newtab.png` (the home page) and `mark.png` (the logo).
4. `ASSETS=... SKYRES=16k blender -b --python studio.py -- PICTURES 2160 3840 4 roof,jet,close,down,land,home` makes the
   345 pictures. In 4K that took about five hours on four processor cores. `360 640 8` is a quick look.
5. `python3 sounds.py KIT sounds.wav`, where KIT is the unpacked npm package `sfx-brain-kit` 1.0.1.
6. `blender -b --factory-startup --python edit.py -- PICTURES 2160 3840 none sounds.wav film.mp4` puts it together.

## Credits

- Song (not included): "STRUCT (Slowed)" by UdieNnx
- Sound effects: SFX Kit by Wyzowl, CC0
- Sky `sunset_jhbcentral`, concrete `dirty_concrete`, `cracked_concrete` and `concrete_wall_008`, models
  `exterior_aircon_unit` and `modular_industrial_pipes_01`: [Poly Haven](https://polyhaven.com), CC0
- The tabs show real web pages: Spotify, YouTube, Wikipedia, GitHub and others. Those companies and projects did not
  make, pay for or approve the film or luno.
- The film itself: see [TRADEMARKS.md](../../TRADEMARKS.md)
