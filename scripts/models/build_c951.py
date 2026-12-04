r"""
Authentic 3D Blender model generator for the Bombardier MOVIA C951 / C951A
(Singapore MRT Downtown Line / DTL — LTA corporate livery, SBS Transit).

Reference: https://www.sgtrains.com/train-c951.html

Outputs (uncompressed binary glTF 2.0, Z-up right-handed, export_yup=False):
  - public/models/mrt-c951-cab-v4.glb  (23.71 m: Y in [-11.855 .. +11.855])
  - public/models/mrt-c951-mid-v4.glb  (22.86 m: Y in [-11.430 .. +11.430])
  - Width X: 3.20 m body ([-1.60 .. +1.60], flush relief max +-1.625 m)
  - Height Z: 0.00 m (wheel tread) to 3.68 m (HVAC crown)
  - Orientation: -Y = sculpted cab nose / coupler, +Y = rear gangway bellows

Usage:
  blender --background --python scripts/models/build_c951.py
  blender --background --python scripts/models/build_c951.py -- --render path/to/preview.png
"""

import math
import os
import sys
import bmesh
import bpy
import mathutils

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_DIR = os.path.join(REPO_ROOT, "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)

CAB_OUT = os.path.join(OUT_DIR, "mrt-c951-cab-v4.glb")
MID_OUT = os.path.join(OUT_DIR, "mrt-c951-mid-v4.glb")

# ---------------------------------------------------------------------------
# Exact 1:1 Real-World Dimensions (meters, Z-up, centered on Y = 0)
# ---------------------------------------------------------------------------
CAB_LEN = 23.710                 # 23.65 m real DM car + 0.06 m gangway seal overlap
MID_LEN = 22.860                 # 22.80 m real T car  + 0.06 m gangway seal overlap
CAB_HALF_L = CAB_LEN * 0.5       # 11.855 m
MID_HALF_L = MID_LEN * 0.5       # 11.430 m
HALF_W = 1.600                   # 3.200 m exact carbody width

GANGWAY_LEN = 0.450              # 5-pleat accordion bellows protrusion from end bulkhead
COUPLER_PROTRUDE = 0.240         # Scharfenberg head forward of bumper apex

CAB_REAR_BULK_Y = CAB_HALF_L - GANGWAY_LEN          # +11.405 m
CAB_NOSE_APEX_Y = -CAB_HALF_L + COUPLER_PROTRUDE    # -11.615 m
CAB_NOSE_JOIN_Y = -9.250                            # End of tapered flat cab cheek
MID_BULK_Y = MID_HALF_L - GANGWAY_LEN               # 10.980 m

FLOOR_Z = 0.660                  # Underframe solebar bottom
SKIRT_TOP_Z = 0.840              # Bottom of white aluminum body shell
WAIST_Z = 1.790                  # Bottom of black saloon window band
WIN_TOP_Z = 2.880                # Top of black saloon window band
CANTRAIL_Z = 3.100               # Rounded upper roof shoulder start
ROOF_CROWN_Z = 3.430             # Curved light-grey barrel roof peak
HVAC_CROWN_Z = 3.680             # Exact top of streamlined HVAC pods

# Standard gauge 1,435 mm (inner face ~1.365 m, tread centerline ~1.500 m)
WHEEL_RADIUS = 0.402             # tread radius (rests at Z=0.018 above rail web; flange bottom = exact Z=0.000)
WHEEL_FLANGE_R = 0.420           # flange radius -> bottom touches EXACT Z = 0.000 m!
WHEEL_HALF_GAUGE = 0.750         # wheel tread center X = +-0.750 m
WHEEL_WIDTH = 0.130


# ---------------------------------------------------------------------------
# Utility Math
# ---------------------------------------------------------------------------
def clamp(v: float, lo: float, hi: float) -> float:
    return lo if v < lo else (hi if v > hi else v)


def smoothstep(t: float) -> float:
    t = clamp(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def stripe_band_zs(u_flank: float):
    """
    Returns (z_blue_lo, z_blue_hi, z_teal_hi) smoothly sweeping from the lower
    front white cab bumper (u_flank=0) up along the tapered cab cheek to the
    waist beltline on the saloon flanks (u_flank=1).
    """
    s = smoothstep(u_flank)
    z_blue_lo = lerp(0.920, 1.380, s)
    z_blue_hi = lerp(1.085, 1.595, s)
    z_teal_hi = lerp(1.175, 1.715, s)
    return z_blue_lo, z_blue_hi, z_teal_hi


def body_half_width_at_z(z: float) -> float:
    """
    Authentic Bombardier MOVIA C951 cross-section half-width profile:
      - Subtle lower tumblehome tuck from floor (0.66) up to body sill (0.90)
      - Crisp taut flat-cheeked vertical lower body (0.90..1.79)
      - Gentle inward architectural rake across window zone (1.79..2.94)
      - Smoothly rounded cantrail shoulder into curved barrel-arch roof (2.94..3.43)
    """
    if z <= FLOOR_Z:
        return 1.360
    if z < 0.840:
        t = (z - FLOOR_Z) / (0.840 - FLOOR_Z)
        return lerp(1.380, 1.565, math.sin(t * math.pi * 0.5))
    if z < 1.120:
        t = (z - 0.840) / (1.120 - 0.840)
        return lerp(1.565, HALF_W, math.sin(t * math.pi * 0.5))
    if z <= WAIST_Z:
        return HALF_W
    if z <= 2.940:
        t = (z - WAIST_Z) / (2.940 - WAIST_Z)
        return lerp(HALF_W, 1.560, t)
    if z <= 3.140:
        t = (z - 2.940) / (3.140 - 2.940)
        return lerp(1.560, 1.385, 1.0 - math.cos(t * math.pi * 0.5))
    if z >= ROOF_CROWN_Z:
        return 0.0
    # True elliptical barrel-arch roof (zero slope at X=0 -> silky smooth dome, no peak crease!)
    u = clamp((z - 3.140) / (ROOF_CROWN_Z - 3.140), 0.0, 1.0)
    return 1.385 * math.sqrt(max(0.0, 1.0 - (u * u)))


def front_face_half_w(z: float) -> float:
    """Half-width of the taut front nose plane before rounding onto side cheeks."""
    bw = body_half_width_at_z(z)
    # Slightly narrower toward upper roof forehead for authentic C951 taper
    zn = clamp((z - FLOOR_Z) / (ROOF_CROWN_Z - FLOOR_Z), 0.0, 1.0)
    scale = lerp(0.845, 0.805, smoothstep((zn - 0.45) / 0.55))
    return bw * scale


def nose_y_at(x: float, z: float) -> float:
    """
    Exact parametric front surface Y(x, z) for the Bombardier MOVIA C951 nose.
    Both the watertight front grid and every proud cab detail query this single
    function so glass, bezels, headlights, seams, and badges conform flush with
    zero gaps or floating edges.
    """
    zc = clamp(z, FLOOR_Z, ROOF_CROWN_Z)
    # Vertical aerodynamic rake: proudest at lower bumper crest (z=1.12)
    if zc < 1.120:
        u = (1.120 - zc) / (1.120 - FLOOR_Z)
        z_push = 0.210 * (u ** 1.55)
    elif zc <= 1.660:
        u = (zc - 1.120) / (1.660 - 1.120)
        z_push = 0.115 * (u ** 1.18)
    elif zc <= 3.040:
        # Flat-slanted ~18 deg MOVIA panoramic windscreen slope
        u = (zc - 1.660) / (3.040 - 1.660)
        z_push = 0.115 + 0.455 * (u ** 1.07)
    else:
        # Smoothly rounded aerodynamic fiberglass roof forehead brow
        u = (zc - 3.040) / (ROOF_CROWN_Z - 3.040)
        z_push = 0.570 + 0.560 * (u ** 1.58)

    # Horizontal taut Bombardier MOVIA plan curve: broad flat-ish center, crisper corners
    wf = max(0.08, front_face_half_w(zc))
    ax = min(1.15, abs(x) / wf)
    x_push = 0.080 * (ax ** 2.0) + 0.175 * (ax ** 4.0)
    return CAB_NOSE_APEX_Y + z_push + x_push


def nose_normal_at(x: float, z: float) -> mathutils.Vector:
    """Outward unit normal pointing roughly along (-Y, +-X, +Z) on the front face."""
    eps = 0.015
    dydx = (nose_y_at(x + eps, z) - nose_y_at(x - eps, z)) / (2.0 * eps)
    dydz = (nose_y_at(x, z + eps) - nose_y_at(x, z - eps)) / (2.0 * eps)
    # Surface S(x, z) = (x, y(x,z), z) -> dS/dx x dS/dz = (dydx, -1, dydz)
    n = mathutils.Vector((dydx, -1.0, dydz))
    n.normalize()
    return n


def build_side_z_samples(u_flank: float):
    """
    Ordered bottom-to-top Z samples & band labels for one half cross-section
    (X >= 0, from bottom center up the right side to top roof center).
    Stripe rows dynamically sweep down onto the front bumper on cab nose stations.
    """
    zb0, zb1, zt1 = stripe_band_zs(u_flank)
    # List of (x_override_or_None, z, band_of_segment_above_this_point)
    pts = [
        (0.000, FLOOR_Z, "skirt"),
        (1.080, FLOOR_Z, "skirt"),
        (None,  FLOOR_Z + 0.02, "skirt"),
        (None,  0.750, "skirt"),
        (None,  SKIRT_TOP_Z, "body"),
        (None,  lerp(SKIRT_TOP_Z, zb0, 0.55), "body"),
        (None,  zb0, "dtl_blue"),
        (None,  zb1, "dtl_teal"),
        (None,  zt1, "body"),
        (None,  WAIST_Z, "mask"),
        (None,  2.160, "mask"),
        (None,  2.540, "mask"),
        (None,  WIN_TOP_Z, "body"),
        (None,  3.000, "body"),
        (None,  3.080, "body"),
        (None,  3.140, "roof"),
        (1.385 * math.cos(math.radians(22.0)), 3.140 + 0.290 * math.sin(math.radians(22.0)), "roof"),
        (1.385 * math.cos(math.radians(40.0)), 3.140 + 0.290 * math.sin(math.radians(40.0)), "roof"),
        (1.385 * math.cos(math.radians(58.0)), 3.140 + 0.290 * math.sin(math.radians(58.0)), "roof"),
        (1.385 * math.cos(math.radians(74.0)), 3.140 + 0.290 * math.sin(math.radians(74.0)), "roof"),
        (0.000, ROOF_CROWN_Z, "roof"),
    ]
    out = []
    for xo, z, band in pts:
        x = body_half_width_at_z(z) if xo is None else xo
        out.append((x, z, band))
    return out


# ---------------------------------------------------------------------------
# PBR Materials tuned for Google Real 3D + MapLibre Daylight
# (linear RGB; satin obsidian >= 0.048 linear, roughness 0.22-0.28, emit 0.14-0.20)
# ---------------------------------------------------------------------------
def make_pbr_mat(name: str, rgb, rough=0.32, metal=0.06, emit=0.16, emit_rgb=None, spec=0.55):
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
                node.inputs["Specular IOR Level"].default_value = spec
            if "Emission Color" in node.inputs and "Emission Strength" in node.inputs:
                er = emit_rgb if emit_rgb is not None else rgb
                node.inputs["Emission Color"].default_value = (er[0], er[1], er[2], 1.0)
                node.inputs["Emission Strength"].default_value = emit
    return mat


def create_material_bank():
    return {
        "body":        make_pbr_mat("C951_WhiteBody",    (0.86, 0.89, 0.92), rough=0.25, metal=0.05, emit=0.14, spec=0.60),
        "door":        make_pbr_mat("C951_WhiteDoor",    (0.80, 0.84, 0.88), rough=0.27, metal=0.08, emit=0.14, spec=0.58),
        "roof":        make_pbr_mat("C951_AlumRoof",     (0.49, 0.53, 0.58), rough=0.35, metal=0.28, emit=0.15, spec=0.56),
        "hvac":        make_pbr_mat("C951_HvacShell",    (0.73, 0.76, 0.81), rough=0.30, metal=0.14, emit=0.15, spec=0.55),
        "hvac_grille": make_pbr_mat("C951_HvacGrille",   (0.056, 0.062, 0.074), rough=0.66, metal=0.18, emit=0.14),
        "mask":        make_pbr_mat("C951_BlackMask",    (0.048, 0.052, 0.062), rough=0.22, metal=0.12, emit=0.14, spec=0.72),
        "dtl_blue":    make_pbr_mat("C951_DtlBlue",      (0.012, 0.132, 0.610), rough=0.26, metal=0.08, emit=0.17, spec=0.60),
        "dtl_teal":    make_pbr_mat("C951_DtlTeal",      (0.012, 0.415, 0.395), rough=0.26, metal=0.08, emit=0.17, spec=0.60),
        "glass":       make_pbr_mat("C951_SaloonGlass",  (0.072, 0.185, 0.275), rough=0.06, metal=0.34, emit=0.15, spec=0.86),
        "windshield":  make_pbr_mat("C951_FrontGlass",   (0.058, 0.150, 0.235), rough=0.05, metal=0.38, emit=0.14, spec=0.90),
        "trim":        make_pbr_mat("C951_BrushedTrim",  (0.66, 0.70, 0.76), rough=0.23, metal=0.52, emit=0.15, spec=0.68),
        "seam":        make_pbr_mat("C951_RubberSeam",   (0.048, 0.052, 0.060), rough=0.64, metal=0.04, emit=0.14),
        "skirt":       make_pbr_mat("C951_Underframe",   (0.072, 0.080, 0.094), rough=0.54, metal=0.14, emit=0.14),
        "bogie":       make_pbr_mat("C951_BogieSteel",   (0.060, 0.066, 0.078), rough=0.62, metal=0.26, emit=0.14),
        "wheel":       make_pbr_mat("C951_WheelSteel",   (0.36, 0.39, 0.44), rough=0.28, metal=0.66, emit=0.15),
        "gang_out":    make_pbr_mat("C951_GangwayOut",   (0.080, 0.086, 0.098), rough=0.78, metal=0.04, emit=0.15),
        "gang_in":     make_pbr_mat("C951_GangwayIn",    (0.048, 0.052, 0.060), rough=0.86, metal=0.02, emit=0.14),
        "headlight":   make_pbr_mat("C951_Headlight",    (1.00, 0.96, 0.85), rough=0.09, metal=0.02, emit=3.4, emit_rgb=(1.00, 0.95, 0.80)),
        "drl":         make_pbr_mat("C951_HeadlightDRL", (0.90, 0.96, 1.00), rough=0.10, metal=0.02, emit=2.0, emit_rgb=(0.88, 0.95, 1.00)),
        "taillight":   make_pbr_mat("C951_Taillight",    (0.88, 0.012, 0.010), rough=0.12, metal=0.02, emit=1.45, emit_rgb=(0.98, 0.018, 0.012)),
        "led_amber":   make_pbr_mat("C951_RunNumLED",    (1.00, 0.64, 0.04), rough=0.14, metal=0.02, emit=2.1, emit_rgb=(1.00, 0.60, 0.04)),
        "door_led":    make_pbr_mat("C951_DoorLED",      (0.92, 0.04, 0.03), rough=0.18, metal=0.02, emit=1.5, emit_rgb=(1.00, 0.05, 0.03)),
        "badge_red":   make_pbr_mat("C951_BadgeCrimson", (0.66, 0.035, 0.050), rough=0.28, metal=0.08, emit=0.15),
        "shoe_amber":  make_pbr_mat("C951_CollectorIns", (0.52, 0.33, 0.07), rough=0.44, metal=0.10, emit=0.15),
    }


# ---------------------------------------------------------------------------
# BMesh Primitive Helpers (always closed solids -> reliable outward normals!)
# ---------------------------------------------------------------------------
def add_quad(bm, v0, v1, v2, v3, mat_idx: int, smooth: bool = False):
    verts = []
    for v in (v0, v1, v2, v3):
        if v not in verts:
            verts.append(v)
    if len(verts) < 3:
        return None
    try:
        f = bm.faces.new(verts)
        f.material_index = mat_idx
        f.smooth = smooth
        return f
    except ValueError:
        return None


def add_box(bm, x0, x1, y0, y1, z0, z1, mat_idx: int, bevel: float = 0.0, segs: int = 1, smooth: bool = False):
    xa, xb = (x0, x1) if x0 <= x1 else (x1, x0)
    ya, yb = (y0, y1) if y0 <= y1 else (y1, y0)
    za, zb = (z0, z1) if z0 <= z1 else (z1, z0)
    sx, sy, sz = max(1e-4, xb - xa), max(1e-4, yb - ya), max(1e-4, zb - za)
    cx, cy, cz = (xa + xb) * 0.5, (ya + yb) * 0.5, (za + zb) * 0.5
    mat = mathutils.Matrix.Translation((cx, cy, cz)) @ mathutils.Matrix.Diagonal((sx, sy, sz, 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = ret["verts"]
    edges = list({e for v in verts for e in v.link_edges})
    faces = list({f for v in verts for f in v.link_faces})
    for f in faces:
        f.material_index = mat_idx
        f.smooth = smooth
    if bevel > 0.0:
        b = min(bevel, sx * 0.42, sy * 0.42, sz * 0.42)
        if b > 1e-4:
            brev = bmesh.ops.bevel(
                bm, geom=edges, offset=b, offset_type="OFFSET",
                segments=segs, profile=0.5, affect="EDGES", clamp_overlap=True,
            )
            for f in brev.get("faces", []):
                f.material_index = mat_idx
                f.smooth = True if segs > 1 else smooth


def add_cylinder_axis(bm, center, axis: str, length: float, radius: float, segs: int, mat_idx: int, smooth: bool = True):
    if axis == "X":
        rot = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "Y")
    elif axis == "Y":
        rot = mathutils.Matrix.Rotation(math.pi * 0.5, 4, "X")
    else:
        rot = mathutils.Matrix.Identity(4)
    mat = mathutils.Matrix.Translation(center) @ rot
    ret = bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=segs,
        radius1=radius, radius2=radius, depth=length, matrix=mat,
    )
    for v in ret["verts"]:
        for f in v.link_faces:
            f.material_index = mat_idx
            f.smooth = smooth and (len(f.verts) == 4)


def add_beveled_wheel(bm, x_center: float, y_center: float, z_center: float, side: int, mi: dict):
    """
    Lean lathe-revolved beveled steel railway wheel resting at exact Z = 0.000 m.
    `side` = -1 (left) or +1 (right); flange sits strictly on the INBOARD rail side (-side).
    """
    segs = 12
    r_tread = WHEEL_RADIUS
    r_flange = WHEEL_FLANGE_R
    hw = WHEEL_WIDTH * 0.5
    prof = [
        (-hw - 0.015, r_flange - 0.018, "wheel"),
        (-hw - 0.002, r_flange, "wheel"),
        (-hw + 0.016, r_tread, "wheel"),
        ( hw - 0.014, r_tread - 0.005, "wheel"),
        ( hw,         r_tread - 0.024, "wheel"),
        ( hw,         r_tread - 0.095, "bogie"),
        ( hw - 0.018, 0.155, "bogie"),
    ]
    rings = []
    for dx_out, rad, _ in prof:
        x = x_center + side * dx_out
        ring = []
        for k in range(segs):
            ang = 2.0 * math.pi * k / segs
            y = y_center + rad * math.cos(ang)
            z = z_center + rad * math.sin(ang)
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)

    for i in range(len(rings) - 1):
        m_key = prof[i + 1][2]
        r0, r1 = rings[i], rings[i + 1]
        for k in range(segs):
            nk = (k + 1) % segs
            if side > 0:
                add_quad(bm, r0[k], r0[nk], r1[nk], r1[k], mi[m_key], smooth=True)
            else:
                add_quad(bm, r0[nk], r0[k], r1[k], r1[nk], mi[m_key], smooth=True)

    # Cap inner and outer axle hub faces
    try:
        f_in = bm.faces.new(rings[0] if side < 0 else list(reversed(rings[0])))
        f_in.material_index = mi["bogie"]
        f_out = bm.faces.new(rings[-1] if side > 0 else list(reversed(rings[-1])))
        f_out.material_index = mi["bogie"]
    except ValueError:
        pass


def rounded_rect_2d(u0: float, u1: float, v0: float, v1: float, radius: float, corner_segs: int = 2):
    """Counter-clockwise 2D polygon vertices of a rectangle with crisp rounded corners."""
    r = min(radius, (u1 - u0) * 0.45, (v1 - v0) * 0.45)
    corners = [
        (u1 - r, v0 + r, -math.pi * 0.5, 0.0),
        (u1 - r, v1 - r, 0.0, math.pi * 0.5),
        (u0 + r, v1 - r, math.pi * 0.5, math.pi),
        (u0 + r, v0 + r, math.pi, math.pi * 1.5),
    ]
    pts = []
    for cu, cv, a0, a1 in corners:
        for s in range(corner_segs + 1):
            a = lerp(a0, a1, s / corner_segs)
            pts.append((cu + r * math.cos(a), cv + r * math.sin(a)))
    return pts


def add_side_poly_slab(bm, side: int, yz_pts, proud_out: float, embed_in: float, mat_idx: int,
                       x_fn=body_half_width_at_z, smooth_rim: bool = True):
    """
    Closed solid prism mounted flush against the slightly raked car side wall.
    Outer face follows `side * (x_fn(z) + proud_out)`, inner face embeds inside shell.
    """
    n = len(yz_pts)
    outer = [bm.verts.new((side * (x_fn(z) + proud_out), y, z)) for (y, z) in yz_pts]
    inner = [bm.verts.new((side * (x_fn(z) - embed_in), y, z)) for (y, z) in yz_pts]
    # Center vertex fan avoids long skinny n-gon triangulation issues across curved/raked side walls
    try:
        f_out = bm.faces.new(outer if side > 0 else list(reversed(outer)))
        f_out.material_index = mat_idx
        f_out.smooth = False
        f_in = bm.faces.new(list(reversed(inner)) if side > 0 else inner)
        f_in.material_index = mat_idx
        f_in.smooth = False
    except ValueError:
        pass
    for i in range(n):
        ni = (i + 1) % n
        if side > 0:
            add_quad(bm, inner[i], inner[ni], outer[ni], outer[i], mat_idx, smooth=smooth_rim)
        else:
            add_quad(bm, outer[i], outer[ni], inner[ni], inner[i], mat_idx, smooth=smooth_rim)


def add_nose_curved_grid_slab(bm, x_fn_uv, z_fn_uv, nu: int, nv: int, proud: float, embed: float,
                              mat_idx: int, smooth: bool = True):
    """
    Closed curved solid slab conformed tightly to `nose_y_at(x, z)` along its exact
    outward surface normal! Handles arbitrary trapezoids, angled headlight housings,
    windscreen panes, and badges with ZERO gaps or edge stair-stepping.
    """
    front = []
    back = []
    for iv in range(nv + 1):
        v = iv / nv
        frow = []
        brow = []
        for iu in range(nu + 1):
            u = iu / nu
            x = x_fn_uv(u, v)
            z = z_fn_uv(u, v)
            y = nose_y_at(x, z)
            n = nose_normal_at(x, z)
            pf = mathutils.Vector((x, y, z)) + n * proud
            pb = mathutils.Vector((x, y, z)) - n * embed
            frow.append(bm.verts.new(pf))
            brow.append(bm.verts.new(pb))
        front.append(frow)
        back.append(brow)

    for iv in range(nv):
        for iu in range(nu):
            add_quad(bm, front[iv][iu], front[iv][iu + 1], front[iv + 1][iu + 1], front[iv + 1][iu], mat_idx, smooth=smooth)
            add_quad(bm, back[iv][iu + 1], back[iv][iu], back[iv + 1][iu], back[iv + 1][iu + 1], mat_idx, smooth=False)

    # Perimeter thickness rim
    for iu in range(nu):
        add_quad(bm, back[0][iu], back[0][iu + 1], front[0][iu + 1], front[0][iu], mat_idx, smooth=False)
        add_quad(bm, front[nv][iu], front[nv][iu + 1], back[nv][iu + 1], back[nv][iu], mat_idx, smooth=False)
    for iv in range(nv):
        add_quad(bm, back[iv + 1][0], back[iv][0], front[iv][0], front[iv + 1][0], mat_idx, smooth=False)
        add_quad(bm, front[iv + 1][nu], front[iv][nu], back[iv][nu], back[iv + 1][nu], mat_idx, smooth=False)


def add_nose_curved_poly_slab(bm, xz_pts, proud: float, embed: float, mat_idx: int, smooth: bool = False):
    """Closed curved polygon slab conformed to the exact C951 front nose surface."""
    n = len(xz_pts)
    cx = sum(p[0] for p in xz_pts) / n
    cz = sum(p[1] for p in xz_pts) / n
    cn = nose_normal_at(cx, cz)
    c_base = mathutils.Vector((cx, nose_y_at(cx, cz), cz))
    vc_f = bm.verts.new(c_base + cn * proud)
    vc_b = bm.verts.new(c_base - cn * embed)

    vf, vb = [], []
    for x, z in xz_pts:
        nn = nose_normal_at(x, z)
        pb = mathutils.Vector((x, nose_y_at(x, z), z))
        vf.append(bm.verts.new(pb + nn * proud))
        vb.append(bm.verts.new(pb - nn * embed))

    for i in range(n):
        ni = (i + 1) % n
        try:
            ff = bm.faces.new((vc_f, vf[i], vf[ni]))
            ff.material_index = mat_idx
            ff.smooth = smooth
            fb = bm.faces.new((vc_b, vb[ni], vb[i]))
            fb.material_index = mat_idx
            fb.smooth = False
        except ValueError:
            pass
        add_quad(bm, vb[i], vb[ni], vf[ni], vf[i], mat_idx, smooth=False)


def add_nose_lens_disc(bm, cx: float, cz: float, rx: float, rz: float, proud_rim: float,
                       proud_lens: float, segs: int, mat_rim: int, mat_lens: int, tilt_rad: float = 0.0):
    """Beveled circular/oval LED projector headlight unit nestled flush on the curved nose."""
    ct, st = math.cos(tilt_rad), math.sin(tilt_rad)
    rim_pts = []
    lens_pts = []
    for k in range(segs):
        a = 2.0 * math.pi * k / segs
        lx, lz = rx * math.cos(a), rz * math.sin(a)
        px = cx + lx * ct - lz * st
        pz = cz + lx * st + lz * ct
        rim_pts.append((px, pz))
        lx2, lz2 = rx * 0.78 * math.cos(a), rz * 0.78 * math.sin(a)
        lens_pts.append((cx + lx2 * ct - lz2 * st, cz + lx2 * st + lz2 * ct))
    add_nose_curved_poly_slab(bm, rim_pts, proud=proud_rim, embed=0.015, mat_idx=mat_rim, smooth=True)
    add_nose_curved_poly_slab(bm, lens_pts, proud=proud_lens, embed=0.005, mat_idx=mat_lens, smooth=True)


# ---------------------------------------------------------------------------
# 1. Watertight Carbody Shell (with authentic sculpted C951 nose!)
# ---------------------------------------------------------------------------
def build_carbody_shell(bm, is_cab: bool, mi: dict):
    """
    Lofts the full Bombardier MOVIA C951 welded-aluminum body shell.
    - Closed mirrored cross-section loop built from bottom center -> +X side -> top center -> -X side.
    - Cab car front (-Y) merges smoothly from straight flanks (Y=-9.25) across a flat-tapered
      Bombardier MOVIA cheek into a crisp rounded corner fillet and a watertight 15-column curved
      front nose shell with exact sweeping royal-blue + teal DTL livery stripes!
    """
    ref_half = build_side_z_samples(1.0)
    nh = len(ref_half)
    # Full closed loop indices: 0..nh-1 (+X ascending), nh..2*nh-3 (-X descending)
    n_prof = 2 * nh - 2

    def make_ring_coords(y_base: float, w_scale: float, u_flank: float, is_nose_front: bool = False,
                         t_nose: float = 1.0, end_chamfer: bool = False):
        half = build_side_z_samples(u_flank)
        coords = []
        bands = []

        def sample_pt(sx_sign: float, x_raw: float, z_raw: float):
            if end_chamfer:
                x = sx_sign * x_raw * 0.986
                z = z_raw - (0.032 if z_raw > 3.12 else 0.0)
                return (x, y_base, z)
            if is_nose_front:
                x = sx_sign * front_face_half_w(z_raw) * (x_raw / max(1e-4, body_half_width_at_z(z_raw)) if abs(x_raw) > 1e-4 else 0.0)
                if z_raw <= FLOOR_Z + 1e-4:
                    x = sx_sign * x_raw * 0.845
                return (x, nose_y_at(x, z_raw), z_raw)
            # Intermediate nose cheek station interpolating smoothly from front edge to straight join
            xf_ratio = (x_raw / max(1e-4, body_half_width_at_z(z_raw))) if z_raw > FLOOR_Z + 1e-4 else 0.845
            xf = sx_sign * (front_face_half_w(z_raw) * xf_ratio if z_raw > FLOOR_Z + 1e-4 else x_raw * 0.845)
            yf = nose_y_at(xf, z_raw)
            xj = sx_sign * x_raw
            yj = CAB_NOSE_JOIN_Y
            # Width turns tightly around the crisp MOVIA corner fillet then stays flat-tapered
            w_blend = 1.0 - (1.0 - t_nose) ** 2.35
            # Slight downward forehead rounding right behind roof brow
            z_drop = 0.0
            if z_raw > 3.12:
                ru = (z_raw - 3.12) / (ROOF_CROWN_Z - 3.12)
                z_drop = 0.018 * math.sin(t_nose * math.pi) * (ru ** 1.3)
            x = lerp(xf, xj, w_blend)
            y = lerp(yf, yj, t_nose)
            return (x, y, z_raw - z_drop)

        for i in range(nh):
            xr, zr, b = half[i]
            coords.append(sample_pt(+1.0, xr, zr))
            bands.append(b)
        for i in range(nh - 2, 0, -1):
            xr, zr, _ = half[i]
            # Descending segment from i down to i-1 uses band of i-1
            b_prev = half[i - 1][2]
            coords.append(sample_pt(-1.0, xr, zr))
            bands.append(b_prev)
        return coords, bands

    rings = []      # list of (bm_verts, bands, is_smooth_zone, station_tag)
    if is_cab:
        # 10 carefully distributed nose cheek stations (tighter near crisp corner fillet!)
        nose_ts = [0.00, 0.035, 0.085, 0.16, 0.27, 0.40, 0.54, 0.69, 0.84, 1.00]
        for idx, t in enumerate(nose_ts):
            # Livery stripes stay low around corner fillet, then sweep gracefully upward across flat cheek!
            u_flank = clamp((t - 0.08) / 0.84, 0.0, 1.0)
            coords, bands = make_ring_coords(
                CAB_NOSE_JOIN_Y, 1.0, u_flank,
                is_nose_front=(idx == 0), t_nose=t,
            )
            tag = "corner_pillar" if idx < 2 else ("cab_cheek" if idx < len(nose_ts) - 1 else "body")
            rings.append(([bm.verts.new(c) for c in coords], bands, True, tag))

        # Straight carbody stations + crisp rear bulkhead chamfer
        body_ys = [-4.5, 0.0, 4.5, CAB_REAR_BULK_Y - 0.11, CAB_REAR_BULK_Y]
        for idx, y in enumerate(body_ys):
            is_end = idx == len(body_ys) - 1
            coords, bands = make_ring_coords(y, 1.0, 1.0, end_chamfer=is_end)
            rings.append(([bm.verts.new(c) for c in coords], bands, is_end, "body"))
    else:
        body_ys = [-MID_BULK_Y, -MID_BULK_Y + 0.11, -5.2, 0.0, 5.2, MID_BULK_Y - 0.11, MID_BULK_Y]
        for idx, y in enumerate(body_ys):
            is_end = idx in (0, len(body_ys) - 1)
            coords, bands = make_ring_coords(y, 1.0, 1.0, end_chamfer=is_end)
            rings.append(([bm.verts.new(c) for c in coords], bands, is_end, "body"))

    # Connect longitudinal loft rings
    for r_i in range(len(rings) - 1):
        r0, bands0, sm0, tag0 = rings[r_i]
        r1, bands1, sm1, tag1 = rings[r_i + 1]
        is_nose_seg = is_cab and r_i < 9
        for i in range(n_prof):
            ni = (i + 1) % n_prof
            mkey = bands0[i]
            # Sculpted white A-pillar frame collar right on the front corner fillet & white aerodynamic roof brow
            if is_cab and r_i in (0, 1) and mkey == "mask":
                mkey = "body"
            if is_cab and r_i in (0, 1, 2, 3) and mkey == "roof":
                mkey = "body"
            # Small white cheek bridge right behind cab side observation window before Door 1
            if is_cab and r_i in (7, 8) and mkey == "mask":
                mkey = "body"
            smooth_q = (mkey in ("roof", "skirt")) or is_nose_seg or sm0 or sm1
            add_quad(bm, r0[i], r0[ni], r1[ni], r1[i], mi[mkey], smooth=smooth_q)

    # Watertight sculpted curved front cab grid (shares exact outer edge verts with rings[0]!)
    if is_cab:
        front_ring = rings[0][0]
        half0 = build_side_z_samples(0.0)
        nx = 12  # 12 columns across front face -> smooth taut Bombardier MOVIA curvature
        # Non-uniform symmetric parameter s in [-1..+1] denser near rounded outer cheeks
        u_cols = [-1.0, -0.89, -0.76, -0.60, -0.44, -0.22, 0.0, 0.22, 0.44, 0.60, 0.76, 0.89, 1.0]
        grid = []  # grid[row_i][col_j] for row_i = 0..nh-1 (bottom -> top)
        for ri in range(nh):
            _, zr, band = half0[ri]
            v_right = front_ring[ri]
            v_left = front_ring[0] if ri == 0 else (front_ring[nh - 1] if ri == nh - 1 else front_ring[n_prof - ri])
            if ri in (0, nh - 1):
                grid.append([v_right] * len(u_cols))
                continue
            xr_edge = v_right.co.x
            row = []
            for cj, s in enumerate(u_cols):
                if cj == 0:
                    row.append(v_left)
                elif cj == len(u_cols) - 1:
                    row.append(v_right)
                else:
                    x = s * xr_edge
                    row.append(bm.verts.new((x, nose_y_at(x, zr), zr)))
            grid.append(row)

        for ri in range(nh - 1):
            band = half0[ri][2]
            za, zb = half0[ri][1], half0[ri + 1][1]
            zmid = 0.5 * (za + zb)
            for cj in range(nx):
                v_bl = grid[ri][cj]
                v_br = grid[ri][cj + 1]
                v_tr = grid[ri + 1][cj + 1]
                v_tl = grid[ri + 1][cj]
                xmid = 0.25 * (v_bl.co.x + v_br.co.x + v_tr.co.x + v_tl.co.x)
                # Assign authentic C951 front livery materials directly on the curved shell
                if band == "roof":
                    # Sleek bright white aerodynamic cab forehead fairing over windscreen
                    mkey = "body"
                elif band == "mask":
                    # Crisp white sculpted A-pillar outer edge framing the trapezoidal black visor
                    mask_hw = lerp(1.16, 1.00, clamp((zmid - WAIST_Z) / (WIN_TOP_Z - WAIST_Z), 0.0, 1.0))
                    mkey = "mask" if abs(xmid) <= mask_hw else "body"
                else:
                    mkey = band
                add_quad(bm, v_bl, v_br, v_tr, v_tl, mi[mkey], smooth=True)
    else:
        # Cap mid car front coupling bulkhead
        try:
            f_fr = bm.faces.new(list(reversed(rings[0][0])))
            f_fr.material_index = mi["skirt"]
        except ValueError:
            pass

    # Cap rear coupling bulkhead (both cab and mid cars)
    try:
        f_rr = bm.faces.new(rings[-1][0])
        f_rr.material_index = mi["skirt"]
    except ValueError:
        pass


# ---------------------------------------------------------------------------
# 2. Iconic Bombardier MOVIA C951 Sculpted Front Cab Details (-Y)
# ---------------------------------------------------------------------------
def add_c951_front_cab(bm, mi: dict):
    """
    Distinctive real-world Bombardier MOVIA C951 front face features:
      - Sleek trapezoidal gloss-black upper glass mask with crisp rounded upper/lower corners
      - Wide panoramic driverless center detrainment door windscreen + narrow swept side panes
      - Single diagonal dark windshield wiper on central detrainment glass
      - Subtle compact amber LED train run-number display at viewer's TOP-LEFT of visor
        (NOT a giant centered yellow bar!)
      - Crisp vertical emergency detrainment door hairline seams through lower white apron
      - Central LTA emblem plaque + slim brushed-silver Bombardier nameplate bar
      - Iconic upward-sweeping angular dark-bezel headlight/taillight clusters with dual
        warm-white circular LED projectors, inboard ruby-red LED taillight, and DRL accent
      - Recessed dark coupler bay, obstacle deflector skirt, & detailed Scharfenberg coupler
      - Tapered flush side cab observation windows on both -X and +X flat cheeks
    """
    # --- A. Crisp trapezoidal gloss-black upper visor frame (eliminates any grid jaggedness) ---
    def visor_x(u, v):
        # Taper slightly inward as v goes from bottom (z=1.685) to top (z=3.045)
        hw = lerp(1.245, 1.045, v ** 0.92)
        return lerp(-hw, hw, u)

    def visor_z(u, v):
        # Subtle signature MOVIA flat-bottom + very gentle crown at brow
        sx = (u - 0.5) * 2.0
        z_bot = 1.685 + 0.018 * (sx ** 2)
        z_top = 3.045 - 0.045 * (sx ** 2)
        return lerp(z_bot, z_top, v)

    add_nose_curved_grid_slab(bm, visor_x, visor_z, nu=8, nv=4, proud=0.010, embed=0.032, mat_idx=mi["mask"], smooth=True)

    # Subtle slim satin-silver brow drip moulding just above the black glass mask
    add_nose_curved_grid_slab(
        bm,
        lambda u, v: lerp(-0.98, 0.98, u),
        lambda u, v: lerp(3.050, 3.082, v) - 0.042 * (((u - 0.5) * 2.0) ** 2),
        nu=8, nv=1, proud=0.014, embed=0.020, mat_idx=mi["trim"], smooth=True,
    )

    # --- B. Panoramic 3-pane driverless front windscreen (large central detrainment glass + side panes) ---
    # Center wide emergency detrainment door glass built on a subdivided curved grid (zero chord dip/notch!)
    def center_win_x(u, v):
        sx = (u - 0.5) * 2.0
        # Crisp subtle rounded corner tuck near v=0 and v=1
        corner = 1.0
        if v < 0.08:
            corner = 0.91 + 0.09 * math.sin((v / 0.08) * math.pi * 0.5)
        elif v > 0.92:
            corner = 0.91 + 0.09 * math.sin(((1.0 - v) / 0.08) * math.pi * 0.5)
        return sx * 0.545 * corner

    def center_win_z(u, v):
        sx = (u - 0.5) * 2.0
        z_bot = 1.792 + 0.006 * (sx ** 2)
        z_top = 2.838 - 0.012 * (sx ** 2)
        return lerp(z_bot, z_top, v)

    add_nose_curved_grid_slab(bm, center_win_x, center_win_z, nu=6, nv=5, proud=0.024, embed=0.006, mat_idx=mi["windshield"], smooth=True)

    # Subtle fine rubber perimeter gasket around center detrainment door glass
    for sx in (-1, 1):
        add_nose_curved_grid_slab(
            bm,
            lambda u, v, s=sx: s * lerp(0.548, 0.578, u) if s > 0 else s * lerp(0.578, 0.548, u),
            lambda u, v: lerp(1.760, 2.870, v),
            nu=1, nv=3, proud=0.025, embed=0.004, mat_idx=mi["seam"], smooth=False,
        )

    # Flanking sleek angled side windscreen panes (left & right symmetrical trapezoids!)
    for sx in (-1, 1):
        def side_pane_x(u, v, s=sx):
            xin = lerp(0.618, 0.608, v)
            xout = lerp(1.168, 0.980, v)
            val = lerp(xin, xout, u)
            return val if s > 0 else -lerp(xout, xin, u)

        def side_pane_z(u, v, s=sx):
            uo = u if s > 0 else (1.0 - u)
            z0 = 1.805 + 0.022 * uo
            z1 = 2.820 - 0.048 * uo
            return lerp(z0, z1, v)

        add_nose_curved_grid_slab(bm, side_pane_x, side_pane_z, nu=4, nv=3, proud=0.024, embed=0.006, mat_idx=mi["windshield"], smooth=True)

    # --- C. Subtle compact amber LED train run-number display (viewer's TOP-LEFT when facing -Y -> X < 0!) ---
    add_nose_curved_grid_slab(
        bm,
        lambda u, v: lerp(-0.920, -0.585, u),
        lambda u, v: lerp(2.875, 2.985, v),
        nu=2, nv=1, proud=0.019, embed=0.006, mat_idx=mi["seam"], smooth=False,
    )
    # 3 crisp compact glowing amber LED digit blocks inside display frame (realistic, NOT a wide yellow bar!)
    for dx0, dx1 in ((-0.880, -0.805), (-0.785, -0.710), (-0.690, -0.615)):
        add_nose_curved_grid_slab(
            bm,
            lambda u, v, a=dx0, b=dx1: lerp(a, b, u),
            lambda u, v: lerp(2.898, 2.962, v),
            nu=1, nv=1, proud=0.026, embed=0.002, mat_idx=mi["led_amber"], smooth=False,
        )

    # --- D. Single diagonal windshield wiper parked across central detrainment glass ---
    w_p0 = mathutils.Vector((-0.02, nose_y_at(-0.02, 1.81), 1.81)) + nose_normal_at(-0.02, 1.81) * 0.036
    w_p1 = mathutils.Vector((0.35, nose_y_at(0.35, 2.38), 2.38)) + nose_normal_at(0.35, 2.38) * 0.036
    w_vec = w_p1 - w_p0
    w_mid = (w_p0 + w_p1) * 0.5
    wq = w_vec.to_track_quat("Z", "Y")
    ret = bmesh.ops.create_cube(
        bm, size=1.0,
        matrix=mathutils.Matrix.Translation(w_mid) @ wq.to_matrix().to_4x4() @ mathutils.Matrix.Diagonal((0.024, 0.022, w_vec.length, 1.0)),
    )
    for v in ret["verts"]:
        for f in v.link_faces:
            f.material_index = mi["seam"]
    # Wiper pivot cap at bottom center of glass
    add_nose_lens_disc(bm, -0.02, 1.80, 0.028, 0.028, proud_rim=0.042, proud_lens=0.044, segs=8, mat_rim=mi["seam"], mat_lens=mi["seam"])

    # --- E. Central Emergency Detrainment Door hairline seams & authentic LTA / Bombardier plaques ---
    for sx in (-1, 1):
        x_s = sx * 0.555
        add_nose_curved_grid_slab(
            bm,
            lambda u, v, xc=x_s: lerp(xc - 0.011, xc + 0.011, u),
            lambda u, v: lerp(0.855, 1.720, v),
            nu=1, nv=4, proud=0.010, embed=0.008, mat_idx=mi["seam"], smooth=False,
        )
    # Lower horizontal ramp hinge seam beneath detrainment door
    add_nose_curved_grid_slab(
        bm,
        lambda u, v: lerp(-0.560, 0.560, u),
        lambda u, v: lerp(0.848, 0.870, v),
        nu=4, nv=1, proud=0.010, embed=0.008, mat_idx=mi["seam"], smooth=False,
    )
    # Central LTA corporate logo emblem plaque on white detrainment door (subtle & crisp!)
    add_nose_curved_grid_slab(
        bm,
        lambda u, v: lerp(-0.115, 0.115, u),
        lambda u, v: lerp(1.375, 1.515, v),
        nu=2, nv=1, proud=0.013, embed=0.006, mat_idx=mi["trim"], smooth=False,
    )
    add_nose_curved_grid_slab(
        bm,
        lambda u, v: lerp(-0.098, 0.020, u),
        lambda u, v: lerp(1.395, 1.495, v),
        nu=1, nv=1, proud=0.019, embed=0.002, mat_idx=mi["dtl_blue"], smooth=False,
    )
    add_nose_curved_grid_slab(
        bm,
        lambda u, v: lerp(0.024, 0.098, u),
        lambda u, v: lerp(1.395, 1.495, v),
        nu=1, nv=1, proud=0.019, embed=0.002, mat_idx=mi["badge_red"], smooth=False,
    )
    # Slim brushed metallic Bombardier badge bar directly below LTA plaque
    add_nose_curved_grid_slab(
        bm,
        lambda u, v: lerp(-0.145, 0.145, u),
        lambda u, v: lerp(1.235, 1.275, v),
        nu=2, nv=1, proud=0.014, embed=0.006, mat_idx=mi["trim"], smooth=False,
    )
    # Tiny flush detrainment door release latch recess (offset right on door)
    add_nose_curved_grid_slab(
        bm,
        lambda u, v: lerp(0.415, 0.485, u),
        lambda u, v: lerp(1.320, 1.370, v),
        nu=1, nv=1, proud=0.011, embed=0.006, mat_idx=mi["seam"], smooth=False,
    )

    # --- F. ICONIC C951 SWEPT / ANGLED LOWER FRONT LED HEADLIGHT & TAILLIGHT CLUSTERS ---
    # Distinctive upward-and-outward triangular/trapezoidal gloss-black recessed pods flanking
    # the white lower nose apron, sitting crisply ABOVE the sweeping blue+teal bumper stripes!
    for sx in (-1, 1):
        def bezel_x(u, v, s=sx):
            # Inner vertical-ish edge canted slightly outward; outer edge wraps crisply onto cheek
            xin = lerp(0.610, 0.655, v)
            xout = lerp(1.245, 1.305, v)
            return lerp(xin, xout, u) if s > 0 else -lerp(xout, xin, u)

        def bezel_z(u, v, s=sx):
            uo = u if s > 0 else (1.0 - u)
            # Sweeps sharply upward toward outer cheek corner!
            z_lo = lerp(1.245, 1.375, uo ** 1.08)
            z_hi = lerp(1.405, 1.625, uo ** 0.96)
            return lerp(z_lo, z_hi, v)

        # Outer dark satin-obsidian angled housing
        add_nose_curved_grid_slab(bm, bezel_x, bezel_z, nu=4, nv=2, proud=0.020, embed=0.028, mat_idx=mi["mask"], smooth=True)

        # Crisp slim brushed-chrome lower accent underline along the angled bezel
        def trim_z(u, v, s=sx):
            uo = u if s > 0 else (1.0 - u)
            z_base = lerp(1.232, 1.362, uo ** 1.08)
            return z_base + v * 0.018

        add_nose_curved_grid_slab(bm, bezel_x, trim_z, nu=4, nv=1, proud=0.024, embed=0.012, mat_idx=mi["trim"], smooth=True)

        # Crisp upper white LED DRL eyebrow whisker hugging top swept outer edge
        def drl_x(u, v, s=sx):
            xin = 0.770
            xout = 1.255
            return lerp(xin, xout, u) if s > 0 else -lerp(xout, xin, u)

        def drl_z(u, v, s=sx):
            uo = u if s > 0 else (1.0 - u)
            z_base = lerp(1.425, 1.568, uo)
            return z_base + v * 0.024

        add_nose_curved_grid_slab(bm, drl_x, drl_z, nu=3, nv=1, proud=0.030, embed=0.004, mat_idx=mi["drl"], smooth=True)

        # Dual circular/oval warm-white LED projector headlight lenses with chrome bezel rings!
        add_nose_lens_disc(
            bm, cx=sx * 1.115, cz=1.468, rx=0.072, rz=0.068,
            proud_rim=0.032, proud_lens=0.039, segs=10,
            mat_rim=mi["trim"], mat_lens=mi["headlight"], tilt_rad=sx * 0.22,
        )
        add_nose_lens_disc(
            bm, cx=sx * 0.905, cz=1.392, rx=0.064, rz=0.060,
            proud_rim=0.032, proud_lens=0.039, segs=10,
            mat_rim=mi["trim"], mat_lens=mi["headlight"], tilt_rad=sx * 0.22,
        )

        # Inboard ruby-red glowing LED taillight / marker cluster (angled wedge matching inner bezel!)
        def tail_x(u, v, s=sx):
            xin = lerp(0.642, 0.678, v)
            xout = lerp(0.790, 0.805, v)
            return lerp(xin, xout, u) if s > 0 else -lerp(xout, xin, u)

        def tail_z(u, v, s=sx):
            uo = u if s > 0 else (1.0 - u)
            z_lo = lerp(1.272, 1.305, uo)
            z_hi = lerp(1.388, 1.430, uo)
            return lerp(z_lo, z_hi, v)

        add_nose_curved_grid_slab(bm, tail_x, tail_z, nu=1, nv=1, proud=0.033, embed=0.004, mat_idx=mi["taillight"], smooth=False)

    # --- G. Tapered flush side cab observation windows on both -X and +X flat cheeks ---
    for sx in (-1, 1):
        # Compute exact surface X along the flat-tapered cab cheek at a given (y, z)
        def cheek_x_at(y: float, z: float) -> float:
            t = clamp((y - nose_y_at(front_face_half_w(z), z)) / (CAB_NOSE_JOIN_Y - nose_y_at(front_face_half_w(z), z)), 0.0, 1.0)
            w_blend = 1.0 - (1.0 - t) ** 2.35
            return lerp(front_face_half_w(z), body_half_width_at_z(z), w_blend)

        # Angled trapezoidal dark bezel + reflective cab side window matching front windshield rake!
        yz_frame = [
            (-10.82, 1.85),
            (-9.82,  1.85),
            (-9.82,  2.82),
            (-10.48, 2.82),
        ]
        # Build 2x2 subdivided curved cheek window so it tracks the subtle curve tightly
        def add_cheek_quad(yz4, proud_o, emb_i, mat_i):
            p_bl, p_br, p_tr, p_tl = yz4
            outer, inner = [], []
            for iv in range(3):
                v = iv / 2.0
                row_o, row_i = [], []
                for iu in range(3):
                    u = iu / 2.0
                    y0 = lerp(p_bl[0], p_br[0], u)
                    y1 = lerp(p_tl[0], p_tr[0], u)
                    z0 = lerp(p_bl[1], p_br[1], u)
                    z1 = lerp(p_tl[1], p_tr[1], u)
                    yy = lerp(y0, y1, v)
                    zz = lerp(z0, z1, v)
                    xx = cheek_x_at(yy, zz)
                    row_o.append(bm.verts.new((sx * (xx + proud_o), yy, zz)))
                    row_i.append(bm.verts.new((sx * (xx - emb_i), yy, zz)))
                outer.append(row_o)
                inner.append(row_i)
            for iv in range(2):
                for iu in range(2):
                    if sx > 0:
                        add_quad(bm, outer[iv][iu], outer[iv][iu + 1], outer[iv + 1][iu + 1], outer[iv + 1][iu], mat_i, smooth=True)
                        add_quad(bm, inner[iv][iu + 1], inner[iv][iu], inner[iv + 1][iu], inner[iv + 1][iu + 1], mat_i, smooth=False)
                    else:
                        add_quad(bm, outer[iv][iu + 1], outer[iv][iu], outer[iv + 1][iu], outer[iv + 1][iu + 1], mat_i, smooth=True)
                        add_quad(bm, inner[iv][iu], inner[iv][iu + 1], inner[iv + 1][iu + 1], inner[iv + 1][iu], mat_i, smooth=False)
            for k in range(2):
                add_quad(bm, inner[0][k], inner[0][k + 1], outer[0][k + 1], outer[0][k], mat_i)
                add_quad(bm, outer[2][k], outer[2][k + 1], inner[2][k + 1], inner[2][k], mat_i)
                add_quad(bm, inner[k + 1][0], inner[k][0], outer[k][0], outer[k + 1][0], mat_i)
                add_quad(bm, outer[k + 1][2], outer[k][2], inner[k][2], inner[k + 1][2], mat_i)

        add_cheek_quad(yz_frame, 0.012, 0.025, mi["seam"])
        yz_glass = [
            (-10.76, 1.90),
            (-9.87,  1.90),
            (-9.87,  2.77),
            (-10.44, 2.77),
        ]
        add_cheek_quad(yz_glass, 0.020, 0.008, mi["windshield"])

    # --- H. Under-bumper recessed coupler apron, swept V-skirt obstacle deflector & Scharfenberg coupler ---
    # Sleek tapered aerodynamic cowcatcher / obstacle deflector skirt conforming under rounded chin
    def_bot = [
        bm.verts.new((-0.62, CAB_NOSE_APEX_Y + 0.36, 0.24)),
        bm.verts.new(( 0.62, CAB_NOSE_APEX_Y + 0.36, 0.24)),
        bm.verts.new(( 1.14, CAB_NOSE_APEX_Y + 0.76, 0.28)),
        bm.verts.new(( 1.24, CAB_NOSE_APEX_Y + 1.32, 0.30)),
        bm.verts.new((-1.24, CAB_NOSE_APEX_Y + 1.32, 0.30)),
        bm.verts.new((-1.14, CAB_NOSE_APEX_Y + 0.76, 0.28)),
    ]
    def_top = [
        bm.verts.new((-0.72, CAB_NOSE_APEX_Y + 0.24, FLOOR_Z + 0.08)),
        bm.verts.new(( 0.72, CAB_NOSE_APEX_Y + 0.24, FLOOR_Z + 0.08)),
        bm.verts.new(( 1.18, CAB_NOSE_APEX_Y + 0.62, FLOOR_Z + 0.08)),
        bm.verts.new(( 1.30, CAB_NOSE_APEX_Y + 1.32, FLOOR_Z + 0.08)),
        bm.verts.new((-1.30, CAB_NOSE_APEX_Y + 1.32, FLOOR_Z + 0.08)),
        bm.verts.new((-1.18, CAB_NOSE_APEX_Y + 0.62, FLOOR_Z + 0.08)),
    ]
    for k in range(6):
        nk = (k + 1) % 6
        add_quad(bm, def_bot[k], def_bot[nk], def_top[nk], def_top[k], mi["skirt"], smooth=False)
    try:
        bm.faces.new(list(reversed(def_bot))).material_index = mi["skirt"]
        bm.faces.new(def_top).material_index = mi["skirt"]
    except ValueError:
        pass
    # Recessed dark coupler housing pocket collar
    add_box(bm, -0.40, 0.40, CAB_NOSE_APEX_Y + 0.14, CAB_NOSE_APEX_Y + 0.48, 0.44, 0.78, mi["hvac_grille"])
    # Compact anti-climber horizontal dark bumper pads flanking coupler pocket
    for sx in (-1, 1):
        xa, xb = sorted((sx * 0.46, sx * 0.80))
        add_box(bm, xa, xb, CAB_NOSE_APEX_Y + 0.16, CAB_NOSE_APEX_Y + 0.42, 0.63, 0.74, mi["bogie"])

    # Detailed 3D Scharfenberg automatic front coupler (exact front tip at Y = -CAB_HALF_L = -11.855!)
    y_tip = -CAB_HALF_L                       # -11.855 m exact!
    y_face = y_tip + 0.055                    # main coupler face plane (-11.800)
    y_head_back = y_face + 0.200              # -11.600
    z_coup = 0.610
    # Tubular draft bar + rubber pivot bellows
    add_cylinder_axis(bm, (0.0, y_head_back + 0.24, z_coup), "Y", 0.50, 0.092, 10, mi["bogie"])
    add_cylinder_axis(bm, (0.0, y_head_back + 0.42, z_coup), "Y", 0.14, 0.140, 10, mi["seam"])
    # Main Scharfenberg mechanical coupler head housing
    add_box(bm, -0.195, 0.195, y_face, y_head_back, z_coup - 0.105, z_coup + 0.105, mi["bogie"], bevel=0.035)
    # Brushed steel mating faceplate
    add_box(bm, -0.165, 0.165, y_face - 0.015, y_face + 0.012, z_coup - 0.082, z_coup + 0.082, mi["trim"], bevel=0.010)
    # Iconic protruding Scharfenberg centering cone (tip touches EXACT y_tip = -11.855!)
    cone_mat = mathutils.Matrix.Translation((-0.078, y_tip + 0.028, z_coup)) @ mathutils.Matrix.Rotation(math.pi * 0.5, 4, "X")
    ret_c = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=10, radius1=0.012, radius2=0.044, depth=0.056, matrix=cone_mat)
    for v in ret_c["verts"]:
        for f in v.link_faces:
            f.material_index = mi["trim"]
            f.smooth = True
    # Matching dark socket funnel on opposite side of faceplate
    add_cylinder_axis(bm, (0.078, y_face - 0.010, z_coup), "Y", 0.028, 0.040, 10, mi["hvac_grille"])
    # Underslung rectangular electrical multi-pin contact box
    add_box(bm, -0.145, 0.145, y_face + 0.020, y_head_back - 0.015, z_coup - 0.195, z_coup - 0.100, mi["skirt"], bevel=0.015)
    add_box(bm, -0.125, 0.125, y_face + 0.008, y_face + 0.025, z_coup - 0.180, z_coup - 0.115, mi["trim"], bevel=0.006)


# ---------------------------------------------------------------------------
# 3. 4 Pairs of Double Plug-Sliding Doors & Panoramic Saloon Windows
# ---------------------------------------------------------------------------
def add_side_doors_and_windows(bm, is_cab: bool, mi: dict):
    """
    Authentic Bombardier MOVIA C951 side layout:
      - 4 pairs of flush BRIGHT WHITE plug-sliding double doors per side (~1.56 m outer span)
        that cleanly segment the continuous gloss-black saloon window ribbon!
      - Royal Blue (#005ec4) + Teal (#00a6a0) horizontal DTL stripes continue smoothly
        across the lower white door leaves.
      - Tall vertical rounded-corner door glass framed in slim dark rubber gaskets.
      - Crisp vertical center seam + outer perimeter shadow seams + gap-filler sill strip.
      - Red LED door-closing status indicator above each doorway on the white header.
      - Wide panoramic rounded-corner tinted saloon windows with slim center vertical mullion.
      - Authentic tiny SBS Transit / Downtown Line graphic badge panel ahead of Door 1 on cab.
    """
    door_w = 1.560
    hw = door_w * 0.5
    if is_cab:
        door_centers = [-6.68, -1.58, 3.52, 8.62]
        y_body_start = CAB_NOSE_JOIN_Y + 0.06
        y_body_end = CAB_REAR_BULK_Y - 0.16
    else:
        door_centers = [-8.13, -2.71, 2.71, 8.13]
        y_body_start = -MID_BULK_Y + 0.16
        y_body_end = MID_BULK_Y - 0.16

    zb0, zb1, zt1 = stripe_band_zs(1.0)  # (1.380, 1.595, 1.715)

    for side in (-1, 1):
        # 1. Four double plug-sliding passenger doors
        for dy in door_centers:
            # Flush bright-white double door leaf slab (proud +0.011 m, clean bevel outline)
            door_poly = rounded_rect_2d(dy - hw, dy + hw, 0.865, 2.910, radius=0.028, corner_segs=1)
            add_side_poly_slab(bm, side, door_poly, proud_out=0.011, embed_in=0.020, mat_idx=mi["door"], smooth_rim=False)

            # Continuing royal-blue & teal DTL waist livery bands across both door leaves
            blue_poly = [(dy - hw + 0.014, zb0), (dy + hw - 0.014, zb0), (dy + hw - 0.014, zb1), (dy - hw + 0.014, zb1)]
            teal_poly = [(dy - hw + 0.014, zb1), (dy + hw - 0.014, zb1), (dy + hw - 0.014, zt1), (dy - hw + 0.014, zt1)]
            add_side_poly_slab(bm, side, blue_poly, proud_out=0.015, embed_in=0.004, mat_idx=mi["dtl_blue"], smooth_rim=False)
            add_side_poly_slab(bm, side, teal_poly, proud_out=0.015, embed_in=0.004, mat_idx=mi["dtl_teal"], smooth_rim=False)

            # Crisp dark vertical rubber center seal seam + outer left/right door pocket seams
            for sy, sw in ((dy - hw, 0.017), (dy, 0.021), (dy + hw, 0.017)):
                seam_poly = [(sy - sw, 0.865), (sy + sw, 0.865), (sy + sw, 2.915), (sy - sw, 2.915)]
                add_side_poly_slab(bm, side, seam_poly, proud_out=0.021, embed_in=0.004, mat_idx=mi["seam"], smooth_rim=False)
            # Crisp top door track shadow line
            top_seam = [(dy - hw - 0.014, 2.900), (dy + hw + 0.014, 2.900), (dy + hw + 0.014, 2.928), (dy - hw - 0.014, 2.928)]
            add_side_poly_slab(bm, side, top_seam, proud_out=0.020, embed_in=0.004, mat_idx=mi["seam"], smooth_rim=False)

            # Twin tall vertical rounded-corner door glass panes + dark rubber gasket bezel
            for leaf in (-1, 1):
                ly = dy + leaf * (hw * 0.505)
                gw = hw * 0.355
                gask = rounded_rect_2d(ly - gw - 0.028, ly + gw + 0.028, 1.855, 2.805, radius=0.068, corner_segs=1)
                pane = rounded_rect_2d(ly - gw, ly + gw, 1.882, 2.778, radius=0.056, corner_segs=2)
                add_side_poly_slab(bm, side, gask, proud_out=0.016, embed_in=0.004, mat_idx=mi["mask"], smooth_rim=False)
                add_side_poly_slab(bm, side, pane, proud_out=0.022, embed_in=0.003, mat_idx=mi["glass"], smooth_rim=False)

            # Real-world C951 platform gap-reduction dark rubber sill strip under doorway
            sill_poly = [(dy - hw + 0.02, 0.790), (dy + hw - 0.02, 0.790), (dy + hw - 0.02, 0.848), (dy - hw + 0.02, 0.848)]
            add_side_poly_slab(bm, side, sill_poly, proud_out=0.020, embed_in=0.010, mat_idx=mi["seam"], smooth_rim=False)

            # Compact glowing red LED door-closing status indicator centered above doorway
            led_poly = [(dy - 0.075, 2.960), (dy + 0.075, 2.960), (dy + 0.075, 3.005), (dy - 0.075, 3.005)]
            add_side_poly_slab(bm, side, led_poly, proud_out=0.018, embed_in=0.005, mat_idx=mi["door_led"], smooth_rim=False)

        # 2. Panoramic tinted saloon windows inside the black segmentation band
        win_spans = []
        # Front end bay window (ahead of Door 1)
        f0 = y_body_start + (0.28 if is_cab else 0.34)
        f1 = door_centers[0] - hw - 0.24
        if f1 - f0 > 0.65:
            win_spans.append((f0, f1, False))
        # Wide central saloon bays between adjacent doors
        for i in range(len(door_centers) - 1):
            w0 = door_centers[i] + hw + 0.24
            w1 = door_centers[i + 1] - hw - 0.24
            win_spans.append((w0, w1, True))
        # Rear end bay window (behind Door 4)
        r0 = door_centers[-1] + hw + 0.24
        r1 = y_body_end - 0.34
        if r1 - r0 > 0.65:
            win_spans.append((r0, r1, False))

        for w0, w1, has_mullion in win_spans:
            # Rounded-corner reflective saloon glass sitting flush inside gloss-black ribbon
            wp = rounded_rect_2d(w0, w1, 1.875, 2.805, radius=0.075, corner_segs=2)
            add_side_poly_slab(bm, side, wp, proud_out=0.015, embed_in=0.012, mat_idx=mi["glass"], smooth_rim=False)
            if has_mullion:
                ym = 0.5 * (w0 + w1)
                mul = [(ym - 0.032, 1.855), (ym + 0.032, 1.855), (ym + 0.032, 2.825), (ym - 0.032, 2.825)]
                add_side_poly_slab(bm, side, mul, proud_out=0.019, embed_in=0.004, mat_idx=mi["mask"], smooth_rim=False)

        # 3. Crisp continuous slim brushed-aluminum lower beltline trim right below black window band
        rail_y0 = y_body_start - 0.06
        rail_y1 = y_body_end + 0.08
        rail_poly = [(rail_y0, 1.765), (rail_y1, 1.765), (rail_y1, 1.792), (rail_y0, 1.792)]
        add_side_poly_slab(bm, side, rail_poly, proud_out=0.009, embed_in=0.008, mat_idx=mi["trim"], smooth_rim=False)

        # 4. Subtle authentic side operator & LTA micro-decals near Door 1 (white lower waist)
        if is_cab:
            # Small SBST red/blue accent plaque + thin "Downtown Line" dark-blue text bar ahead of Door 1
            by = -8.32
            add_side_poly_slab(
                bm, side, [(by - 0.14, 1.15), (by + 0.02, 1.15), (by + 0.02, 1.27), (by - 0.14, 1.27)],
                proud_out=0.011, embed_in=0.005, mat_idx=mi["badge_red"], smooth_rim=False,
            )
            add_side_poly_slab(
                bm, side, [(by + 0.05, 1.18), (by + 0.44, 1.18), (by + 0.44, 1.24), (by + 0.05, 1.24)],
                proud_out=0.011, embed_in=0.005, mat_idx=mi["dtl_blue"], smooth_rim=False,
            )
        # Subtle LTA plaque centered on mid-car white lower waist
        add_side_poly_slab(
            bm, side, [(-0.18, 1.15), (0.04, 1.15), (0.04, 1.27), (-0.18, 1.27)],
            proud_out=0.010, embed_in=0.005, mat_idx=mi["dtl_blue"], smooth_rim=False,
        )
        add_side_poly_slab(
            bm, side, [(0.05, 1.15), (0.18, 1.15), (0.18, 1.27), (0.05, 1.27)],
            proud_out=0.010, embed_in=0.005, mat_idx=mi["badge_red"], smooth_rim=False,
        )


# ---------------------------------------------------------------------------
# 4. Authentic C951 Roof Equipment (2 Streamlined HVAC Pods + Louvers + CBTC)
#    Strictly capped at exact Z = HVAC_CROWN_Z (3.680 m)! No pantograph (750V 3rd rail).
# ---------------------------------------------------------------------------
def add_roof_equipment(bm, is_cab: bool, mi: dict):
    y_start = -8.95 if is_cab else (-MID_BULK_Y + 0.35)
    y_end = (CAB_REAR_BULK_Y - 0.35) if is_cab else (MID_BULK_Y - 0.35)

    # Longitudinal brushed-aluminum cantrail rain gutters / drip strips
    for sx in (-1, 1):
        xa, xb = sorted((sx * 1.345, sx * 1.405))
        add_box(bm, xa, xb, y_start, y_end, 3.135, 3.175, mi["trim"])

    # Low-profile recessed center roof cable trunking running down car length
    add_box(bm, -0.34, 0.34, y_start + 0.45, y_end - 0.20, 3.36, 3.470, mi["roof"])

    # Two authentic low-profile C951 roof-mounted HVAC pods per carriage (crown EXACT 3.680 m!)
    hvac_centers = (-4.05, 5.55) if is_cab else (-5.20, 5.20)
    pod_hl = 2.05   # 4.10 m streamlined unit length
    pod_hw = 0.96   # 1.92 m unit width
    z_base = 3.29   # embeds cleanly into curved barrel roof (zero gap along curved sides!)
    z_top = HVAC_CROWN_Z  # 3.680 m exact!

    for hy in hvac_centers:
        # Sloped/aerodynamic trapezoidal HVAC shroud built cleanly as 4-station loft
        stations = [
            (hy - pod_hl,        pod_hw * 0.86, z_base, z_top - 0.145),
            (hy - pod_hl + 0.38, pod_hw,        z_base, z_top),
            (hy + pod_hl - 0.38, pod_hw,        z_base, z_top),
            (hy + pod_hl,        pod_hw * 0.86, z_base, z_top - 0.145),
        ]
        s_rings = []
        for sy, sw, zb, zt in stations:
            # 6-point chamfered cap cross-section (flat top exact at zt)
            pts = [
                (-sw,        zb),
                ( sw,        zb),
                ( sw,        zt - 0.08),
                ( sw - 0.14, zt),
                (-sw + 0.14, zt),
                (-sw,        zt - 0.08),
            ]
            s_rings.append([bm.verts.new((px, sy, pz)) for px, pz in pts])

        for ri in range(len(s_rings) - 1):
            r0, r1 = s_rings[ri], s_rings[ri + 1]
            for k in range(6):
                nk = (k + 1) % 6
                add_quad(bm, r0[k], r0[nk], r1[nk], r1[k], mi["hvac"], smooth=(k in (2, 4)))
        try:
            f0 = bm.faces.new(list(reversed(s_rings[0])))
            f0.material_index = mi["hvac"]
            f1 = bm.faces.new(s_rings[-1])
            f1.material_index = mi["hvac"]
        except ValueError:
            pass

        # Dark louvered condenser intake grilles along both flanks of HVAC pod
        for sx in (-1, 1):
            xa, xb = sorted((sx * (pod_hw - 0.02), sx * (pod_hw + 0.015)))
            add_box(bm, xa, xb, hy - pod_hl + 0.56, hy + pod_hl - 0.56, 3.435, 3.575, mi["hvac_grille"])
            # Subtle brushed horizontal louver slats across intake bay
            for sl_z in (3.465, 3.505, 3.545):
                add_box(bm, xa, xb + sx * 0.004, hy - pod_hl + 0.58, hy + pod_hl - 0.58, sl_z - 0.008, sl_z + 0.008, mi["hvac"])

        # Twin recessed dark circular condenser exhaust fan grilles flush on HVAC crown (<= 3.680 m!)
        for fy_off in (-0.82, 0.82):
            add_cylinder_axis(bm, (0.0, hy + fy_off, z_top - 0.018), "Z", 0.034, 0.44, 10, mi["hvac_grille"])
            add_cylinder_axis(bm, (0.0, hy + fy_off, z_top - 0.014), "Z", 0.028, 0.14, 8, mi["trim"])

    # Slim central auxiliary ventilation / braking-resistor cover module between the 2 HVAC pods
    mid_y = 0.75 if is_cab else 0.0
    add_box(bm, -0.68, 0.68, mid_y - 1.15, mid_y + 1.15, 3.32, 3.545, mi["hvac"], bevel=0.045)
    add_box(bm, -0.52, 0.52, mid_y - 0.92, mid_y + 0.92, 3.51, 3.556, mi["hvac_grille"])

    # Low-profile CBTC / radio communication shark-fin & dome antennas (capped below 3.66 m!)
    if is_cab:
        # Swept aerodynamic CBTC shark-fin antenna right behind front cab brow
        fin_l = [
            bm.verts.new((-0.022, -8.92, 3.39)),
            bm.verts.new((-0.022, -8.34, 3.39)),
            bm.verts.new((-0.014, -8.38, 3.62)),
            bm.verts.new((-0.014, -8.56, 3.64)),
        ]
        fin_r = [
            bm.verts.new(( 0.022, -8.92, 3.39)),
            bm.verts.new(( 0.022, -8.34, 3.39)),
            bm.verts.new(( 0.014, -8.38, 3.62)),
            bm.verts.new(( 0.014, -8.56, 3.64)),
        ]
        add_quad(bm, fin_l[0], fin_l[1], fin_l[2], fin_l[3], mi["hvac"], smooth=False)
        add_quad(bm, fin_r[1], fin_r[0], fin_r[3], fin_r[2], mi["hvac"], smooth=False)
        for k in range(4):
            nk = (k + 1) % 4
            add_quad(bm, fin_l[nk], fin_l[k], fin_r[k], fin_r[nk], mi["mask"] if k == 3 else mi["hvac"], smooth=False)
        add_cylinder_axis(bm, (-0.42, -7.85, 3.47), "Z", 0.12, 0.10, 8, mi["hvac"])
        add_cylinder_axis(bm, (0.42, -7.85, 3.47), "Z", 0.12, 0.10, 8, mi["hvac"])
        # Small end jumper box at rear roof edge
        add_box(bm, -0.46, 0.46, CAB_REAR_BULK_Y - 1.05, CAB_REAR_BULK_Y - 0.42, 3.35, 3.52, mi["hvac"])
    else:
        add_cylinder_axis(bm, (0.0, -9.20, 3.47), "Z", 0.11, 0.095, 8, mi["hvac"])
        add_cylinder_axis(bm, (0.0, 9.20, 3.47), "Z", 0.11, 0.095, 8, mi["hvac"])


# ---------------------------------------------------------------------------
# 5. Bogies, 8 Beveled Steel Wheels (~1,435 mm gauge) & Underbody Equipment
# ---------------------------------------------------------------------------
def add_bogies_and_underbody(bm, is_cab: bool, mi: dict):
    bogie_ys = (-7.35, 7.95) if is_cab else (-7.70, 7.70)
    half_wb = 1.150  # 2.300 m standard metro bogie wheelbase
    z_axle = WHEEL_FLANGE_R  # exact 0.420 m -> lowest wheel flange touches EXACT Z = 0.000 m!

    for by in bogie_ys:
        # 2 steel axles & 4 beveled steel wheels per bogie (8 wheels per carriage!)
        for ay_off in (-half_wb, half_wb):
            ay = by + ay_off
            add_cylinder_axis(bm, (0.0, ay, z_axle), "X", WHEEL_HALF_GAUGE * 2.04, 0.072, 8, mi["bogie"])
            for side in (-1, 1):
                add_beveled_wheel(bm, side * WHEEL_HALF_GAUGE, ay, z_axle, side, mi)
                # Outboard primary axlebox housing + coil spring pack
                xa, xb = sorted((side * 0.87, side * 1.06))
                add_box(bm, xa, xb, ay - 0.17, ay + 0.17, z_axle - 0.11, z_axle + 0.18, mi["bogie"])
                add_cylinder_axis(bm, (side * 0.96, ay, z_axle + 0.22), "Z", 0.10, 0.085, 8, mi["skirt"])

        # Longitudinal heavy H-frame bogie sidebeams
        for side in (-1, 1):
            xa, xb = sorted((side * 0.88, side * 1.04))
            add_box(bm, xa, xb, by - half_wb - 0.24, by + half_wb + 0.24, 0.46, 0.62, mi["bogie"])
            # Secondary air-spring bolster pod at bogie center
            add_cylinder_axis(bm, (side * 0.96, by, 0.63), "Z", 0.17, 0.23, 8, mi["seam"])
            # Authentic DTL 750V DC third-rail bottom-contact collector shoe beam & insulated paddle
            sc_a, sc_b = sorted((side * 1.04, side * 1.18))
            add_box(bm, sc_a, sc_b, by - 0.44, by + 0.44, 0.31, 0.39, mi["shoe_amber"])
            pd_a, pd_b = sorted((side * 1.16, side * 1.32))
            add_box(bm, pd_a, pd_b, by - 0.22, by + 0.22, 0.28, 0.34, mi["trim"])

        # Twin central cross-bolster transoms & traction motor casing (DM cab car)
        add_box(bm, -0.96, 0.96, by - 0.26, by + 0.26, 0.42, 0.64, mi["bogie"])
        if is_cab:
            for my_off in (-0.64, 0.64):
                add_cylinder_axis(bm, (0.0, by + my_off, z_axle + 0.02), "X", 0.92, 0.21, 8, mi["skirt"])

    # Underbody equipment bay between bogies (symmetric visual balance, rich industrial detail)
    eq_boxes = [
        # (x0, x1, y0, y1, z0, z1, mat)
        (-1.30, -0.22, -4.75, -1.65, 0.26, 0.68, "skirt"),   # VVVF traction inverter enclosure
        ( 0.22,  1.30, -4.75, -1.65, 0.26, 0.68, "skirt"),   # Matching starboard inverter/line breaker
        (-1.26, -0.18, -1.15,  1.65, 0.29, 0.68, "skirt"),   # Auxiliary SIV converter cabinet
        ( 0.18,  1.26, -1.15,  1.65, 0.29, 0.68, "skirt"),   # Battery & control logic enclosure
        (-1.24, -0.24,  2.15,  4.85, 0.28, 0.68, "skirt"),   # Brake chopper / resistor housing
        ( 0.24,  1.24,  2.15,  4.85, 0.28, 0.68, "skirt"),   # Air compressor housing
    ]
    for x0, x1, y0, y1, z0, z1, mk in eq_boxes:
        add_box(bm, x0, x1, y0, y1, z0, z1, mi[mk])
        # Subtle ventilation grille panel on outboard face of every equipment cabinet
        sx = -1 if x0 < 0 else 1
        xe = x0 if sx < 0 else x1
        add_box(bm, xe - sx * 0.01, xe + sx * 0.012, y0 + 0.25, y1 - 0.25, z0 + 0.09, z1 - 0.09, mi["hvac_grille"])

    # Cylindrical compressed-air brake reservoirs tucked centrally between boxes
    for rx in (-0.36, 0.36):
        add_cylinder_axis(bm, (rx, 1.90, 0.42), "Y", 1.10, 0.14, 8, mi["bogie"])
    # Subtle rear end under-floor coupling equipment apron (and front on mid car)
    add_box(bm, -1.15, 1.15, (CAB_REAR_BULK_Y if is_cab else MID_BULK_Y) - 1.35,
            (CAB_REAR_BULK_Y if is_cab else MID_BULK_Y) - 0.08, 0.34, 0.68, mi["skirt"])
    if not is_cab:
        add_box(bm, -1.15, 1.15, -MID_BULK_Y + 0.08, -MID_BULK_Y + 1.35, 0.34, 0.68, mi["skirt"])


# ---------------------------------------------------------------------------
# 6. Arched Multi-Pleat Rubber Accordion Gangway Bellows
# ---------------------------------------------------------------------------
def add_pleated_gangway(bm, y_bulk: float, direction: float, mi: dict):
    """
    Wide open-gangway arched rubber accordion bellows extending EXACTLY `GANGWAY_LEN` (0.450 m)
    from `y_bulk` along `direction` (+1.0 or -1.0).
    """
    n_pleats = 5
    gw_w = 1.180
    gw_z_bot = 0.860
    gw_z_sh = 2.660
    gw_z_top = 3.090
    arch_segs = 8

    def build_arch_loop(scale_out: float):
        w = gw_w * scale_out
        zt = gw_z_top - (1.0 - scale_out) * 0.16
        zb = gw_z_bot + (1.0 - scale_out) * 0.08
        zs = gw_z_sh
        pts = [(-w, zb), (w, zb)]
        for k in range(arch_segs + 1):
            ang = math.pi * (k / arch_segs)  # 0 (right) -> pi (left)
            px = w * math.cos(ang)
            pz = zs + (zt - zs) * math.sin(ang)
            pts.append((px, pz))
        return pts

    # Longitudinal stations: attach collar -> 5 sharp outer/inner accordion folds -> flat mating face
    step = (GANGWAY_LEN - 0.030) / n_pleats
    stations = [(y_bulk - direction * 0.030, 1.00, "gang_out")]
    for p in range(n_pleats):
        y0 = y_bulk + direction * (p * step)
        y_mid = y0 + direction * (step * 0.50)
        y1 = y0 + direction * step
        stations.append((y0,    1.015, "gang_out"))
        stations.append((y_mid, 0.915, "gang_in"))
        if p == n_pleats - 1:
            stations.append((y1, 1.005, "gang_out"))
    # Exact mating frame ending at y_bulk + direction * GANGWAY_LEN!
    y_end = y_bulk + direction * GANGWAY_LEN
    stations.append((y_end, 0.995, "trim"))

    rings = []
    for sy, sc, _ in stations:
        loop = build_arch_loop(sc)
        rings.append([bm.verts.new((px, sy, pz)) for px, pz in loop])

    m_loop = len(rings[0])
    for ri in range(len(rings) - 1):
        r0, r1 = rings[ri], rings[ri + 1]
        mk = stations[ri + 1][2]
        for k in range(m_loop):
            nk = (k + 1) % m_loop
            if direction > 0:
                add_quad(bm, r0[k], r0[nk], r1[nk], r1[k], mi[mk], smooth=(k >= 2))
            else:
                add_quad(bm, r0[nk], r0[k], r1[k], r1[nk], mi[mk], smooth=(k >= 2))

    # Solid dark recessed bulkhead cap at exact end face
    try:
        cap = bm.faces.new(rings[-1] if direction > 0 else list(reversed(rings[-1])))
        cap.material_index = mi["gang_in"]
    except ValueError:
        pass


# ---------------------------------------------------------------------------
# Build & Export One Carriage
# ---------------------------------------------------------------------------
def build_and_export(is_cab: bool, out_path: str):
    label = "c951_cab" if is_cab else "c951_mid"
    mesh = bpy.data.meshes.new(label)
    obj = bpy.data.objects.new(label, mesh)
    bpy.context.scene.collection.objects.link(obj)

    mat_bank = create_material_bank()
    mat_keys = list(mat_bank.keys())
    mi = {k: i for i, k in enumerate(mat_keys)}
    for k in mat_keys:
        mesh.materials.append(mat_bank[k])

    bm = bmesh.new()
    build_carbody_shell(bm, is_cab, mi)
    add_side_doors_and_windows(bm, is_cab, mi)
    add_roof_equipment(bm, is_cab, mi)
    add_bogies_and_underbody(bm, is_cab, mi)

    if is_cab:
        add_c951_front_cab(bm, mi)
        add_pleated_gangway(bm, CAB_REAR_BULK_Y, +1.0, mi)
    else:
        add_pleated_gangway(bm, -MID_BULK_Y, -1.0, mi)
        add_pleated_gangway(bm, +MID_BULK_Y, +1.0, mi)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    # Smooth curved noses, roofs & wheels; crisp flat doors, louvers, beams & window edges
    mod = obj.modifiers.new(name="EdgeSplit", type="EDGE_SPLIT")
    mod.split_angle = math.radians(42.0)
    mod.use_edge_angle = True

    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=False,
        export_apply=True,
        export_materials="EXPORT",
        export_normals=True,
    )

    deps = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(deps).to_mesh()
    tri_count = sum(max(1, len(p.vertices) - 2) for p in ev.polygons)
    xs = [v.co.x for v in ev.vertices]
    ys = [v.co.y for v in ev.vertices]
    zs = [v.co.z for v in ev.vertices]
    obj.evaluated_get(deps).to_mesh_clear()

    size_kb = os.path.getsize(out_path) / 1024.0
    print(
        f"EXPORTED {os.path.basename(out_path):26s} | {tri_count:5d} tris | {size_kb:6.1f} KB | "
        f"X[{min(xs):+.3f}..{max(xs):+.3f}] ({max(xs)-min(xs):.3f}m) "
        f"Y[{min(ys):+.3f}..{max(ys):+.3f}] ({max(ys)-min(ys):.3f}m) "
        f"Z[{min(zs):+.3f}..{max(zs):+.3f}] ({max(zs)-min(zs):.3f}m)"
    )

    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    for m in mat_bank.values():
        bpy.data.materials.remove(m)


# ---------------------------------------------------------------------------
# Studio Cycles Preview Renderer (re-imports Z-up GLBs with (-pi/2, 0, 0)!)
# ---------------------------------------------------------------------------
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_zup_glb(filepath: str, y_offset: float):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=filepath)
    added = [o for o in bpy.data.objects if o not in before]
    roots = [o for o in added if o.parent is None]
    for r in roots:
        # Blender's glTF importer assumes Y-up glTF and rotates +90 X; negate to restore Z-up!
        r.rotation_mode = "XYZ"
        r.rotation_euler = (r.rotation_euler.x - math.pi * 0.5, r.rotation_euler.y, r.rotation_euler.z)
        r.location.y += y_offset
    bpy.context.view_layer.update()
    # Verify actual world bounds after re-import correction
    wxs, wys, wzs = [], [], []
    for o in added:
        if o.type == "MESH":
            for c in o.bound_box:
                wp = o.matrix_world @ mathutils.Vector(c)
                wxs.append(wp.x)
                wys.append(wp.y)
                wzs.append(wp.z)
    print(
        f"RE-IMPORTED {os.path.basename(filepath):24s} @ Y={y_offset:+.3f} | "
        f"World X[{min(wxs):+.3f}..{max(wxs):+.3f}] Y[{min(wys):+.3f}..{max(wys):+.3f}] Z[{min(wzs):+.3f}..{max(wzs):+.3f}]"
    )
    return added


def point_camera_at(cam_obj, target):
    direction = mathutils.Vector(target) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def render_studio_views(hero_path: str, diag_front_path: str = None, diag_right_path: str = None):
    clear_scene()
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 40
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
    scene.view_settings.exposure = -0.15

    # Clean bright daylight studio sky
    world = bpy.data.worlds.new("StudioSky")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out_n = nt.nodes.new("ShaderNodeOutputWorld")
    bg_n = nt.nodes.new("ShaderNodeBackground")
    sky_n = nt.nodes.new("ShaderNodeTexSky")
    sky_n.sky_type = "NISHITA" if "NISHITA" in [i.identifier for i in sky_n.bl_rna.properties["sky_type"].enum_items] else "PREETHAM"
    if hasattr(sky_n, "sun_elevation"):
        sky_n.sun_elevation = math.radians(32.0)
    if hasattr(sky_n, "sun_rotation"):
        sky_n.sun_rotation = math.radians(142.0)
    bg_n.inputs["Strength"].default_value = 0.55
    nt.links.new(sky_n.outputs["Color"], bg_n.inputs["Color"])
    nt.links.new(bg_n.outputs["Background"], out_n.inputs["Surface"])

    # Studio concrete apron floor + subtle viaduct plinth + gleaming steel rails (zero Z-fighting!)
    bpy.ops.mesh.primitive_plane_add(size=200.0, location=(0.0, 10.0, -0.09))
    floor = bpy.context.active_object
    fmat = make_pbr_mat("StudioFloor", (0.42, 0.44, 0.48), rough=0.78, metal=0.02, emit=0.0)
    floor.data.materials.append(fmat)

    rmat = make_pbr_mat("RailSteel", (0.58, 0.60, 0.64), rough=0.26, metal=0.82, emit=0.0)
    tmat = make_pbr_mat("ConcretePlinth", (0.28, 0.30, 0.33), rough=0.86, metal=0.0, emit=0.0)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 10.0, -0.055), scale=(3.4, 92.0, 0.068))
    bpy.context.active_object.data.materials.append(tmat)
    for rx in (-WHEEL_HALF_GAUGE, WHEEL_HALF_GAUGE):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(rx, 10.0, -0.008), scale=(0.072, 92.0, 0.052))
        bpy.context.active_object.data.materials.append(rmat)

    # Key sun lamp + soft studio fill + rim light
    sun_d = bpy.data.lights.new("KeySun", type="SUN")
    sun_d.energy = 2.8
    sun_d.angle = math.radians(2.2)
    sun_d.color = (1.0, 0.97, 0.92)
    sun_o = bpy.data.objects.new("KeySun", sun_d)
    sun_o.rotation_euler = (math.radians(52.0), math.radians(10.0), math.radians(222.0))
    scene.collection.objects.link(sun_o)

    fill_d = bpy.data.lights.new("FillArea", type="AREA")
    fill_d.energy = 420.0
    fill_d.size = 12.0
    fill_d.color = (0.82, 0.90, 1.0)
    fill_o = bpy.data.objects.new("FillArea", fill_d)
    fill_o.location = (11.0, -18.0, 6.5)
    point_camera_at(fill_o, (0.0, -4.0, 1.8))
    scene.collection.objects.link(fill_o)

    # Re-import our freshly exported Z-up .glb pair coupled at Y=0 and Y=23.225!
    import_zup_glb(CAB_OUT, 0.0)
    import_zup_glb(MID_OUT, 23.225)

    cam_d = bpy.data.cameras.new("HeroCam")
    cam_d.lens = 42.0
    cam_d.clip_end = 400.0
    cam_o = bpy.data.objects.new("HeroCam", cam_d)
    scene.collection.objects.link(cam_o)
    scene.camera = cam_o

    # 1. Main 1280x720 3/4 front-side hero studio close-up (shows sculpted nose + full cab + coupled mid!)
    cam_o.location = (-8.1, -21.0, 3.85)
    point_camera_at(cam_o, (0.15, -2.2, 1.75))
    scene.render.filepath = hero_path
    bpy.ops.render.render(write_still=True)

    # 2. Optional close straight-on front face check (640x480 fast diagnostic)
    if diag_front_path:
        scene.render.resolution_x = 960
        scene.render.resolution_y = 640
        scene.cycles.samples = 24
        cam_d.lens = 58.0
        cam_o.location = (0.0, -18.6, 2.05)
        point_camera_at(cam_o, (0.0, -11.4, 1.82))
        scene.render.filepath = diag_front_path
        bpy.ops.render.render(write_still=True)

    # 3. Optional opposite (+X) 3/4 close-up check to verify mirror symmetry & coupled gangway seal!
    if diag_right_path:
        scene.render.resolution_x = 960
        scene.render.resolution_y = 540
        scene.cycles.samples = 24
        cam_d.lens = 38.0
        cam_o.location = (9.6, -20.8, 4.8)
        point_camera_at(cam_o, (0.0, 1.2, 1.85))
        scene.render.filepath = diag_right_path
        bpy.ops.render.render(write_still=True)


def main():
    clear_scene()
    build_and_export(True, CAB_OUT)
    build_and_export(False, MID_OUT)

    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    hero_path = None
    diag_front = None
    diag_right = None
    i = 0
    while i < len(argv):
        if argv[i] == "--render" and i + 1 < len(argv):
            hero_path = argv[i + 1]
            i += 2
        elif argv[i] == "--diag-front" and i + 1 < len(argv):
            diag_front = argv[i + 1]
            i += 2
        elif argv[i] == "--diag-right" and i + 1 < len(argv):
            diag_right = argv[i + 1]
            i += 2
        else:
            i += 1

    if hero_path:
        os.makedirs(os.path.dirname(os.path.abspath(hero_path)), exist_ok=True)
        render_studio_views(hero_path, diag_front, diag_right)


if __name__ == "__main__":
    main()
