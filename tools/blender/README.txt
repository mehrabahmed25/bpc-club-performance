BPC walkout - Blender render kit (free)

1. Install Blender 4.2 or newer from https://www.blender.org/download/ (free).
2. Keep bpc_walkout.py and icon-512.png together in one folder.
3. Quick test (about 45 frames, small size):
     blender -b -P bpc_walkout.py -- --preview
   Full render (360 frames, 1920x1080, EEVEE):
     blender -b -P bpc_walkout.py -- --render
   More realistic light (Cycles, needs a good graphics card, much slower):
     blender -b -P bpc_walkout.py -- --render --cycles
   Just open the scene to look around:
     blender -P bpc_walkout.py -- --open
   On Windows use the full path, e.g.
     "C:\Program Files\Blender Foundation\Blender 4.2\blender.exe" -b -P bpc_walkout.py -- --preview
4. Frames appear in the "frames" folder. Zip it and send it back; it gets compressed into a
   small clip for the site (hosted on GitHub Pages, never Supabase).
Optional: names.txt with the month's top 14 players, one name per line.
