r"""
Exports the personalized per-line Singapore MRT train models from Blender (`mrt model.blend`)
into clean, Google Maps `Model3DElement`-ready binary glTF 2.0 (.glb) assets in `public/models/`.

Usage:
  blender --background "d:\Blender Recources\Blender Saves\mrt model.blend" --python scripts/export-blender-trains.py

Coordinate transform applied during export (in memory only — never modifies source .blend):
  - Centers each carriage horizontally at (0, 0) and rests bottom on Z = 0.0
  - Rotates +90 deg around Z so front nose (+X in Blender) points to +Y (North/Forward)
  - Uniformly scales from 8.32 Blender units -> 21.6 m realistic SG MRT carriage length
  - Adds subtle daylight fill emission (0.20) so shaded faces stay readable in Google Maps 3D
    (which has no IBL cubemap) and bright warm emission on headlight `light` material
  - Exports Z-up (`export_yup=False`) matching Google Maps Model3DElement ENU orientation
"""

import math
import os
import bpy
import mathutils

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "public", "models"))
os.makedirs(OUT_DIR, exist_ok=True)

# Clean old generated .glb models so public/models/ only holds the personalized Blender exports
for fname in os.listdir(OUT_DIR):
    if fname.endswith(".glb"):
        os.remove(os.path.join(OUT_DIR, fname))

TARGET_LENGTH_M = 21.6

EXPORTS = [
    ("r151 pilot", "mrt-r151-cab.glb"),
    ("r151 passenger", "mrt-r151-mid.glb"),
    ("c951 driver", "mrt-c951-cab.glb"),
    ("c951 trailer", "mrt-c951-mid.glb"),
    ("c851e front circle", "mrt-c851e-ccl-cab.glb"),
    ("c851e middle circle", "mrt-c851e-ccl-mid.glb"),
    ("c851e front purple", "mrt-c851e-nel-cab.glb"),
    ("c851e middle purple", "mrt-c851e-nel-mid.glb"),
    ("t251 driver", "mrt-t251-cab.glb"),
    ("t251 trailer", "mrt-t251-mid.glb"),
]

# Enhance materials in-memory for crisp daylight rendering inside Google Maps Model3DElement
for mat in bpy.data.materials:
    if not mat.node_tree:
        continue
    mat.use_backface_culling = False
    for node in mat.node_tree.nodes:
        if node.type == "BSDF_PRINCIPLED":
            bc = node.inputs["Base Color"].default_value
            node.inputs["Metallic"].default_value = 0.04
            node.inputs["Roughness"].default_value = 0.52
            if "Emission Color" in node.inputs and "Emission Strength" in node.inputs:
                node.inputs["Emission Color"].default_value = (bc[0], bc[1], bc[2], 1.0)
                if mat.name.lower() == "light":
                    node.inputs["Emission Strength"].default_value = 1.0
                else:
                    node.inputs["Emission Strength"].default_value = 0.22


def export_single_car(obj_name: str, out_filename: str):
    src_obj = bpy.data.objects.get(obj_name)
    if src_obj is None:
        raise RuntimeError(f"Object '{obj_name}' not found in blend file!")

    # Duplicate object + mesh data cleanly so transforms don't affect anything else
    dup = src_obj.copy()
    dup.data = src_obj.data.copy()
    bpy.context.scene.collection.objects.link(dup)

    bpy.ops.object.select_all(action="DESELECT")
    dup.select_set(True)
    bpy.context.view_layer.objects.active = dup

    # Apply existing object transforms & modifiers cleanly
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Compute exact bounding box in world coordinates
    verts = [v.co for v in dup.data.vertices]
    min_x = min(v.x for v in verts)
    max_x = max(v.x for v in verts)
    min_y = min(v.y for v in verts)
    max_y = max(v.y for v in verts)
    min_z = min(v.z for v in verts)
    max_z = max(v.z for v in verts)

    cx = (min_x + max_x) * 0.5
    cy = (min_y + max_y) * 0.5
    raw_len = max(0.01, max_x - min_x)
    scale_factor = TARGET_LENGTH_M / raw_len

    # Transform every vertex:
    # 1. Center horizontally at (0, 0), rest bottom on Z = 0
    # 2. Rotate +90 deg around Z so nose (+X) -> +Y (Forward / North)
    # 3. Uniformly scale to 21.6 m Singapore MRT carriage length
    rot_z_90 = mathutils.Matrix.Rotation(math.radians(90.0), 3, "Z")
    for v in dup.data.vertices:
        p = mathutils.Vector((v.co.x - cx, v.co.y - cy, v.co.z - min_z))
        p = (rot_z_90 @ p) * scale_factor
        v.co = p
    dup.data.update()

    # Verify post-transform bounds
    new_verts = [v.co for v in dup.data.vertices]
    nx0, nx1 = min(v.x for v in new_verts), max(v.x for v in new_verts)
    ny0, ny1 = min(v.y for v in new_verts), max(v.y for v in new_verts)
    nz0, nz1 = min(v.z for v in new_verts), max(v.z for v in new_verts)

    out_path = os.path.join(OUT_DIR, out_filename)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=False,  # Keep Z-up ENU for Google Maps Model3DElement!
        export_apply=True,
        export_materials="EXPORT",
    )

    size_kb = os.path.getsize(out_path) / 1024.0
    print(
        f"Exported '{obj_name}' -> {out_filename} ({size_kb:.1f} KB) "
        f"bounds: X[{nx0:.2f}..{nx1:.2f}] Y[{ny0:.2f}..{ny1:.2f}] Z[{nz0:.2f}..{nz1:.2f}]"
    )

    # Clean up temporary duplicate
    bpy.data.objects.remove(dup, do_unlink=True)


for src_name, out_file in EXPORTS:
    export_single_car(src_name, out_file)

print(f"All {len(EXPORTS)} personalized Blender MRT models exported to {OUT_DIR}")
