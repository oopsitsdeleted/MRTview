r"""
Orchestrator for rebuilding all 5 authentic, SGTrains-accurate 1:1-scale
Singapore MRT v4 3D rolling stock models (`10` uncompressed Z-up binary glTF 2.0
`.glb` files) into `public/models/`.

Delegates sequentially to the standalone procedural Blender builders under
`scripts/models/`:
  1. `scripts/models/build_r151.py`       -> `mrt-r151-{cab,mid}-v4.glb`       (NSL/EWL/CGL)
  2. `scripts/models/build_c951.py`       -> `mrt-c951-{cab,mid}-v4.glb`       (DTL)
  3. `scripts/models/build_c851e_ccl.py`  -> `mrt-c851e-ccl-{cab,mid}-v4.glb`  (CCL/CCE)
  4. `scripts/models/build_c851e_nel.py`  -> `mrt-c851e-nel-{cab,mid}-v4.glb`  (NEL, w/ pantograph)
  5. `scripts/models/build_t251.py`       -> `mrt-t251-{cab,mid}-v4.glb`       (TEL, 5 doors/side)

Each builder runs in its own clean `--background` Blender subprocess so scene
state, meshes, and materials never leak across fleets, and external `.blend`
source files are NEVER modified.

Shared coordinate convention (Z-up right-handed, `export_yup=False`):
  - `-Y`: Front sculpted cab nose, headlights & Scharfenberg coupler
  - `+Y`: Rear bulkhead & arched pleated rubber accordion gangway (both ends on mid)
  -  `X`: 1:1 loading-gauge width 3.20 m (`[-1.60 .. +1.60]`, flush micro-relief <= +-1.62 m)
  -  `Z`: 0.00 m (wheel tread on rail) to 3.68-3.70 m (HVAC crown; 4.06 m NEL pantograph)

Usage:
  blender --background --python scripts/export-blender-trains.py
  blender --background --python scripts/export-blender-trains.py -- --only r151,t251
  python scripts/export-blender-trains.py --blender "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe"
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
MODELS_SCRIPT_DIR = os.path.join(SCRIPT_DIR, "models")
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
OUT_DIR = os.path.join(REPO_ROOT, "public", "models")

FLEET_BUILDERS = [
    (
        "r151",
        "Alstom Movia R151 (NSL/EWL/CGL)",
        "build_r151.py",
        ("mrt-r151-cab-v4.glb", "mrt-r151-mid-v4.glb"),
    ),
    (
        "c951",
        "Bombardier MOVIA C951 (DTL)",
        "build_c951.py",
        ("mrt-c951-cab-v4.glb", "mrt-c951-mid-v4.glb"),
    ),
    (
        "c851e_ccl",
        "Alstom Metropolis C851E (CCL/CCE)",
        "build_c851e_ccl.py",
        ("mrt-c851e-ccl-cab-v4.glb", "mrt-c851e-ccl-mid-v4.glb"),
    ),
    (
        "c851e_nel",
        "Alstom Metropolis C851E (NEL)",
        "build_c851e_nel.py",
        ("mrt-c851e-nel-cab-v4.glb", "mrt-c851e-nel-mid-v4.glb"),
    ),
    (
        "t251",
        "Kawasaki-CRRC T251 / CT251 (TEL)",
        "build_t251.py",
        ("mrt-t251-cab-v4.glb", "mrt-t251-mid-v4.glb"),
    ),
]


def parse_args(argv: list[str], running_in_blender: bool) -> tuple[list[str] | None, str | None]:
    """Parse optional CLI flags (after `--` when launched via Blender)."""
    if "--" in argv:
        extra = argv[argv.index("--") + 1 :]
    elif running_in_blender:
        extra = []
    else:
        extra = argv[1:]
    only_keys: list[str] | None = None
    blender_override: str | None = None

    i = 0
    while i < len(extra):
        arg = extra[i]
        if arg == "--only" and i + 1 < len(extra):
            only_keys = [
                k.strip().lower().replace("-", "_")
                for k in extra[i + 1].split(",")
                if k.strip()
            ]
            i += 2
        elif arg == "--blender" and i + 1 < len(extra):
            blender_override = extra[i + 1]
            i += 2
        elif arg in ("-h", "--help"):
            print(__doc__.strip())
            sys.exit(0)
        else:
            raise SystemExit(f"Unknown argument: {arg}")

    return only_keys, blender_override


def resolve_blender_binary(override: str | None) -> str:
    """Return the active Blender executable when run via Blender, or locate it on disk."""
    if override:
        if not os.path.isfile(override):
            raise SystemExit(f"Blender binary not found: {override}")
        return override

    try:
        import bpy  # type: ignore[import-not-found]

        if bpy.app.binary_path and os.path.isfile(bpy.app.binary_path):
            return bpy.app.binary_path
    except ImportError:
        pass

    on_path = shutil.which("blender")
    if on_path:
        return on_path

    candidates = [
        r"C:\Program Files\Blender Foundation\Blender 5.3\blender.exe",
        r"C:\Program Files\Blender Foundation\Blender 4.3\blender.exe",
        r"C:\Program Files\Blender Foundation\Blender 4.2\blender.exe",
    ]
    for path in candidates:
        if os.path.isfile(path):
            return path

    raise SystemExit(
        "Could not locate Blender executable. Run with "
        "`blender --background --python scripts/export-blender-trains.py` "
        "or pass `--blender <path>`."
    )


def main() -> int:
    try:
        import bpy as _bpy  # type: ignore[import-not-found]
        running_in_blender = bool(getattr(_bpy.app, "binary_path", ""))
    except ImportError:
        running_in_blender = False

    only_keys, blender_override = parse_args(sys.argv, running_in_blender)
    blender_bin = resolve_blender_binary(blender_override)
    os.makedirs(OUT_DIR, exist_ok=True)

    valid_keys = {key for key, _, _, _ in FLEET_BUILDERS}
    if only_keys is not None:
        unknown = [k for k in only_keys if k not in valid_keys]
        if unknown:
            raise SystemExit(
                f"Unknown fleet key(s): {', '.join(unknown)}. "
                f"Valid keys: {', '.join(sorted(valid_keys))}"
            )
        selected = [entry for entry in FLEET_BUILDERS if entry[0] in only_keys]
    else:
        selected = list(FLEET_BUILDERS)

    print(f"Using Blender: {blender_bin}")
    print(f"Output dir:    {OUT_DIR}")
    print(f"Fleets queued: {len(selected)}/{len(FLEET_BUILDERS)}\n")

    t_all = time.perf_counter()
    produced: list[tuple[str, int]] = []

    for idx, (key, label, script_name, outputs) in enumerate(selected, start=1):
        script_path = os.path.join(MODELS_SCRIPT_DIR, script_name)
        if not os.path.isfile(script_path):
            raise SystemExit(f"Missing builder script: {script_path}")

        print(f"[{idx}/{len(selected)}] Building {label} via scripts/models/{script_name} ...")
        t0 = time.perf_counter()
        cmd = [blender_bin, "--background", "--python", script_path]
        result = subprocess.run(cmd, cwd=REPO_ROOT, check=False)
        if result.returncode != 0:
            raise SystemExit(
                f"Builder `{script_name}` ({key}) failed with exit code {result.returncode}."
            )

        for glb_name in outputs:
            glb_path = os.path.join(OUT_DIR, glb_name)
            if not os.path.isfile(glb_path) or os.path.getsize(glb_path) == 0:
                raise SystemExit(f"Expected output GLB missing or empty: {glb_path}")
            produced.append((glb_name, os.path.getsize(glb_path)))

        elapsed = time.perf_counter() - t0
        print(f"    OK ({elapsed:.1f}s): {', '.join(outputs)}\n")

    total_kb = sum(size for _, size in produced) / 1024.0
    print(
        f"Export complete: {len(produced)} GLB file(s) "
        f"({total_kb:.1f} KB total) in {time.perf_counter() - t_all:.1f}s."
    )
    for glb_name, size in produced:
        print(f"  - public/models/{glb_name} ({size / 1024.0:.1f} KB)")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
