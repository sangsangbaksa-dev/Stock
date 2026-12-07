# Market Desk office staff · MakeHuman production source

The people were generated with the **actual standalone MakeHuman 1.3.0** Python application core, its native Human class and native Wavefront exporter in a headless process. No MakeHuman GUI, MPFB, online avatar service, photographs or downloaded third-party clothing were used. Open `office-adult.mhm` in MakeHuman to edit the original generic 25-year-old base. The outfit, poses, glasses, scalp cap, optional bun and browser meshes are authored in `bake.py`, not part of the unclothed base preset. The fully dressed editor scene can be generated as a Blender file.

## Inputs and license

* [Pinned standalone release](https://github.com/makehumancommunity/makehuman/tree/1f508f6083b2f823dab15de924b3bde72e08d77c), tag v1.3.0. Core hm08 `makehuman/data/3dobjs/base.obj`: SHA-256 `8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c`.
* The upstream [core asset/program license split](https://static.makehumancommunity.org/about/license.html) and [license at this exact revision](https://github.com/makehumancommunity/makehuman/blob/1f508f6083b2f823dab15de924b3bde72e08d77c/LICENSE.md) distinguish CC0 graphical assets from AGPL application code. The derived geometry is made from the official CC0 base and joint landmarks; the project-specific garments and integration are original. **No upstream program, plug-in, source code, stock texture, raw body or unlicensed community asset is included in the browser bundle.**
* The shipped model is fictional; its palette/accessory choices do not identify real people or imply an agent is active. It has no access to accounts, endpoints, model calls, or orders.

## Build offline

Use a fresh checkout of the exact release, Python with its documented prerequisites (verified in Linux: Debian system Python, NumPy 2.2.4, PyQt5 5.15.11, PyOpenGL 3.1.9), and Blender 4.3.2. Once these are available this build needs no network, API key or running GUI. These scripts are authored for this project and do not contain upstream application code.

```sh
git clone --depth 1 --branch v1.3.0 https://github.com/makehumancommunity/makehuman.git /tmp/mh-source
python3 tools/makehuman/export_source.py /tmp/mh-source /tmp/mh-work
blender -b -t 1 --python-exit-code 1 --python tools/makehuman/bake.py -- \
  /tmp/mh-work public/office-makehuman-people.json /tmp/office-people.blend /tmp/office-people.png
node --test tools/makehuman/people.test.mjs
```

The OBJ, joint coordinates, native source preset and optional proof images are build outputs. The Blender file is four editable clothed pose meshes with assigned materials, a camera and lights, not a new high-resolution or body-rig studio. A second independent bake produced byte-identical JSON (SHA-256 `cd8e4fe8152a98de3c7c318c11f289b86fe5ef5869da4108a706cf6c713b935f`).

## Runtime contract

`loadOfficePeople(signal)` fetches only the adjacent JSON, without credentials or redirects, and bounds streamed/decompressed input before parsing. Invalid or absent actor data must leave the building and ordinary block-figure fallback available. Reuse the returned adapter; do not re-fetch on camera/view/floor changes. `poseActor(faces,{x,z,index,status,elapsed,motion,travel,cosmetic})` consumes an existing seat and its observed state and returns a world-space head hit target; it does not infer or persist activity. **x/z are the chair center, not the desk center.** The native model faces +Z; the adapter turns it toward the monitor (−Z).

Stand, sit and two walking extremes share **653 vertices, 994 triangles at maximum** and one 47,385-byte JSON. Optional rim glasses and a bun are actual mesh geometry; four appearance presets emit 928, 960, 962 or 994 triangles. No textures or armature run on client devices. Native dimensions are millimetres, runtime metres. The seated pose is calibrated to this office’s 0.645 m cushion and 1.095 m keyboard. Role labels, seat ownership, source events and statuses remain with the existing scene, not this asset. Real working/talking states can use subtle hand motion; reduced motion and stale or stopped agents do not invent movement. Camera-only redraws reuse immutable faces. An explicit, valid, zero-displacement rest frame may turn/tilt only the head or stretch the forearms. These small changes are quantized, require idle status and motion, and cannot move the seat pick target; silence without opt-in, stale, paused or observed work never acquires the decorative pose.

## Proof

Nine offline tests pin the asset, check 13 seated actors, model/triangle/color bounds, cache identity, reduced motion, real status animation, and failures when loading data. Optional standalone test with the actual companion office renderer:

```sh
PW_MODULE=/absolute/path/playwright-core/index.mjs CHROMIUM=/absolute/path/chromium \
  node tools/makehuman/browser-proof.mjs /absolute/path/office-blender-gpu.js /tmp/office-people-proof
```

Chromium/SwiftShader captured 1040×470 desktop and 390×600 touch-emulated viewports, with 0 GL errors, one JSON request, and one dynamic upload across two draws. This is a renderer/geometry proof, not a claim about physical-phone FPS, a deployed build, or live agent workloads.


**Working-desk calibration.** The left palm is tapered onto the source keyboard (key surface 1.095 m); the right palm reaches the mouse (1.098 m). Idle and stale poses remain unchanged. Tests compare the actual distal skin vertices with both outlines at multiple motion phases: both surfaces have a contact within 1 mm in the down/static pose and no measured fingertip penetrates the relevant outline by more than 2 mm. `desk-proof.mjs` captures a before/after picture with the full room, synthetic work or neutral metadata, frozen browser camera, and no real endpoint. Neutral PNGs were byte-identical at both desktop and phone viewport sizes.
