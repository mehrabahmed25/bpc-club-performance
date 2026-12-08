"""
BPC matchday walkout - Blender scene builder (Blender 4.2 or newer, free from blender.org)

Builds a photoreal version of the site's walkout: home dressing room -> players' tunnel ->
floodlit stadium, all branded Brahmanbaria Pes Club, with the camera animated along the same path.

HOW TO RUN (once Blender is installed):
  1. Put this file and the club crest (icon-512.png from the site's /icons folder) in one folder.
  2. Open a terminal in that folder and run:
        blender -b -P bpc_walkout.py -- --render
     (Windows: "C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe" -b -P bpc_walkout.py -- --render)
  3. Frames are written to ./frames/0001.jpg ... Zip the folder and send it to Claude.

  Options:
     --preview   quick low-quality test: 960x540, every 8th frame only
     --cycles    use Cycles (more realistic light, much slower) instead of EEVEE
     --open      build the scene and stop, so you can look around in Blender first:
                 blender -P bpc_walkout.py -- --open
  Optional: put the top-14 names in names.txt (one per line); otherwise November 2026 is used.
"""
import bpy, math, os, sys, random

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
HERE = os.path.dirname(os.path.abspath(__file__))
PREVIEW, CYCLES, RENDER = "--preview" in ARGS, "--cycles" in ARGS, "--render" in ARGS or "--preview" in ARGS
random.seed(7)

NAMES = ["Zisun Khan", "Mehrab Ahmed Apu", "Moyaz", "Hamim", "Polok", "Noyon", "Sourav",
         "Emran", "Sany", "Musadur", "Diganta", "Jamil", "Rakib", "Tanvir"]
names_file = os.path.join(HERE, "names.txt")
if os.path.exists(names_file):
    got = [l.strip() for l in open(names_file, encoding="utf-8") if l.strip()]
    NAMES = (got + NAMES)[:14]
CREST = os.path.join(HERE, "icon-512.png")
NAVY, NAVY2, GOLD, WHITE = (0.026, 0.06, 0.16, 1), (0.008, 0.02, 0.06, 1), (0.92, 0.47, 0.045, 1), (0.9, 0.9, 0.88, 1)

# ---------------------------------------------------------------- reset
bpy.ops.wm.read_factory_settings(use_empty=True)
scn = bpy.context.scene
scn.unit_settings.system = "METRIC"

def mat(name, color, rough=0.6, metal=0.0, emit=None, strength=0.0, alpha=1.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = color
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = emit
        b.inputs["Emission Strength"].default_value = strength
    if alpha < 1:
        b.inputs["Alpha"].default_value = alpha
        m.blend_method = "BLEND" if hasattr(m, "blend_method") else None
    return m

def img_mat(name, path, rough=0.6, emit=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes["Principled BSDF"]
    t = nt.nodes.new("ShaderNodeTexImage"); t.image = bpy.data.images.load(path)
    nt.links.new(t.outputs["Color"], b.inputs["Base Color"])
    nt.links.new(t.outputs["Alpha"], b.inputs["Alpha"])
    b.inputs["Roughness"].default_value = rough
    if emit:
        nt.links.new(t.outputs["Color"], b.inputs["Emission Color"]); b.inputs["Emission Strength"].default_value = emit
    return m

def box(name, size, loc, material, rot=(0, 0, 0), bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object; o.name = name; o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        mod = o.modifiers.new("bevel", "BEVEL"); mod.width = bevel; mod.segments = 3
    o.data.materials.append(material); return o

def plane(name, w, h, loc, rot, material):
    bpy.ops.mesh.primitive_plane_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object; o.name = name; o.scale = (w, h, 1)
    bpy.ops.object.transform_apply(scale=True)
    o.data.materials.append(material); return o

def text(name, body, size, loc, rot, material, extrude=0.01, align="CENTER"):
    bpy.ops.object.text_add(location=loc, rotation=rot)
    o = bpy.context.object; o.name = name; o.data.body = body
    o.data.size = size; o.data.extrude = extrude; o.data.align_x = align; o.data.align_y = "CENTER"
    o.data.materials.append(material); return o

def crest(name, d, loc, rot):
    if os.path.exists(CREST):
        o = plane(name, d, d, loc, rot, img_mat(name + "_m", CREST, 0.4, emit=0.6))
        o.active_material.blend_method = "CLIP" if hasattr(o.active_material, "blend_method") else None
        return o
    return text(name, "BPC", d * 0.45, loc, rot, mat(name + "_g", GOLD, 0.3, 0.8))

R90 = math.radians(90)
M_NAVY = mat("navy", NAVY, 0.55); M_NAVY2 = mat("navy_dark", NAVY2, 0.7)
M_GOLD = mat("gold", GOLD, 0.3, 0.9); M_GOLD_GLOW = mat("gold_glow", GOLD, 0.4, 0, GOLD, 6)
M_WHITE_GLOW = mat("panel_glow", WHITE, 0.4, 0, (1, 0.97, 0.9, 1), 25)
M_WALNUT = mat("walnut", (0.12, 0.055, 0.025, 1), 0.32); M_WALNUT_D = mat("walnut_dark", (0.04, 0.02, 0.01, 1), 0.5)
M_CARPET = mat("carpet", (0.02, 0.05, 0.16, 1), 0.95); M_CEIL = mat("ceiling", (0.8, 0.78, 0.72, 1), 0.85)
M_CONC = mat("concrete", (0.05, 0.06, 0.09, 1), 0.9); M_FLOOR = mat("tunnel_floor", (0.02, 0.025, 0.05, 1), 0.12)
M_CUSH = mat("cushion", NAVY, 0.85); M_RED = mat("seat_red", (0.4, 0.03, 0.04, 1), 0.5)
M_GRASS = mat("grass", (0.03, 0.2, 0.05, 1), 0.85)
M_LINE = mat("line", WHITE, 0.7); M_SEAT = mat("seat", (0.03, 0.07, 0.25, 1), 0.5); M_SEAT_G = mat("seat_gold", GOLD, 0.45)

# ---------------------------------------------------------------- pitch (long axis = Y in Blender)
PL, PW = 52.5, 34
plane("pitch", 80, 120, (0, 0, 0), (0, 0, 0), M_GRASS)
for i in range(20):  # mowing stripes
    if i % 2: plane(f"stripe{i}", 80, 6, (0, -60 + 3 + i * 6, 0.002), (0, 0, 0), mat(f"str{i}", (0.035, 0.24, 0.06, 1), 0.8))
def line(x0, y0, x1, y1, w=0.12):
    L = math.hypot(x1 - x0, y1 - y0); plane("line", L, w, ((x0 + x1) / 2, (y0 + y1) / 2, 0.005), (0, 0, math.atan2(y1 - y0, x1 - x0)), M_LINE)
for (a, b, c, d) in [(-PW, -PL, PW, -PL), (-PW, PL, PW, PL), (-PW, -PL, -PW, PL), (PW, -PL, PW, PL), (-PW, 0, PW, 0)]: line(a, b, c, d)
for s in (1, -1):
    for (w, dpt) in [(20.16, 16.5), (9.16, 5.5)]:
        line(-w, s * PL, -w, s * (PL - dpt)); line(w, s * PL, w, s * (PL - dpt)); line(-w, s * (PL - dpt), w, s * (PL - dpt))
bpy.ops.mesh.primitive_torus_add(major_radius=9.15, minor_radius=0.06, location=(0, 0, 0.005)); bpy.context.object.scale.z = 0.02; bpy.context.object.data.materials.append(M_LINE)
for s in (1, -1):  # goals
    for x in (-3.66, 3.66): box("post", (0.12, 0.12, 2.44), (x, s * PL, 1.22), M_LINE)
    box("bar", (7.44, 0.12, 0.12), (0, s * PL, 2.44), M_LINE)

# ---------------------------------------------------------------- stands with lettered seats
def stand(side):
    # side: E (+x), W (-x), N (-y), S (+y). Seats spell the club name in gold.
    long = side in "EW"; length = 120 if long else 80
    word = {"E": "BRAHMANBARIA PES CLUB", "W": "B P C", "N": "BPC", "S": "BPC"}[side]
    for t in range(3):
        d0, y0 = t * 9, 2 + t * 7.5
        cx = (40 + d0 + 4.5)
        ang = math.atan2(7.5, 9)
        if side == "E": loc, rot = (cx, 0, y0 + 3.75), (0, -ang, 0)
        elif side == "W": loc, rot = (-cx, 0, y0 + 3.75), (0, ang, 0)
        elif side == "N": loc, rot = (0, -(58 + d0 + 4.5), y0 + 3.75), (-ang, 0, 0)
        else: loc, rot = (0, 58 + d0 + 4.5, y0 + 3.75), (ang, 0, 0)
        w, h = (11.7, length) if long else (length, 11.7)
        o = plane(f"tier_{side}{t}", w, h, loc, rot, M_SEAT)
        # crowd: a particle system of small boxes on each tier
        bpy.ops.mesh.primitive_cube_add(size=1); fan = bpy.context.object; fan.name = "fan"; fan.scale = (0.45, 0.3, 0.8)
        fan.data.materials.append(mat("fan", random.choice([GOLD, NAVY, WHITE, (0.1, 0.25, 0.7, 1)]), 0.8)); fan.hide_render = True; fan.hide_viewport = True
        ps = o.modifiers.new("crowd", "PARTICLE_SYSTEM").particle_system
        ps.settings.type = "HAIR"; ps.settings.count = 900 if PREVIEW else 2600; ps.settings.render_type = "OBJECT"
        ps.settings.instance_object = fan; ps.settings.particle_size = 1; ps.settings.use_rotations = True
        ps.settings.hair_length = 1
    # name in gold letters laid on the middle tier
    if side == "E": loc, rot = (54.5 - 0.3, 0, 13.3), (R90 - math.atan2(7.5, 9) + math.radians(0), 0, R90)
    elif side == "W": loc, rot = (-54.5 + 0.3, 0, 13.3), (R90 - math.atan2(7.5, 9), 0, -R90)
    elif side == "N": loc, rot = (0, -71.5 + 0.3, 13.3), (R90 - math.atan2(7.5, 9), 0, 0)
    else: loc, rot = (0, 71.5 - 0.3, 13.3), (R90 - math.atan2(7.5, 9), 0, math.pi)
    text(f"seatword_{side}", word, 9 if long else 10, loc, rot, M_SEAT_G, 0.05)
    # roof with a light strip on its front edge
    if long:
        s = 1 if side == "E" else -1
        box(f"roof_{side}", (24, length, 0.4), (s * 55, 0, 31), mat("roof", (0.5, 0.55, 0.65, 1), 0.3, 0.6))
        box(f"roofedge_{side}", (0.3, length, 0.25), (s * 43.2, 0, 30.7), M_WHITE_GLOW)
        box(f"backwall_{side}", (0.5, length, 31), (s * 67, 0, 15.5), M_CONC)
    else:
        s = 1 if side == "S" else -1
        box(f"roof_{side}", (length, 24, 0.4), (0, s * 73, 31), mat("roof2", (0.5, 0.55, 0.65, 1), 0.3, 0.6))
        box(f"roofedge_{side}", (length, 0.3, 0.25), (0, s * 61.2, 30.7), M_WHITE_GLOW)
        box(f"backwall_{side}", (length, 0.5, 31), (0, s * 85, 15.5), M_CONC)
for sd in "EWNS": stand(sd)
for a in (-1, 1):
    for b in (-1, 1): box("corner", (27, 27, 26), (a * 53.5, b * 71.5, 13), M_CONC)
text("facade", "BRAHMANBARIA PES CLUB", 5, (0, -85.4, 18), (R90, 0, math.pi), mat("facade_glow", GOLD, 0.4, 0, (1, 0.75, 0.3, 1), 12), 0.2)
crest("facade_crest", 7, (-36, -85.5, 18), (R90, 0, math.pi))
# big screen
box("screen_frame", (27, 0.8, 11), (0, 84, 36), M_NAVY2)
text("screen", "BPC", 6, (0, 83.5, 36), (R90, 0, math.pi), mat("screen_glow", GOLD, 0.4, 0, (1, 0.8, 0.4, 1), 8), 0.02)
# LED boards round the pitch
M_LED = mat("led", NAVY, 0.4, 0, (0.1, 0.3, 1, 1), 4)
for (x, y, w, d) in [(37, 0, 0.25, 110), (-37, 32, 0.25, 46), (-37, -32, 0.25, 46), (0, 56, 72, 0.25), (0, -56, 72, 0.25)]:
    box("led", (w, d, 0.9), (x, y, 0.45), M_LED)
for (x, y) in [(37 - 0.2, -30), (37 - 0.2, 0), (37 - 0.2, 30)]:
    text("ledtxt", "BRAHMANBARIA PES CLUB", 0.6, (x, y, 0.45), (R90, 0, R90), mat("ledtxt", GOLD, 0.4, 0, GOLD, 10))
# floodlights: masts, glowing heads and strong area lights
for (x, y) in [(58, 76), (-58, 76), (58, -76), (-58, -76)]:
    box("mast", (1.2, 1.2, 54), (x, y, 27), mat("mast", (0.1, 0.12, 0.18, 1), 0.4, 0.8))
    head = box("head", (11, 0.6, 6), (x, y, 55), M_WHITE_GLOW)
    head.rotation_euler = (math.radians(-35), 0, math.atan2(-y, -x) - R90)
    bpy.ops.object.light_add(type="AREA", location=(x * 0.97, y * 0.97, 54))
    L = bpy.context.object; L.data.energy = 1.4e6; L.data.size = 10; L.data.color = (1, 0.96, 0.88)
    c = L.constraints.new("TRACK_TO"); tgt = bpy.data.objects.new("lt", None); tgt.location = (x * 0.1, y * 0.2, 0); scn.collection.objects.link(tgt); c.target = tgt

# ---------------------------------------------------------------- players' tunnel (under the west stand, along +x)
TX0, TX1, TW, TH = -95, -38, 2.6, 3.2
TL = TX1 - TX0
for s in (-1, 1):
    box("tunnel_wall", (TL, 0.2, TH), ((TX0 + TX1) / 2, s * (TW + 0.1), TH / 2), M_NAVY)
    box("tunnel_stripe", (TL, 0.02, 0.06), ((TX0 + TX1) / 2, s * (TW - 0.01), 1.1), M_GOLD_GLOW)
    for k in range(5):
        x = TX0 + 6 + k * 11
        text("tunnel_name", "BRAHMANBARIA PES CLUB" if k % 2 == 0 else "BPC", 0.38 if k % 2 == 0 else 0.7,
             (x, s * (TW - 0.02), 2.2), (R90, 0, 0 if s > 0 else math.pi), mat("white", WHITE, 0.5), 0.01)
        crest("tunnel_crest", 0.9, (x + 5.5, s * (TW - 0.02), 2.2), (R90, 0, 0 if s > 0 else math.pi))
box("tunnel_floor", (TL, TW * 2, 0.1), ((TX0 + TX1) / 2, 0, -0.05), M_FLOOR)
box("tunnel_line", (TL, 0.16, 0.01), ((TX0 + TX1) / 2, 0, 0.005), M_GOLD_GLOW)
box("tunnel_ceiling", (TL, TW * 2 + 0.4, 0.2), ((TX0 + TX1) / 2, 0, TH + 0.1), M_NAVY2)
for k in range(10):
    box("tunnel_light", (1.6, 1.0, 0.04), (TX0 + 3 + k * 6, 0, TH - 0.02), M_WHITE_GLOW)
box("sign", (0.1, 4.4, 0.8), (-41, 0, 2.78), M_NAVY2)
text("sign_text", "THIS IS BPC", 0.5, (-41.06, 0, 2.78), (R90, 0, -R90), mat("sign_glow", WHITE, 0.4, 0, (1, 1, 1, 1), 6), 0.01)
box("canopy", (0.6, 6.2, 1.5), (-38.2, 0, 3.95), M_NAVY)
text("canopy_text", "BRAHMANBARIA PES CLUB", 0.42, (-37.88, 0, 3.95), (R90, 0, R90), M_GOLD, 0.01)
for s in (-1, 1):  # dugouts
    box("dugout_roof", (2.6, 8, 0.12), (-38.2, s * 13, 2.3), mat("glass", (0.6, 0.75, 1, 1), 0.05, 0, None, 0, 0.3))
    for i in range(8): box("dugout_seat", (0.5, 0.5, 0.5), (-38.8, s * 13 - 3.5 + i, 0.45), M_RED, bevel=0.05)

# ---------------------------------------------------------------- dressing room
RX0, RX1, RZ, RH = -113, -95, 7, 3.6
RL = RX1 - RX0
box("room_floor", (RL, RZ * 2, 0.1), ((RX0 + RX1) / 2, 0, -0.05), M_CARPET)
crest("floor_crest", 6, ((RX0 + RX1) / 2, 0, 0.01), (0, 0, 0))
box("room_ceiling", (RL, RZ * 2, 0.1), ((RX0 + RX1) / 2, 0, RH + 0.05), M_CEIL)
box("back_wall", (0.2, RZ * 2, RH), (RX0 - 0.1, 0, RH / 2), mat("cream", (0.75, 0.72, 0.66, 1), 0.7))
text("room_title", "BRAHMANBARIA PES CLUB  ·  HOME DRESSING ROOM", 0.22, (RX0 + 0.02, 0, 3.25), (R90, 0, -R90), M_NAVY, 0.005)
crest("room_crest", 2.2, (RX0 + 0.02, -3.8, 1.9), (R90, 0, -R90))
box("tactics_board", (0.05, 6, 2.0), (RX0 + 0.05, 2, 1.8), mat("whiteboard", (0.9, 0.9, 0.88, 1), 0.2))
text("tactics", "4-3-3  ·  PRESS HIGH", 0.24, (RX0 + 0.09, 2, 1.0), (R90, 0, -R90), M_NAVY, 0.005)
for s in (-1, 1):
    box("door_wall", (0.2, RZ - TW, RH), (RX1 + 0.1, s * (TW + (RZ - TW) / 2), RH / 2), M_NAVY)
    box("side_wall", (RL, 0.2, RH), ((RX0 + RX1) / 2, s * (RZ + 0.1), RH / 2), M_WALNUT_D)
box("door_lintel", (0.2, TW * 2, RH - TH), (RX1 + 0.1, 0, (RH + TH) / 2), M_NAVY)
text("door_text", "TO THE PITCH", 0.3, (RX1 - 0.02, 0, 3.4), (R90, 0, R90), mat("white2", WHITE, 0.5), 0.005)
for k in range(4):
    for y in (-3.5, 0, 3.5):
        bpy.ops.mesh.primitive_cylinder_add(radius=0.32, depth=0.03, location=(RX0 + 2.5 + k * 4.5, y, RH - 0.01))
        bpy.context.object.data.materials.append(M_WHITE_GLOW)
for (x, y) in [(-109, 0), (-103, -3), (-99, 3)]:
    bpy.ops.object.light_add(type="AREA", location=(x, y, RH - 0.05)); l = bpy.context.object; l.data.energy = 220; l.data.size = 1.2; l.data.color = (1, 0.92, 0.8)
per, LW = 7, 2.1
gap = (RL - 1.2 - per * LW) / (per - 1)
SHIRT = [(-0.6, 0.58), (-0.2, 0.62), (0, 0.55), (0.2, 0.62), (0.6, 0.58), (0.5, 0.36), (0.3, 0.42), (0.3, -0.6), (-0.3, -0.6), (-0.3, 0.42), (-0.5, 0.36)]
for i, name in enumerate(NAMES):
    s = -1 if i < per else 1
    k = i % per
    x = RX0 + 0.6 + LW / 2 + k * (LW + gap)
    y = s * (RZ - 0.35)
    face = 0 if s < 0 else math.pi
    box("locker_back", (LW, 0.08, 2.7), (x, y + s * 0.3, 1.35), M_WALNUT_D)
    for d in (-1, 1): box("locker_side", (0.08, 0.7, 2.7), (x + d * LW / 2, y, 1.35), M_WALNUT)
    box("locker_top", (LW, 0.7, 0.08), (x, y, 2.7), M_WALNUT)
    box("locker_shelf", (LW, 0.6, 0.06), (x, y, 2.25), M_WALNUT)
    box("locker_drawer", (LW - 0.1, 0.62, 0.45), (x, y, 0.225), M_WALNUT, bevel=0.03)
    box("locker_cushion", (LW - 0.14, 0.5, 0.14), (x, y - s * 0.05, 0.52), M_CUSH, bevel=0.05)
    box("shelf_light", (LW - 0.2, 0.02, 0.03), (x, y - s * 0.28, 2.2), M_GOLD_GLOW)
    box("plate", (1.0, 0.02, 0.2), (x, y - s * 0.36, 2.48), mat("plate", (0.03, 0.02, 0.0, 1), 0.4, 0.4))
    text("plate_text", f"{i + 1}  {name.split()[0].upper()}", 0.11, (x, y - s * 0.375, 2.48), (R90, 0, face), M_GOLD_GLOW, 0.002)
    # the shirt: a solidified outline in club navy with name and number
    bpy.ops.mesh.primitive_plane_add(size=1, location=(x, y + s * 0.12, 1.45), rotation=(R90, 0, face))
    sh = bpy.context.object; sh.scale = (0.95, 1.18, 1); sh.data.materials.append(mat("shirt", NAVY, 0.8))
    sol = sh.modifiers.new("cloth", "SOLIDIFY"); sol.thickness = 0.03
    text("shirt_num", str(i + 1), 0.42, (x, y - s * 0.0, 1.38), (R90, 0, face), M_GOLD, 0.005)
    text("shirt_name", name.split()[0].upper(), 0.09, (x, y - s * 0.0, 1.78), (R90, 0, face), M_GOLD, 0.003)
for s in (-1, 1):
    box("bench", (RL - 1.4, 0.5, 0.08), ((RX0 + RX1) / 2, s * (RZ - 1.25), 0.48), M_WALNUT, bevel=0.02)

# ---------------------------------------------------------------- world, camera, render settings
world = bpy.data.worlds.new("night"); scn.world = world; world.use_nodes = True
bg = world.node_tree.nodes["Background"]; bg.inputs["Color"].default_value = (0.004, 0.008, 0.025, 1); bg.inputs["Strength"].default_value = 1
cam_data = bpy.data.cameras.new("cam"); cam_data.lens = 24
cam = bpy.data.objects.new("cam", cam_data); scn.collection.objects.link(cam); scn.camera = cam
target = bpy.data.objects.new("look", None); scn.collection.objects.link(target)
tc = cam.constraints.new("TRACK_TO"); tc.target = target; tc.track_axis = "TRACK_NEGATIVE_Z"; tc.up_axis = "UP_Y"
# same path as the website (website: x, y-up, z  ->  Blender: x, -z, y)
K = [(0, (-111, 1.65, 0.6), (-104, 1.35, -7)), (0.1, (-106, 1.65, 0.8), (-100, 1.4, -7)), (0.2, (-102.5, 1.65, -0.6), (-106, 1.35, 7)),
     (0.29, (-99, 1.7, 0), (-90, 1.6, 0)), (0.38, (-88, 1.72, 0), (-60, 1.8, 0)), (0.48, (-62, 1.72, 0.2), (-36, 1.9, 0)),
     (0.55, (-45, 1.75, 0), (0, 2.6, 0)), (0.62, (-30, 2.3, 0), (0, 4, 6)), (0.75, (-12, 12, -30), (0, 0, 8)),
     (0.88, (40, 50, -125), (0, 0, 0)), (1.0, (0, 88, -150), (0, 2, 6))]
FRAMES = 360  # 15 s at 24 fps
scn.frame_start, scn.frame_end = 1, FRAMES
for t, p, q in K:
    f = 1 + round(t * (FRAMES - 1))
    cam.location = (p[0], -p[2], p[1]); cam.keyframe_insert("location", frame=f)
    target.location = (q[0], -q[2], q[1]); target.keyframe_insert("location", frame=f)
scn.render.fps = 24
scn.render.resolution_x, scn.render.resolution_y = (960, 540) if PREVIEW else (1920, 1080)
scn.render.image_settings.file_format = "JPEG"; scn.render.image_settings.quality = 88
scn.render.filepath = os.path.join(HERE, "frames", "")
if PREVIEW: scn.frame_step = 8
scn.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scn.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
scn.view_settings.look = "None"
if CYCLES:
    scn.render.engine = "CYCLES"; scn.cycles.samples = 32 if PREVIEW else 128; scn.cycles.use_denoising = True
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences; prefs.get_devices()
        for kind in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
            try: prefs.compute_device_type = kind; break
            except TypeError: pass
        for d in prefs.devices: d.use = True
        scn.cycles.device = "GPU"
    except Exception: pass
else:
    scn.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE"
    ee = scn.eevee
    for attr, val in [("taa_render_samples", 32 if PREVIEW else 64), ("use_bloom", True), ("use_gtao", True), ("use_raytracing", True), ("use_shadows", True)]:
        if hasattr(ee, attr): setattr(ee, attr, val)
    # EEVEE Next does glow in the compositor: add a Glare node
    scn.use_nodes = True; nt = scn.node_tree
    rl = nt.nodes.get("Render Layers") or nt.nodes.new("CompositorNodeRLayers"); comp = nt.nodes.get("Composite") or nt.nodes.new("CompositorNodeComposite")
    g = nt.nodes.new("CompositorNodeGlare"); g.glare_type = "FOG_GLOW"; g.threshold = 1.0; g.size = 7
    nt.links.new(rl.outputs["Image"], g.inputs["Image"]); nt.links.new(g.outputs["Image"], comp.inputs["Image"])
scn.render.use_motion_blur = not PREVIEW

bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, "bpc_walkout.blend"))
if RENDER:
    os.makedirs(os.path.join(HERE, "frames"), exist_ok=True)
    bpy.ops.render.render(animation=True)
    print("\nDone. Frames are in", os.path.join(HERE, "frames"), "- zip that folder and send it to Claude.\n")
