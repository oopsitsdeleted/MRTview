r"""
Generates detailed, smoothly rounded, miniature diecast-scale 3D glTF 2.0 (.glb)
models for all 5 Singapore MRT rolling stock types in `public/models/`, honoring
the user's custom color palette from `mrt model.blend` (read-only — NEVER modifies
the source `.blend` file!).

Used identically across ALL MRTview 3D engines:
  - Google Maps Photorealistic 3D (`Model3DElement` — Z-up ENU, +180° offset in TS)
  - MapLibre `Satellite AR`, `OneMap HD`, and `Vector AR` (Three.js 64-bit custom layer)

Usage:
  blender --background "d:\Blender Recources\Blender Saves\mrt model.blend" --python scripts/export-blender-trains.py
  (Also works standalone with `--background --python scripts/export-blender-trains.py`!)

Coordinate convention (Z-up, right-handed, `export_yup=False`):
  - Length (Y):  -10.80 m (front sculpted cab nose + coupler) -> +10.75 m (rear)
  - Width  (X):  -1.82 m (left) -> +1.82 m (right)  [3.64 m sleek rail gauge visual]
  - Height (Z):   0.00 m (wheel tread on rail) -> ~4.18 m (HVAC shroud crown)
  - Inter-car pleated rubber accordion gangway at +Y (and -Y on mid cars)
"""

import math
import os
import bmesh
import bpy
import mathutils

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "public", "models"))
os.makedirs(OUT_DIR, exist_ok=True)

# Clean old GLB versions so public/models stays tidy & cache-busted cleanly
for fname in os.listdir(OUT_DIR):
    if fname.endswith(".glb"):
        os.remove(os.path.join(OUT_DIR, fname))

# Carbody envelope (meters — tuned to match 22.3 m articulated car spacing with pleated gangways!)
CAR_LEN = 21.40
HALF_L = CAR_LEN * 0.5          # 10.70 m
HALF_W = 1.82                   # 3.64 m wide body
FLOOR_Z = 0.62                  # bottom of tumblehome skirt
ROOF_EAVE_Z = 3.28              # top of curved window cantrail
ROOF_CROWN_Z = 3.82             # barrel-arch roof peak


def read_blend_color(mat_name: str, fallback):
    """Non-destructively read a base color from the user's open `.blend` file if present."""
    mat = bpy.data.materials.get(mat_name)
    if mat and mat.node_tree:
        for node in mat.node_tree.nodes:
            if node.type == "BSDF_PRINCIPLED":
                c = node.inputs["Base Color"].default_value
                return (float(c[0]), float(c[1]), float(c[2]))
    return fallback


# Harvest signature colors from user's `mrt model.blend` (lifted subtly where needed for sunlit readability)
SRC_WHITE = (0.86, 0.88, 0.91)
SRC_R151_RED = read_blend_color("r151 red", (0.80, 0.025, 0.025))
SRC_R151_GREEN = read_blend_color("r151 green'", (0.06, 0.44, 0.08))
SRC_DTL_BLUE = read_blend_color("dark blue", (0.025, 0.08, 0.42))
SRC_DTL_CYAN = read_blend_color("cyan", (0.14, 0.48, 0.72))
SRC_CCL_AMBER = read_blend_color("yellow", (0.88, 0.38, 0.04))
SRC_NEL_PURPLE = read_blend_color("purple", (0.50, 0.09, 0.78))
SRC_TEL_BROWN = (0.26, 0.10, 0.038)  # warmed slightly from 0.141 so TEL brown reads richly in sunlight!


def make_pbr_mat(name: str, rgb, rough=0.38, metal=0.06, emit_scale=0.18, emit_rgb=None):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat.use_backface_culling = False
    rgba = (rgb[0], rgb[1], rgb[2], 1.0)
    mat.diffuse_color = rgba
    for node in mat.node_tree.nodes:
        if node.type == "BSDF_PRINCIPLED":
            node.inputs["Base Color"].default_value = rgba
            node.inputs["Metallic"].default_value = metal
            node.inputs["Roughness"].default_value = rough
            if "Specular IOR Level" in node.inputs:
                node.inputs["Specular IOR Level"].default_value = 0.55
            if "Emission Color" in node.inputs and "Emission Strength" in node.inputs:
                er = emit_rgb if emit_rgb is not None else rgb
                node.inputs["Emission Color"].default_value = (er[0], er[1], er[2], 1.0)
                node.inputs["Emission Strength"].default_value = emit_scale
    return mat


def create_material_bank(spec: dict):
    """Build a focused, crisp PBR material set for one trainset."""
    return {
        "body": make_pbr_mat(f"{spec['key']}_Body", spec["body_rgb"], rough=0.30, metal=0.05, emit_scale=0.18),
        "roof": make_pbr_mat(f"{spec['key']}_Roof", spec["roof_rgb"], rough=0.38, metal=0.14, emit_scale=0.22),
        "hvac": make_pbr_mat(f"{spec['key']}_Hvac", spec["hvac_rgb"], rough=0.36, metal=0.16, emit_scale=0.20),
        "hvac_grille": make_pbr_mat(f"{spec['key']}_Grille", (0.055, 0.062, 0.074), rough=0.72, metal=0.12, emit_scale=0.14),
        "trim": make_pbr_mat(f"{spec['key']}_Trim", (0.64, 0.68, 0.74), rough=0.28, metal=0.32, emit_scale=0.18),
        "mask": make_pbr_mat(f"{spec['key']}_Mask", (0.068, 0.076, 0.094), rough=0.26, metal=0.08, emit_scale=0.16),
        "glass": make_pbr_mat(f"{spec['key']}_Glass", (0.16, 0.36, 0.47), rough=0.11, metal=0.18, emit_scale=0.24),
        "windshield": make_pbr_mat(f"{spec['key']}_Windshield", (0.11, 0.27, 0.38), rough=0.09, metal=0.22, emit_scale=0.22),
        "stripe1": make_pbr_mat(f"{spec['key']}_Stripe1", spec["stripe1_rgb"], rough=0.32, metal=0.05, emit_scale=0.22),
        "stripe2": make_pbr_mat(f"{spec['key']}_Stripe2", spec["stripe2_rgb"], rough=0.32, metal=0.05, emit_scale=0.22),
        "door": make_pbr_mat(f"{spec['key']}_Door", spec["door_rgb"], rough=0.32, metal=0.10, emit_scale=0.18),
        "seam": make_pbr_mat(f"{spec['key']}_Seam", (0.04, 0.045, 0.055), rough=0.78, metal=0.04, emit_scale=0.12),
        "skirt": make_pbr_mat(f"{spec['key']}_Skirt", spec["skirt_rgb"], rough=0.52, metal=0.08, emit_scale=0.16),
        "bogie": make_pbr_mat(f"{spec['key']}_Bogie", (0.052, 0.058, 0.068), rough=0.68, metal=0.24, emit_scale=0.16),
        "wheel": make_pbr_mat(f"{spec['key']}_Wheel", (0.28, 0.31, 0.35), rough=0.36, metal=0.45, emit_scale=0.16),
        "gang_out": make_pbr_mat(f"{spec['key']}_GangOut", (0.072, 0.078, 0.090), rough=0.82, metal=0.02, emit_scale=0.16),
        "gang_in": make_pbr_mat(f"{spec['key']}_GangIn", (0.032, 0.036, 0.044), rough=0.90, metal=0.02, emit_scale=0.12),
        "headlight": make_pbr_mat(f"{spec['key']}_Headlight", (1.0, 0.94, 0.72), rough=0.12, metal=0.02, emit_scale=2.2, emit_rgb=(1.0, 0.92, 0.65)),
        "taillight": make_pbr_mat(f"{spec['key']}_Taillight", (0.96, 0.12, 0.10), rough=0.16, metal=0.02, emit_scale=1.6, emit_rgb=(1.0, 0.14, 0.10)),
        "led_amber": make_pbr_mat(f"{spec['key']}_LedAmber", (1.0, 0.64, 0.10), rough=0.18, metal=0.02, emit_scale=1.5, emit_rgb=(1.0, 0.62, 0.08)),
        "door_led": make_pbr_mat(f"{spec['key']}_DoorLed", (0.95, 0.25, 0.18), rough=0.22, metal=0.02, emit_scale=0.9),
        "panto": make_pbr_mat(f"{spec['key']}_Panto", (0.58, 0.62, 0.68), rough=0.30, metal=0.42, emit_scale=0.18),
        "insulator": make_pbr_mat(f"{spec['key']}_Insulator", (0.76, 0.74, 0.70), rough=0.35, metal=0.04, emit_scale=0.18),
    }


TRAIN_SPECS = [
    {
        "key": "r151",
        "label": "Alstom Movia R151 (NSL/EWL/CGL)",
        "cab_file": "mrt-r151-cab-v3.glb",
        "mid_file": "mrt-r151-mid-v3.glb",
        "cab_len_m": 23.83,                    # official LTA R151 Driving Trailer length (6-car = 138.86 m)
        "mid_len_m": 22.80,                    # official LTA R151 Motor car length
        "width_m": 3.20,                       # official Singapore MRT carbody width
        "height_m": 3.70,                      # official rail-to-HVAC crown height
        "doors_per_side": 4,
        "body_rgb": SRC_WHITE,
        "roof_rgb": (0.12, 0.135, 0.165),      # signature R151 sleek matte graphite-slate roof (readable in Google 3D!)
        "hvac_rgb": (0.56, 0.60, 0.66),        # crisp satin silver-grey HVAC pods so roof contours pop from chase cam!
        "stripe1_rgb": SRC_R151_GREEN,         # upper green NSL/EWL twin stripe
        "stripe2_rgb": SRC_R151_RED,           # lower crimson red twin stripe
        "door_rgb": (0.78, 0.81, 0.85),        # subtle brushed-white/silver door leaf contrast
        "skirt_rgb": (0.14, 0.16, 0.19),
        "lower_apron_style": "twin_stripe",    # white body + crisp twin colored stripes
        "hvac_count": 2,
        "nose_style": "r151",                  # angled white chin + sleek wraparound black visor + twin LED bars
        "nose_rake": 0.62,
        "nose_len": 2.05,
        "pantograph": False,
    },
    {
        "key": "c951",
        "label": "Bombardier MOVIA C951 (DTL)",
        "cab_file": "mrt-c951-cab-v3.glb",
        "mid_file": "mrt-c951-mid-v3.glb",
        "cab_len_m": 23.65,                    # official C951 DM length (3-car = 70.10 m)
        "mid_len_m": 22.80,                    # official C951 T length
        "width_m": 3.20,
        "height_m": 3.68,
        "doors_per_side": 4,
        "body_rgb": SRC_WHITE,
        "roof_rgb": (0.68, 0.71, 0.76),        # sleek light silver-white curved barrel roof
        "hvac_rgb": (0.50, 0.54, 0.60),        # contrasting satin steel-grey chamfered HVAC pods
        "stripe1_rgb": SRC_DTL_CYAN,           # bright cyan DTL upper stripe
        "stripe2_rgb": (0.025, 0.11, 0.48),    # royal Downtown Line dark blue lower stripe
        "door_rgb": (0.81, 0.84, 0.88),
        "skirt_rgb": (0.16, 0.18, 0.22),
        "lower_apron_style": "twin_stripe",
        "hvac_count": 3,                       # matches user's 3-pod C951 roof silhouette!
        "nose_style": "c951",                  # signature boomerang L-shaped warm LED headlights on white apron!
        "nose_rake": 0.46,
        "nose_len": 1.85,
        "pantograph": False,
    },
    {
        "key": "c851e_ccl",
        "label": "Alstom Metropolis C851E (CCL/CCE)",
        "cab_file": "mrt-c851e-ccl-cab-v3.glb",
        "mid_file": "mrt-c851e-ccl-mid-v3.glb",
        "cab_len_m": 23.65,                    # official C851E cab length (3-car = 70.10 m)
        "mid_len_m": 22.80,
        "width_m": 3.20,
        "height_m": 3.70,
        "doors_per_side": 4,
        "body_rgb": SRC_WHITE,
        "roof_rgb": (0.14, 0.155, 0.19),       # sleek Metropolis satin charcoal roof
        "hvac_rgb": (0.56, 0.60, 0.66),        # bright rounded silver HVAC shrouds
        "stripe1_rgb": SRC_WHITE,              # crisp white beltline pinstripe
        "stripe2_rgb": SRC_CCL_AMBER,          # bold SMRT Circle Line marigold-amber lower apron!
        "door_rgb": (0.14, 0.16, 0.19),        # dark glossy flush Metropolis door band
        "skirt_rgb": (0.13, 0.14, 0.17),
        "lower_apron_style": "solid_apron",    # solid marigold-amber lower body + thin white pinstripe!
        "hvac_count": 2,
        "nose_style": "metropolis",            # signature rounded aerodynamic bubble nose + swept blade LEDs
        "nose_rake": 0.72,
        "nose_len": 2.15,
        "pantograph": False,
    },
    {
        "key": "c851e_nel",
        "label": "Alstom Metropolis C851E (NEL)",
        "cab_file": "mrt-c851e-nel-cab-v3.glb",
        "mid_file": "mrt-c851e-nel-mid-v3.glb",
        "cab_len_m": 23.65,                    # official C851E cab length (6-car = 138.50 m)
        "mid_len_m": 22.80,
        "width_m": 3.20,
        "height_m": 3.70,
        "doors_per_side": 4,
        "body_rgb": SRC_WHITE,
        "roof_rgb": (0.14, 0.155, 0.19),       # sleek satin charcoal roof contrasting silver pantograph!
        "hvac_rgb": (0.56, 0.60, 0.66),
        "stripe1_rgb": (0.82, 0.08, 0.10),     # authentic SBS Transit thin red pinstripe above purple!
        "stripe2_rgb": SRC_NEL_PURPLE,         # iconic North East Line royal purple lower apron!
        "door_rgb": (0.14, 0.16, 0.19),
        "skirt_rgb": (0.13, 0.14, 0.17),
        "lower_apron_style": "solid_apron",
        "hvac_count": 2,
        "nose_style": "metropolis",
        "nose_rake": 0.72,
        "nose_len": 2.15,
        "pantograph": True,                    # authentic overhead catenary pantograph on NEL mid cars!
    },
    {
        "key": "t251",
        "label": "Kawasaki-CRRC CT251 (TEL)",
        "cab_file": "mrt-t251-cab-v3.glb",
        "mid_file": "mrt-t251-mid-v3.glb",
        "cab_len_m": 23.65,                    # official CT251 DM length (4-car = 92.90 m)
        "mid_len_m": 22.80,
        "width_m": 3.20,
        "height_m": 3.68,
        "doors_per_side": 5,                   # real-world CT251 hallmark: 5 double doors per side!
        "body_rgb": SRC_WHITE,
        "roof_rgb": (0.69, 0.71, 0.75),        # crisp bright silver-white curved roof
        "hvac_rgb": (0.50, 0.53, 0.58),
        "stripe1_rgb": (0.86, 0.56, 0.12),     # warm champagne-gold upper accent hairline
        "stripe2_rgb": SRC_TEL_BROWN,          # rich Thomson-East Coast Line saddle-brown stripe!
        "door_rgb": (0.81, 0.83, 0.87),
        "skirt_rgb": (0.15, 0.16, 0.19),
        "lower_apron_style": "twin_stripe",
        "hvac_count": 2,
        "nose_style": "ct251",                 # crisp rounded aerodynamic brow + sharp slanted LED headlights
        "nose_rake": 0.66,
        "nose_len": 2.00,
        "pantograph": False,
    },
]


# ---------------------------------------------------------------------------
# Curved Cross-Section Profile (half-side right: X >= 0; mirrored to full loop)
# Returns list of (x, z, band_name) from bottom center -> right side -> top center
# ---------------------------------------------------------------------------
def build_half_profile(lower_apron_style: str):
    """
    20-point smooth rounded loading-gauge half-profile giving authentic tumblehome
    underframe, gentle waist curve, slightly raked window band, rounded cantrail
    shoulder, and smooth barrel-arch roof crown.
    """
    w = HALF_W
    pts = [
        (0.00, FLOOR_Z, "skirt"),
        (w * 0.83, FLOOR_Z, "skirt"),
        (w * 0.93, 0.76, "skirt"),          # rounded lower tumblehome chamfer
        (w * 0.985, 0.96, "apron_low"),     # lower body band start
        (w * 1.00, 1.24, "apron_low"),      # wide waist lower
        (w * 1.00, 1.44, "apron_mid"),      # stripe2 / apron transition
        (w * 1.00, 1.60, "apron_top"),      # stripe1 band
        (w * 1.00, 1.78, "belt"),           # crisp beltline below windows
        (w * 0.992, 2.98, "window_band"),   # gloss-black continuous window ribbon
        (w * 0.975, 3.16, "header"),        # upper door/window header
    ]
    # Smooth 6-step quarter-ellipse cantrail + gentle barrel roof arch (3.16 -> 3.82 m)
    roof_steps = 6
    for i in range(1, roof_steps + 1):
        t = i / roof_steps
        ang = t * (math.pi * 0.5)
        # Superellipse-blended rounded shoulder -> gently domed flat-ish MRT roof
        rx = w * 0.975 * (math.cos(ang) ** 0.72)
        rz = 3.16 + (ROOF_CROWN_Z - 3.16) * (math.sin(ang) ** 0.62)
        if i == roof_steps:
            rx = 0.0
            rz = ROOF_CROWN_Z
        pts.append((rx, rz, "roof"))
    return pts


def build_closed_profile(lower_apron_style: str):
    """CCW closed loop around the cross-section when viewed from -Y looking toward +Y."""
    half = build_half_profile(lower_apron_style)
    # Right side bottom->top, then left side top->bottom (excluding duplicated center poles)
    loop = list(half)
    for x, z, band in reversed(half[1:-1]):
        loop.append((-x, z, band))
    return loop


def band_material_key_by_z(za: float, zb: float, style: str) -> str:
    """Assign authentic painted livery band symmetrically on BOTH left & right sides by mid-height Z."""
    zm = (za + zb) * 0.5
    if zm < 0.86:
        return "skirt"
    if zm >= 3.16:
        return "roof"
    if zm >= 1.78:
        return "mask"          # continuous gloss-black ribbon window surround (1.78 -> 3.16 m)
    if style == "solid_apron":
        if zm < 1.44:
            return "stripe2"   # bold marigold-amber (CCL) or royal purple (NEL) lower apron
        if zm < 1.62:
            return "body"      # crisp white divider band
        return "stripe1"       # thin white (CCL) or thin crimson-red (NEL) beltline pinstripe!
    else:
        # twin_stripe: R151 (white + red/green), C951 (white + blue/cyan), CT251 (white + brown/gold)
        if zm < 1.24:
            return "body"
        if zm < 1.44:
            return "stripe2"
        if zm < 1.60:
            return "stripe1"
        return "body"


def add_quad_face(bm, v0, v1, v2, v3, mat_idx: int, smooth: bool):
    try:
        f = bm.faces.new((v0, v1, v2, v3))
        f.material_index = mat_idx
        f.smooth = smooth
        return f
    except ValueError:
        return None


def add_box(bm, x0, x1, y0, y1, z0, z1, mat_idx: int, bevel=0.0, smooth=False):
    """Add an axis-aligned box, optionally chamfered/rounded along all 12 edges."""
    if bevel <= 0.0:
        vs = [
            bm.verts.new((x0, y0, z0)),
            bm.verts.new((x1, y0, z0)),
            bm.verts.new((x1, y1, z0)),
            bm.verts.new((x0, y1, z0)),
            bm.verts.new((x0, y0, z1)),
            bm.verts.new((x1, y0, z1)),
            bm.verts.new((x1, y1, z1)),
            bm.verts.new((x0, y1, z1)),
        ]
        for idx in (
            (0, 3, 2, 1),
            (4, 5, 6, 7),
            (0, 1, 5, 4),
            (2, 3, 7, 6),
            (0, 4, 7, 3),
            (1, 2, 6, 5),
        ):
            f = bm.faces.new([vs[i] for i in idx])
            f.material_index = mat_idx
            f.smooth = smooth
        return

    # Chamfered / beveled miniature box (2-segment smooth bevel for specular highlights!)
    dx = max(0.01, (x1 - x0) * 0.5)
    dy = max(0.01, (y1 - y0) * 0.5)
    dz = max(0.01, (z1 - z0) * 0.5)
    b = min(bevel, dx * 0.45, dy * 0.45, dz * 0.45)
    cx, cy, cz = (x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5
    ret = bmesh.ops.create_cube(
        bm,
        size=1.0,
        matrix=mathutils.Matrix.Translation((cx, cy, cz))
        @ mathutils.Matrix.Diagonal((x1 - x0, y1 - y0, z1 - z0, 1.0)),
    )
    cube_verts = ret["verts"]
    cube_edges = list({e for v in cube_verts for e in v.link_edges})
    cube_faces = list({f for v in cube_verts for f in v.link_faces})
    for f in cube_faces:
        f.material_index = mat_idx
        f.smooth = smooth
    bev_segs = 2 if b >= 0.035 else 1
    bev = bmesh.ops.bevel(
        bm,
        geom=cube_edges,
        offset=b,
        segments=bev_segs,
        profile=0.55,
        affect="EDGES",
        clamp_overlap=True,
    )
    for f in bev["faces"]:
        f.material_index = mat_idx
        f.smooth = bev_segs >= 2


def add_cylinder_x(bm, x0, x1, cy, cz, radius, segs, mat_idx):
    """Horizontal wheel/axle cylinder aligned along the X axis (smooth curved tread)."""
    cx = (x0 + x1) * 0.5
    length = abs(x1 - x0)
    rot = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "Y")
    mat = mathutils.Matrix.Translation((cx, cy, cz)) @ rot
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=radius,
        radius2=radius,
        depth=length,
        matrix=mat,
    )
    for v in ret["verts"]:
        for f in v.link_faces:
            f.material_index = mat_idx
            # Smooth around cylindrical tread, flat on wheel face disks
            f.smooth = len(f.verts) == 4


def add_cylinder_y(bm, cx, y0, y1, cz, radius, segs, mat_idx):
    """Horizontal cylinder aligned along Y (for couplers, air tanks, roof ducts)."""
    cy = (y0 + y1) * 0.5
    length = abs(y1 - y0)
    rot = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "X")
    mat = mathutils.Matrix.Translation((cx, cy, cz)) @ rot
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=radius,
        radius2=radius,
        depth=length,
        matrix=mat,
    )
    for v in ret["verts"]:
        for f in v.link_faces:
            f.material_index = mat_idx
            f.smooth = len(f.verts) == 4


def add_angled_panel(bm, corners, mat_idx, smooth=False):
    """Add a slightly thick 3D quad panel from 4 front corners + 4 offset back corners."""
    vs = [bm.verts.new(p) for p in corners]
    try:
        f = bm.faces.new(vs)
        f.material_index = mat_idx
        f.smooth = smooth
    except ValueError:
        pass


def add_pleated_gangway(bm, y_base: float, direction: float, mi: dict):
    """
    Build a realistic 5-pleat arched rubber accordion gangway bellows extending
    from `y_base` along `direction` (+1 = rear +Y, -1 = front -Y on mid cars).
    """
    gw = HALF_W * 0.67
    z_bot = FLOOR_Z + 0.16
    z_eave = ROOF_EAVE_Z - 0.24
    z_top = ROOF_CROWN_Z - 0.34
    total_ext = 0.56
    pleats = 4

    def arch_ring(y_pos, scale):
        w = gw * scale
        zt = z_eave + (z_top - z_eave) * scale
        zb = z_bot + (1.0 - scale) * 0.12
        pts = [
            (-w, zb),
            (w, zb),
            (w, z_eave),
            (w * 0.84, z_eave + (zt - z_eave) * 0.62),
            (w * 0.45, z_eave + (zt - z_eave) * 0.94),
            (0.0, zt),
            (-w * 0.45, z_eave + (zt - z_eave) * 0.94),
            (-w * 0.84, z_eave + (zt - z_eave) * 0.62),
            (-w, z_eave),
        ]
        return [bm.verts.new((px, y_pos, pz)) for px, pz in pts]

    rings = []
    steps = pleats * 2
    for s in range(steps + 1):
        frac = s / steps
        y_pos = y_base + direction * (frac * total_ext)
        sc = 1.0 if s % 2 == 0 else 0.905
        rings.append((arch_ring(y_pos, sc), s % 2 == 0))

    n = len(rings[0][0])
    for s in range(steps):
        r0, _ = rings[s]
        r1, is_outer = rings[s + 1]
        m = mi["gang_out"] if is_outer else mi["gang_in"]
        for i in range(n):
            ni = (i + 1) % n
            if direction > 0:
                add_quad_face(bm, r0[i], r0[ni], r1[ni], r1[i], m, smooth=False)
            else:
                add_quad_face(bm, r0[ni], r0[i], r1[i], r1[ni], m, smooth=False)

    # Cap outer coupling end cleanly so it's watertight on sharp curves
    end_ring = rings[-1][0]
    try:
        cap = bm.faces.new(end_ring if direction > 0 else list(reversed(end_ring)))
        cap.material_index = mi["gang_in"]
        cap.smooth = False
    except ValueError:
        pass


def add_bogies_and_underbody(bm, mi: dict):
    """Add authentic miniature twin wheeled bogie trucks + underbody VVVF inverter & air tanks."""
    for by in (-6.65, 6.65):
        # Heavy dark steel bogie sideframes & central bolster beam
        for side in (-1, 1):
            sx = side * 1.18
            add_box(bm, sx - 0.14, sx + 0.14, by - 1.52, by + 1.52, 0.24, FLOOR_Z + 0.04, mi["bogie"], bevel=0.04)
            # Twin primary suspension axlebox housings + coil spring blocks
            for ay in (by - 1.05, by + 1.05):
                add_box(bm, sx - 0.19, sx + 0.19, ay - 0.24, ay + 0.24, 0.22, 0.56, mi["bogie"], bevel=0.03)
            # Central secondary air-spring pad
            add_box(bm, sx - 0.22, sx + 0.22, by - 0.36, by + 0.36, 0.36, FLOOR_Z + 0.06, mi["gang_out"], bevel=0.05)

        add_box(bm, -1.06, 1.06, by - 0.52, by + 0.52, 0.26, FLOOR_Z + 0.05, mi["bogie"], bevel=0.04)

        # 4 beveled steel wheels + 2 solid axles (scales to exact 1,435 mm standard rail gauge!)
        for ay in (by - 1.05, by + 1.05):
            add_cylinder_x(bm, -0.92, 0.92, ay, 0.38, 0.09, 10, mi["bogie"])
            for side in (-1, 1):
                wx = side * 0.82
                add_cylinder_x(bm, wx - 0.10, wx + 0.10, ay, 0.38, 0.38, 16, mi["wheel"])

    # Central underbody traction equipment rack (VVVF inverters, battery boxes, auxiliary converters)
    add_box(bm, -1.36, 1.36, -4.15, -1.55, 0.18, FLOOR_Z + 0.05, mi["bogie"], bevel=0.05)
    add_box(bm, -1.30, 1.30, -1.25, 1.35, 0.20, FLOOR_Z + 0.05, mi["skirt"], bevel=0.05)
    add_box(bm, -1.36, 1.36, 1.65, 4.15, 0.18, FLOOR_Z + 0.05, mi["bogie"], bevel=0.05)

    # Metallic cooling fin / access latch relief plates along equipment boxes
    for side in (-1, 1):
        px = side * 1.37
        for y0, y1 in ((-3.85, -1.85), (1.95, 3.85)):
            add_box(bm, min(px, px + side * 0.03), max(px, px + side * 0.03), y0, y1, 0.26, 0.54, mi["hvac_grille"])

    # Twin cylindrical pneumatic brake air reservoir tanks
    for side in (-1, 1):
        add_cylinder_y(bm, side * 1.24, -1.05, 1.15, 0.32, 0.14, 12, mi["trim"])


def add_roof_equipment(bm, spec: dict, is_cab: bool, mi: dict):
    """Build detailed N-scale chamfered HVAC pods, dark louver grilles, drip rails & NEL pantograph."""
    # Longitudinal brushed-silver cantrail roof fairing strips / drip gutters
    y_start = -HALF_L + (spec["nose_len"] + 0.35 if is_cab else 0.45)
    y_end = HALF_L - 0.45
    for side in (-1, 1):
        rx = side * (HALF_W * 0.72)
        add_box(bm, rx - 0.075, rx + 0.075, y_start, y_end, ROOF_CROWN_Z - 0.19, ROOF_CROWN_Z - 0.05, mi["trim"], bevel=0.025)

    # Central low-profile roof cable conduit / spine rib
    add_box(bm, -0.18, 0.18, y_start + 0.6, y_end - 0.4, ROOF_CROWN_Z - 0.04, ROOF_CROWN_Z + 0.07, mi["hvac_grille"], bevel=0.02)

    # Streamlined beveled HVAC air-conditioning units
    hvac_count = spec["hvac_count"]
    if hvac_count == 3:
        centers = (-5.4, 0.2, 5.8) if is_cab else (-6.1, 0.0, 6.1)
        pod_len = 3.45
    else:
        centers = (-4.2, 4.9) if is_cab else (-5.1, 5.1)
        pod_len = 4.55

    for cy in centers:
        hw = 1.06
        hl = pod_len * 0.5
        z0 = ROOF_CROWN_Z - 0.10
        z1 = ROOF_CROWN_Z + 0.32
        # Main aerodynamic beveled HVAC shroud
        add_box(bm, -hw, hw, cy - hl, cy + hl, z0, z1, mi["hvac"], bevel=0.14)
        # Subtle raised silver frame rim around the exhaust bay
        add_box(bm, -hw * 0.80, hw * 0.80, cy - hl * 0.78, cy + hl * 0.78, z1 - 0.02, z1 + 0.035, mi["trim"], bevel=0.015)
        # Twin recessed dark louvered intake/exhaust fan grilles with slatted divider bars
        for gy_off in (-hl * 0.37, hl * 0.37):
            gy0 = cy + gy_off - hl * 0.30
            gy1 = cy + gy_off + hl * 0.30
            add_box(bm, -hw * 0.68, hw * 0.68, gy0, gy1, z1 + 0.01, z1 + 0.048, mi["hvac_grille"])
            # 3 fine metallic louver slats per fan bay
            for k in (-1, 0, 1):
                sy = cy + gy_off + k * (hl * 0.14)
                add_box(bm, -hw * 0.64, hw * 0.64, sy - 0.025, sy + 0.025, z1 + 0.044, z1 + 0.060, mi["hvac"])
        # Side intake vents on HVAC casing
        for side in (-1, 1):
            vx = side * (hw - 0.01)
            add_box(bm, min(vx, vx + side * 0.03), max(vx, vx + side * 0.03), cy - hl * 0.62, cy + hl * 0.62, z0 + 0.10, z1 - 0.09, mi["hvac_grille"])

    # Compact shark-fin CBTC / TETRA radio antennas + strobe pod on cab cars
    if is_cab:
        ant_y = -HALF_L + spec["nose_len"] + 0.85
        add_box(bm, -0.45, 0.45, ant_y - 0.32, ant_y + 0.32, ROOF_CROWN_Z - 0.06, ROOF_CROWN_Z + 0.10, mi["hvac"], bevel=0.04)
        for ax in (-0.24, 0.24):
            add_box(bm, ax - 0.035, ax + 0.035, ant_y - 0.16, ant_y + 0.16, ROOF_CROWN_Z + 0.08, ROOF_CROWN_Z + 0.29, mi["trim"], bevel=0.015)
        # Rear auxiliary jumper / roof hatch
        add_box(bm, -0.58, 0.58, HALF_L - 1.55, HALF_L - 0.85, ROOF_CROWN_Z - 0.04, ROOF_CROWN_Z + 0.08, mi["hvac"], bevel=0.03)

    # Authentic overhead catenary pantograph on North East Line (NEL) intermediate cars!
    if spec["pantograph"] and not is_cab:
        py = 0.0
        pz = ROOF_CROWN_Z + 0.01
        # Base frame sitting on 4 ceramic white-grey insulators
        for ix in (-0.52, 0.52):
            for iy in (py - 0.68, py + 0.68):
                add_box(bm, ix - 0.09, ix + 0.09, iy - 0.09, iy + 0.09, pz - 0.04, pz + 0.13, mi["insulator"], bevel=0.025)
        add_box(bm, -0.58, 0.58, py - 0.72, py + 0.72, pz + 0.11, pz + 0.18, mi["panto"], bevel=0.015)
        # Sleek raised single-arm pantograph knee assembly + twin carbon collector bow strips
        add_box(bm, -0.07, 0.07, py - 0.58, py + 0.48, pz + 0.17, pz + 0.27, mi["panto"], bevel=0.015)
        # Angled upper arm (two slender bars climbing to the collector head)
        for ax in (-0.28, 0.28):
            p_lo = mathutils.Vector((ax, py + 0.48, pz + 0.24))
            p_hi = mathutils.Vector((ax, py - 0.18, pz + 0.56))
            mid = (p_lo + p_hi) * 0.5
            vec = p_hi - p_lo
            quat = vec.to_track_quat("Y", "Z")
            mat = mathutils.Matrix.Translation(mid) @ quat.to_matrix().to_4x4() @ mathutils.Matrix.Diagonal((0.05, vec.length, 0.045, 1.0))
            ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
            for v in ret["verts"]:
                for f in v.link_faces:
                    f.material_index = mi["panto"]
        # Twin wide overhead contact collector pans + curved end horns
        for cy_off in (-0.10, 0.10):
            add_box(bm, -0.92, 0.92, py - 0.18 + cy_off - 0.03, py - 0.18 + cy_off + 0.03, pz + 0.54, pz + 0.60, mi["trim"], bevel=0.01)
        for sx in (-0.98, 0.98):
            add_box(bm, sx - 0.08, sx + 0.08, py - 0.30, py - 0.06, pz + 0.48, pz + 0.56, mi["panto"], bevel=0.01)
        # High-voltage roof busbar linking across insulators
        add_cylinder_y(bm, 0.44, -2.5, 2.5, pz + 0.10, 0.028, 8, mi["trim"])


def add_side_doors_and_windows(bm, spec: dict, is_cab: bool, mi: dict):
    """
    Add flush-beveled sliding passenger double doors (4 per side, or 5 per side on CT251!),
    rounded-corner door glass, wide panoramic saloon windows, door seams, & LED status dots.
    Clean outward micro-offsets prevent any WebGL Z-fighting at any camera distance.
    """
    n_doors = spec["doors_per_side"]
    y_min = -HALF_L + (spec["nose_len"] + 0.55 if is_cab else 0.72)
    y_max = HALF_L - 0.72
    span = y_max - y_min
    door_w = 1.62 if n_doors == 4 else 1.44
    bay_step = span / n_doors

    door_centers = [y_min + (i + 0.5) * bay_step for i in range(n_doors)]

    # Slightly raked side wall X coordinate helper matching our cross-section profile
    def wall_x(z: float) -> float:
        if z <= 1.78:
            return HALF_W
        t = (z - 1.78) / (2.98 - 1.78)
        return HALF_W * (1.0 - 0.008 * max(0.0, min(1.0, t)))

    for side in (-1, 1):
        # 1. Double sliding passenger doors
        for dy in door_centers:
            hw = door_w * 0.5
            # Outer door frame leaf (subtle proud flush relief across lower & upper wall)
            xo_lo = wall_x(1.0) + 0.016
            add_box(
                bm,
                min(side * (xo_lo - 0.025), side * xo_lo),
                max(side * (xo_lo - 0.025), side * xo_lo),
                dy - hw,
                dy + hw,
                0.92,
                3.04,
                mi["door"],
                bevel=0.012,
            )
            # Preserve bold livery stripes across lower door leaf so side bands flow seamlessly!
            if spec["lower_apron_style"] == "solid_apron":
                add_box(bm, min(side * xo_lo, side * (xo_lo + 0.009)), max(side * xo_lo, side * (xo_lo + 0.009)), dy - hw + 0.02, dy + hw - 0.02, 0.94, 1.44, mi["stripe2"])
                add_box(bm, min(side * xo_lo, side * (xo_lo + 0.009)), max(side * xo_lo, side * (xo_lo + 0.009)), dy - hw + 0.02, dy + hw - 0.02, 1.44, 1.61, mi["body"])
                add_box(bm, min(side * xo_lo, side * (xo_lo + 0.009)), max(side * xo_lo, side * (xo_lo + 0.009)), dy - hw + 0.02, dy + hw - 0.02, 1.61, 1.76, mi["stripe1"])
            else:
                add_box(bm, min(side * xo_lo, side * (xo_lo + 0.009)), max(side * xo_lo, side * (xo_lo + 0.009)), dy - hw + 0.02, dy + hw - 0.02, 1.24, 1.44, mi["stripe2"])
                add_box(bm, min(side * xo_lo, side * (xo_lo + 0.009)), max(side * xo_lo, side * (xo_lo + 0.009)), dy - hw + 0.02, dy + hw - 0.02, 1.44, 1.60, mi["stripe1"])

            # Crisp dark perimeter & center vertical rubber-seal seam between double door leaves
            xs = xo_lo + 0.015
            for sy in (dy - hw, dy, dy + hw):
                add_box(bm, min(side * (xs - 0.01), side * xs), max(side * (xs - 0.01), side * xs), sy - 0.026, sy + 0.026, 0.91, 3.05, mi["seam"])

            # Twin tall tinted door windows (left & right door leaf)
            xg = xo_lo + 0.014
            for leaf in (-1, 1):
                ly = dy + leaf * (hw * 0.50)
                lw = hw * 0.34
                add_box(
                    bm,
                    min(side * (xg - 0.01), side * xg),
                    max(side * (xg - 0.01), side * xg),
                    ly - lw,
                    ly + lw,
                    1.88,
                    2.88,
                    mi["glass"],
                    bevel=0.01,
                )

            # Tiny glowing red/amber external door-status LED indicator above door header
            xled = wall_x(3.06) + 0.022
            add_box(bm, min(side * (xled - 0.015), side * xled), max(side * (xled - 0.015), side * xled), dy - 0.08, dy + 0.08, 3.07, 3.14, mi["door_led"])

        # 2. Wide panoramic tinted passenger saloon windows between doors & at car ends
        win_spans = []
        # End window before first door (compact saloon window or cab side window)
        first_left = y_min + 0.14
        first_right = door_centers[0] - door_w * 0.5 - 0.24
        if first_right - first_left > 0.55:
            win_spans.append((first_left, first_right))
        # Mid saloon panoramic windows between every adjacent pair of doors
        for i in range(n_doors - 1):
            w0 = door_centers[i] + door_w * 0.5 + 0.26
            w1 = door_centers[i + 1] - door_w * 0.5 - 0.26
            if w1 - w0 > 0.65:
                win_spans.append((w0, w1))
        # Rear end saloon window
        last_left = door_centers[-1] + door_w * 0.5 + 0.24
        last_right = y_max - 0.14
        if last_right - last_left > 0.55:
            win_spans.append((last_left, last_right))

        xw = wall_x(2.4) + 0.022
        for w0, w1 in win_spans:
            # Subtle dark recessed gasket rim + glossy reflective blue-teal glass pane
            add_box(bm, min(side * (xw - 0.018), side * xw), max(side * (xw - 0.018), side * xw), w0, w1, 1.88, 2.90, mi["glass"], bevel=0.01)
            # Slender center vertical window mullion on wide 4-door bays
            if w1 - w0 > 1.85:
                ym = (w0 + w1) * 0.5
                add_box(bm, min(side * xw, side * (xw + 0.008)), max(side * xw, side * (xw + 0.008)), ym - 0.032, ym + 0.032, 1.87, 2.91, mi["mask"])

        # 3. Sleek metallic rub-rail trim just below the window ribbon
        xr = HALF_W + 0.014
        add_box(bm, min(side * (xr - 0.01), side * xr), max(side * (xr - 0.01), side * xr), y_min - 0.25, y_max + 0.25, 1.75, 1.80, mi["trim"])

        # 4. Cab side panoramic observation window & sleek operator badge near front nose
        if is_cab:
            cw0 = -HALF_L + spec["nose_len"] - 0.15
            cw1 = -HALF_L + spec["nose_len"] + 0.50
            add_box(bm, min(side * (xw - 0.018), side * xw), max(side * (xw - 0.018), side * xw), cw0, cw1, 1.90, 2.88, mi["windshield"], bevel=0.01)


def add_aerodynamic_cab_details(bm, spec: dict, mi: dict):
    """
    Mount crisp front cab features flush onto the rounded sloped `-Y` nose:
      - Panoramic curved raked windshield + corner windows + wiper blade
      - Glowing amber LED destination / route display strip in the upper visor
      - Signature per-line LED headlight + red marker clusters (R151 / C951 / Metropolis / CT251)
      - Sculpted white/silver chin bezel & dark lower cowcatcher obstacle deflector
      - Miniature 3D Scharfenberg automatic coupler tucked under the front bumper
    """
    nose_len = spec["nose_len"]
    rake = spec["nose_rake"]
    style = spec["nose_style"]
    y_nose_tip = -HALF_L - 0.12  # -10.82 m proud bumper apex

    def nose_y_at(z: float, x: float) -> float:
        """Matches the exact longitudinal nose loft equation so flush details sit cleanly right outside."""
        z_norm = max(0.0, min(1.0, (z - FLOOR_Z) / (ROOF_CROWN_Z - FLOOR_Z)))
        # Curved vertical aerodynamic slope: proud at bumper (z_norm ~ 0.18), raked back smoothly above
        if z_norm < 0.18:
            z_push = ((0.18 - z_norm) / 0.18) ** 1.6 * 0.16
        else:
            u = (z_norm - 0.18) / 0.82
            z_push = rake * (u ** 1.48)
        # Gentle horizontal wrap-around curve (center protrudes forward, cheeks curve back smoothly)
        x_frac = min(1.0, abs(x) / (HALF_W * 0.82))
        x_push = 0.24 * (x_frac ** 2.1)
        return y_nose_tip + z_push + x_push

    def curved_quad(x0, x1, z0, z1, offset_out, mat_idx, segs_x=4):
        """Place a cleanly curved, proud quad strip conforming tightly to the rounded cab nose."""
        for i in range(segs_x):
            xa = x0 + (x1 - x0) * (i / segs_x)
            xb = x0 + (x1 - x0) * ((i + 1) / segs_x)
            # Slight thickness box strip projected along -Y so faces have valid outward normals
            ya0 = nose_y_at(z0, xa) - offset_out
            yb0 = nose_y_at(z0, xb) - offset_out
            ya1 = nose_y_at(z1, xa) - offset_out
            yb1 = nose_y_at(z1, xb) - offset_out
            # Back layer slightly recessed inside shell for watertight solidity
            d = 0.045
            va0 = bm.verts.new((xa, ya0, z0))
            vb0 = bm.verts.new((xb, yb0, z0))
            vb1 = bm.verts.new((xb, yb1, z1))
            va1 = bm.verts.new((xa, ya1, z1))
            ba0 = bm.verts.new((xa, ya0 + d, z0))
            bb0 = bm.verts.new((xb, yb0 + d, z0))
            bb1 = bm.verts.new((xb, yb1 + d, z1))
            ba1 = bm.verts.new((xa, ya1 + d, z1))
            # Front face (facing -Y)
            add_quad_face(bm, va0, vb0, vb1, va1, mat_idx, smooth=segs_x > 1)
            # Side perimeter caps
            add_quad_face(bm, va1, vb1, bb1, ba1, mat_idx, smooth=False)
            add_quad_face(bm, ba0, bb0, vb0, va0, mat_idx, smooth=False)
            if i == 0:
                add_quad_face(bm, ba0, va0, va1, ba1, mat_idx, smooth=False)
            if i == segs_x - 1:
                add_quad_face(bm, vb0, bb0, bb1, vb1, mat_idx, smooth=False)

    # 1. Full curved gloss-black visor frame tapering smoothly along the rounded cantrail shoulder
    curved_quad(-1.31, 1.31, 1.56, 2.94, 0.016, mi["mask"], segs_x=6)
    curved_quad(-1.24, 1.24, 2.94, 3.10, 0.016, mi["mask"], segs_x=6)
    curved_quad(-1.14, 1.14, 3.10, 3.22, 0.016, mi["mask"], segs_x=6)

    # 2. Panoramic 3-pane curved tinted front windshield (center emergency door glass + left/right panes)
    curved_quad(-0.62, 0.62, 1.76, 2.86, 0.036, mi["windshield"], segs_x=4)
    curved_quad(-1.20, -0.71, 1.80, 2.82, 0.034, mi["windshield"], segs_x=2)
    curved_quad(0.71, 1.20, 1.80, 2.82, 0.034, mi["windshield"], segs_x=2)

    # Sleek diagonal windshield wiper resting across center windshield
    wp_y0 = nose_y_at(1.82, -0.05) - 0.052
    wp_y1 = nose_y_at(2.38, 0.36) - 0.052
    p0 = mathutils.Vector((-0.05, wp_y0, 1.82))
    p1 = mathutils.Vector((0.36, wp_y1, 2.38))
    vec = p1 - p0
    mid = (p0 + p1) * 0.5
    q = vec.to_track_quat("Z", "Y")
    ret = bmesh.ops.create_cube(
        bm,
        size=1.0,
        matrix=mathutils.Matrix.Translation(mid) @ q.to_matrix().to_4x4() @ mathutils.Matrix.Diagonal((0.032, 0.025, vec.length, 1.0)),
    )
    for v in ret["verts"]:
        for f in v.link_faces:
            f.material_index = mi["seam"]

    # 3. Glowing amber LED destination / headcode strip tucked cleanly at top of cab visor
    curved_quad(-0.56, 0.56, 2.94, 3.12, 0.042, mi["led_amber"], segs_x=4)

    # 4. Line-specific iconic sculpted front nose apron & LED headlight clusters!
    if style == "r151":
        # Bright crisp pearl-white beveled collar around the lower cab face + silver brow line
        curved_quad(-1.34, 1.34, 0.90, 1.58, 0.020, mi["body"], segs_x=6)
        curved_quad(-1.02, 1.02, 3.22, 3.33, 0.020, mi["trim"], segs_x=6)
        # Signature R151 green + red twin horizontal lower front accent dashes
        curved_quad(-0.48, 0.48, 1.30, 1.43, 0.036, mi["stripe1"], segs_x=4)
        curved_quad(-0.48, 0.48, 1.15, 1.28, 0.036, mi["stripe2"], segs_x=4)
        # Bold angled black headlight bezels + twin bright glowing LED bars + red marker dots
        for s in (-1, 1):
            x_in, x_out = sorted((s * 0.58, s * 1.24))
            curved_quad(x_in, x_out, 1.12, 1.48, 0.034, mi["mask"], segs_x=2)
            hx_in, hx_out = sorted((s * 0.68, s * 1.16))
            curved_quad(hx_in, hx_out, 1.20, 1.40, 0.052, mi["headlight"], segs_x=2)
            tx_in, tx_out = sorted((s * 0.60, s * 0.72))
            curved_quad(tx_in, tx_out, 1.41, 1.49, 0.054, mi["taillight"], segs_x=1)
        # Central emergency detrainment grab/plaque bar
        curved_quad(-0.28, 0.28, 1.56, 1.68, 0.040, mi["trim"], segs_x=2)

    elif style == "c951":
        # Clean bright white curved DTL front apron + royal-blue & cyan lower lip
        curved_quad(-1.38, 1.38, 0.92, 1.62, 0.022, mi["body"], segs_x=6)
        curved_quad(-1.32, 1.32, 0.92, 1.07, 0.034, mi["stripe2"], segs_x=6)
        curved_quad(-1.32, 1.32, 1.07, 1.18, 0.034, mi["stripe1"], segs_x=6)
        # Iconic C951 L-shaped / boomerang golden-white LED headlights framed with crisp dark bezel!
        for s in (-1, 1):
            bx_in, bx_out = sorted((s * 0.54, s * 1.26))
            curved_quad(bx_in, bx_out, 1.21, 1.44, 0.034, mi["mask"], segs_x=2)
            vbx_in, vbx_out = sorted((s * 1.07, s * 1.26))
            curved_quad(vbx_in, vbx_out, 1.21, 1.66, 0.034, mi["mask"], segs_x=1)
            hx_in, hx_out = sorted((s * 0.68, s * 1.21))
            curved_quad(hx_in, hx_out, 1.26, 1.39, 0.050, mi["led_amber"], segs_x=2)
            vx_in, vx_out = sorted((s * 1.11, s * 1.22))
            curved_quad(vx_in, vx_out, 1.26, 1.62, 0.050, mi["headlight"], segs_x=1)
            tx_in, tx_out = sorted((s * 0.57, s * 0.67))
            curved_quad(tx_in, tx_out, 1.27, 1.38, 0.052, mi["taillight"], segs_x=1)

    elif style == "metropolis":
        # Alstom Metropolis sweeping bold black nose shield framed by line-colored apron (CCL amber / NEL purple)
        curved_quad(-1.38, 1.38, 0.88, 1.56, 0.022, mi["stripe2"], segs_x=6)
        curved_quad(-0.92, 0.92, 1.06, 1.66, 0.032, mi["mask"], segs_x=4)
        # Smiling bright silver/white nose brow accent
        curved_quad(-1.26, 1.26, 1.54, 1.64, 0.034, mi["body"], segs_x=6)
        curved_quad(-0.62, 0.62, 0.94, 1.05, 0.038, mi["trim"], segs_x=4)
        # Swept Metropolis LED blade headlights on the rounded cheeks + upper red taillights
        for s in (-1, 1):
            hx_in, hx_out = sorted((s * 0.70, s * 1.26))
            curved_quad(hx_in, hx_out, 1.14, 1.36, 0.052, mi["headlight"], segs_x=2)
            tx_in, tx_out = sorted((s * 0.92, s * 1.14))
            curved_quad(tx_in, tx_out, 1.38, 1.48, 0.052, mi["taillight"], segs_x=1)

    else:  # ct251 (TEL)
        # Sleek pearl-white rounded CT251 visor brow + brown/gold sweeping lower cheek bar
        curved_quad(-1.38, 1.38, 0.90, 1.62, 0.022, mi["body"], segs_x=6)
        curved_quad(-1.24, 1.24, 3.20, 3.38, 0.026, mi["body"], segs_x=6)
        curved_quad(-1.28, 1.28, 1.00, 1.16, 0.034, mi["stripe2"], segs_x=6)
        curved_quad(-1.28, 1.28, 1.16, 1.24, 0.034, mi["stripe1"], segs_x=6)
        # Sharp twin slanted LED eyes + compact red marker lights
        for s in (-1, 1):
            bx_in, bx_out = sorted((s * 0.54, s * 1.22))
            curved_quad(bx_in, bx_out, 1.28, 1.54, 0.036, mi["mask"], segs_x=2)
            hx_in, hx_out = sorted((s * 0.64, s * 1.14))
            curved_quad(hx_in, hx_out, 1.34, 1.48, 0.054, mi["headlight"], segs_x=2)
            tx_in, tx_out = sorted((s * 0.56, s * 0.66))
            curved_quad(tx_in, tx_out, 1.35, 1.46, 0.054, mi["taillight"], segs_x=1)

    # 5. Rounded dark cowcatcher / obstacle deflector skirt beneath front bumper
    add_box(bm, -1.28, 1.28, y_nose_tip + 0.14, y_nose_tip + 0.72, 0.24, FLOOR_Z + 0.18, mi["skirt"], bevel=0.10)

    # 6. Miniature 3D Scharfenberg automatic front coupler peeking proudly under nose bumper
    cy_base = y_nose_tip + 0.30
    cy_head = y_nose_tip - 0.18
    add_cylinder_y(bm, 0.0, cy_head + 0.12, cy_base, 0.66, 0.11, 10, mi["bogie"])
    add_box(bm, -0.22, 0.22, cy_head, cy_head + 0.20, 0.54, 0.78, mi["bogie"], bevel=0.04)
    add_box(bm, -0.17, 0.17, cy_head - 0.03, cy_head + 0.03, 0.58, 0.74, mi["trim"], bevel=0.01)
    # Compact electrical contact box below coupler head
    add_box(bm, -0.15, 0.15, cy_head + 0.04, cy_head + 0.20, 0.44, 0.54, mi["hvac_grille"], bevel=0.015)


def build_car_mesh(spec: dict, is_cab: bool, out_filename: str):
    mesh = bpy.data.meshes.new(f"{spec['key']}_{'cab' if is_cab else 'mid'}")
    obj = bpy.data.objects.new(mesh.name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    mat_bank = create_material_bank(spec)
    mat_keys = list(mat_bank.keys())
    mi = {k: idx for idx, k in enumerate(mat_keys)}
    for k in mat_keys:
        mesh.materials.append(mat_bank[k])

    bm = bmesh.new()
    profile = build_closed_profile(spec["lower_apron_style"])
    n_prof = len(profile)

    # Build longitudinal loft stations along Y from front (-Y) to rear (+Y)
    rings = []
    if is_cab:
        nose_len = spec["nose_len"]
        rake = spec["nose_rake"]
        y_join = -HALF_L + nose_len
        y_tip = -HALF_L - 0.12

        # 6 smooth stations forming the aerodynamic rounded front nose!
        nose_steps = 6
        for s in range(nose_steps):
            t = s / nose_steps  # 0 = very front tip, 1 = merges smoothly into full body
            # Width smoothly wraps around using a sleek rounded corner factor
            w_scale = 0.78 + 0.22 * (math.sin(t * math.pi * 0.5) ** 0.72)
            # Roof forehead slopes gently down toward windshield top
            roof_drop = (1.0 - math.sin(t * math.pi * 0.5)) * 0.24
            ring_verts = []
            for px, pz, band in profile:
                z_norm = max(0.0, min(1.0, (pz - FLOOR_Z) / (ROOF_CROWN_Z - FLOOR_Z)))
                if z_norm < 0.18:
                    z_push = ((0.18 - z_norm) / 0.18) ** 1.6 * 0.16
                else:
                    u = (z_norm - 0.18) / 0.82
                    z_push = rake * (u ** 1.48)
                x_scaled = px * w_scale
                x_frac = min(1.0, abs(x_scaled) / (HALF_W * 0.82))
                x_push = 0.24 * (x_frac ** 2.1) * (1.0 - t)
                y_front_local = y_tip + z_push + x_push
                y_pos = y_front_local * (1.0 - t) + y_join * t
                z_pos = pz - (roof_drop * (max(0.0, (z_norm - 0.55) / 0.45) ** 1.5))
                ring_verts.append(bm.verts.new((x_scaled, y_pos, z_pos)))
            rings.append((ring_verts, True))

        # Main straight body stations + subtle rounded rear bevel edge
        body_ys = [y_join, -4.5, 0.0, 4.5, HALF_L - 0.14, HALF_L]
        for idx_y, y_pos in enumerate(body_ys):
            sc = 0.985 if idx_y == len(body_ys) - 1 else 1.0
            ring_verts = [
                bm.verts.new((px * sc, y_pos, pz - (0.04 if (idx_y == len(body_ys) - 1 and band == "roof") else 0.0)))
                for px, pz, band in profile
            ]
            rings.append((ring_verts, idx_y >= len(body_ys) - 2))
    else:
        # Intermediate car: subtle rounded bevel edges at BOTH coupling ends
        body_ys = [-HALF_L, -HALF_L + 0.14, -5.0, 0.0, 5.0, HALF_L - 0.14, HALF_L]
        for idx_y, y_pos in enumerate(body_ys):
            is_end = idx_y in (0, len(body_ys) - 1)
            sc = 0.985 if is_end else 1.0
            ring_verts = [
                bm.verts.new((px * sc, y_pos, pz - (0.04 if (is_end and band == "roof") else 0.0)))
                for px, pz, band in profile
            ]
            rings.append((ring_verts, is_end))

    # Connect loft rings with clean smooth shading on curved roof, tumblehome & rounded nose!
    for r_idx in range(len(rings) - 1):
        r0, nose_r0 = rings[r_idx]
        r1, nose_r1 = rings[r_idx + 1]
        is_nose_zone = is_cab and r_idx < 6
        for i in range(n_prof):
            ni = (i + 1) % n_prof
            za, band_a = profile[i][1], profile[i][2]
            zb, band_b = profile[ni][1], profile[ni][2]
            mkey = band_material_key_by_z(za, zb, spec["lower_apron_style"])
            smooth_quad = (band_a == "roof" or band_b == "roof" or band_a == "skirt" or is_nose_zone)
            add_quad_face(bm, r0[i], r0[ni], r1[ni], r1[i], mi[mkey], smooth=smooth_quad)

    # Cap front nose & rear coupling bulkheads cleanly
    front_ring = rings[0][0]
    rear_ring = rings[-1][0]
    try:
        if is_cab:
            # Split front cab bulkhead vertically with clean quads connecting left <-> right pairs!
            half_n = (n_prof // 2) + 1
            for i in range(half_n - 1):
                # Right side index `i` -> `i+1`; mirrored left side index `(n_prof - i) % n_prof`
                r_lo = front_ring[i]
                r_hi = front_ring[i + 1]
                l_lo = front_ring[(n_prof - i) % n_prof]
                l_hi = front_ring[(n_prof - (i + 1)) % n_prof]
                band_b = profile[i + 1][2]
                mkey = "roof" if band_b == "roof" else ("mask" if band_b in ("window_band", "header") else ("skirt" if band_b == "skirt" else ("stripe2" if spec["lower_apron_style"] == "solid_apron" and band_b in ("apron_low", "apron_mid") else "body")))
                verts = []
                for v in (l_lo, r_lo, r_hi, l_hi):
                    if v not in verts:
                        verts.append(v)
                if len(verts) >= 3:
                    f = bm.faces.new(verts)
                    f.material_index = mi[mkey]
                    f.smooth = (band_b == "roof")
        else:
            f_front = bm.faces.new(list(reversed(front_ring)))
            f_front.material_index = mi["skirt"]
            f_front.smooth = False
    except ValueError:
        pass

    try:
        f_rear = bm.faces.new(rear_ring)
        f_rear.material_index = mi["skirt"]
        f_rear.smooth = False
    except ValueError:
        pass

    # Add rich miniature scale details!
    add_side_doors_and_windows(bm, spec, is_cab, mi)
    add_roof_equipment(bm, spec, is_cab, mi)
    add_bogies_and_underbody(bm, mi)
    add_pleated_gangway(bm, HALF_L - 0.02, +1.0, mi)
    if not is_cab:
        add_pleated_gangway(bm, -HALF_L + 0.02, -1.0, mi)
    else:
        add_aerodynamic_cab_details(bm, spec, mi)

    # Exact 1:1 real-world LTA rolling stock calibration (width 3.20 m, height 3.68-3.70 m,
    # cab length 23.83 m [R151] / 23.65 m [others], intermediate length 22.80 m over gangways!).
    # Slight +0.06 m gangway overlap keeps articulated bellows sealed cleanly around tight curves.
    raw_ys = [v.co.y for v in bm.verts]
    raw_min_y, raw_max_y = min(raw_ys), max(raw_ys)
    raw_cy = (raw_min_y + raw_max_y) * 0.5
    target_len_m = (spec["cab_len_m"] if is_cab else spec["mid_len_m"]) + 0.06
    sx = spec["width_m"] / (2.0 * HALF_W)          # exact 3.20 m carbody width
    sy = target_len_m / max(0.01, raw_max_y - raw_min_y)
    sz = spec["height_m"] / (ROOF_CROWN_Z + 0.38)  # exact 3.68 / 3.70 m rail-to-HVAC crown (panto rises above)
    for v in bm.verts:
        v.co.x *= sx
        v.co.y = (v.co.y - raw_cy) * sy
        v.co.z *= sz

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()

    # Select only this new carriage and export binary glTF 2.0 (.glb, Z-up)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    # Add weighted edge split at sharp creases (>= 44 deg) so rounded barrel roofs & noses stay
    # silky smooth while flat windows, doors, grilles & skirts stay razor-sharp in WebGL!
    mod = obj.modifiers.new(name="EdgeSplit", type="EDGE_SPLIT")
    mod.split_angle = math.radians(44.0)
    mod.use_edge_angle = True

    out_path = os.path.join(OUT_DIR, out_filename)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=False,
        export_apply=True,
        export_materials="EXPORT",
        export_normals=True,
    )

    # Stats
    deps = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(deps).to_mesh()
    tri_count = sum(max(1, len(p.vertices) - 2) for p in ev.polygons)
    xs = [v.co.x for v in ev.vertices]
    ys = [v.co.y for v in ev.vertices]
    zs = [v.co.z for v in ev.vertices]
    obj.evaluated_get(deps).to_mesh_clear()

    size_kb = os.path.getsize(out_path) / 1024.0
    print(
        f"Exported {out_filename.ljust(28)} | {tri_count:4d} tris | {size_kb:5.1f} KB | "
        f"X[{min(xs):.2f}..{max(xs):.2f}] Y[{min(ys):.2f}..{max(ys):.2f}] Z[{min(zs):.2f}..{max(zs):.2f}]"
    )

    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    for m in mat_bank.values():
        bpy.data.materials.remove(m)


for spec in TRAIN_SPECS:
    build_car_mesh(spec, True, spec["cab_file"])
    build_car_mesh(spec, False, spec["mid_file"])

print(f"\nDone! All {len(TRAIN_SPECS) * 2} rounded miniature MRT .glb models exported to {OUT_DIR}")
