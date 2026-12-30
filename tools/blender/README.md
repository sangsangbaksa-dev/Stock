# Market Desk · editable Blender office

Original low-poly architectural artwork; no downloaded meshes, textures, fonts or external asset dependencies. The 3D file belongs in an artist workspace, not the web bundle. Blender **4.3.2** was used to build the checked-in mesh. Runtime does not require Blender, Python, a CDN or an art API.

**1F Operations Exchange** has a limestone concierge counter, engraved green brand wall and upholstered visitor bench. **2F Research Studio** has indigo seating, a birch pin-up library and a materials island. **3F Council Gallery** has a walnut feature wall, three relief prints and an oval council table. Inspector monitors are blank surfaces. Live activity must come from the application, not baked art.

A continuous limestone inlay leads from the lift along each floor. The same original lettering used over the entrance identifies the reception and the roof parapet; neither new sign closes a window or doorway. Edit these finishes in `office_identity.py`.

One fitted bronze-and-walnut console per storey brings the walk-up facilities into a single building. The first floor carries an etched plan; the second has an inclined orbital emblem; the third has a terminal prompt motif. All are original, static signage. Opening a panel, displaying data, and collision behavior are runtime responsibilities. Edit the named meshes in the native scene or rebuild them with `office_facilities.py`. Each console is centred at (X 2.85 m, Z 3.12 m), occupies 1.12 × 0.36 m, and faces south toward the stone corridor. Its usable screen extends from Y 1.20 to 1.92 m. Use `python3 tools/blender/validate_facilities.py` to verify that the shipped cutaway contains these accessible surfaces and all three distinct engravings.

The exterior has an original recessed limestone-and-bronze facade, street entrance and roof terrace. Framed openings on the south and west reveal actual 3D street, districts and canal. No panoramic image or opaque glass planes cover the main window bays. Above-eye glass bands and narrow edge highlights imply glazing; the street door and its two sidelights remain clear at eye level. The east wall has three physical window openings per storey. The roof has paired raised northlights and stepped planting beds; the planted forecourt seats and paved service yard meet the entrance and east wing at grade. Edit these in `office_facade.py`, `office_entrance.py`, and `office_city.py`. The web exterior uses the same physical elevations as walking; the cutaway intentionally omits front facade, roof and city windowside context.

From repository root:

```sh
# Rebuild the browser payload and an editable native file.
blender -b --factory-startup --python-exit-code 1 --python tools/blender/build_office.py -- \
  --out public/office-blender-model.json --blend /tmp/market-desk.blend
python3 tools/blender/validate_office.py

# After editing the saved .blend, export it without regenerating the scene:
blender -b /tmp/market-desk.blend --python-exit-code 1 --python tools/blender/export_office.py -- \
  --out /tmp/office-from-edit.json
python3 tools/blender/validate_office.py /tmp/office-from-edit.json
```

The native file has separate, named mesh objects and finish swatches. Edit the mesh and the swatch's Principled Base Color. Apply mesh modifiers first. Keep objects within their floor collection. A child collection hides the front shell and ceiling for the native cutaway preview. Its meshes have the boolean custom property `interior`, which includes them in walk view only. Preserve this property when adding walking-suffix geometry. Objects specifically hidden from the exterior camera also use the `exterior_hidden` boolean. An unedited saved scene re-exports byte-for-byte identically to the generated file. A native camera and studio-light rig are for review only, not mobile payload.

**Runtime contract:** v1 indexed triangles; one mesh batch per floor, shared sRGB palette entries, signed millimetres in local `[x east, y up, z south]` coordinates. Each group of four values in `triangles` is three vertex indices plus one palette index. Draw the first `interiorTriangleStart` **triangles** for the open cutaway or the entire floor while walking. Aerial exterior uses the first `exteriorTriangleEnd` triangles (defaults to all triangles when absent); it omits duplicate landscape copies, far atmosphere and street blocks that would obscure the headquarters. Adjacent floors are 3.12 m apart in walking and exterior modes. The exterior city copies have slight geometric offsets to avoid coplanar surfaces. Bounds are ±16 m horizontally and ±8 m locally in height. Floors 2–3 include a descending flight only in the walking suffix. Lift aperture, hall, collision furniture, desks and monitors are placed against existing navigation anchors. Budgets checked offline: ≤512 KiB raw, ≤130,000 bytes gzip, <18,000 triangles. Rendering performance must still be measured in the browser on its actual renderer; an asset budget is not a frame-rate claim.

The second-floor lounge and pantry replace the old sofa and coffee table within
their occupied footprints. Edit `office_lounge.py` or the named objects in the
native research floor; the exterior and other floors do not depend on this room.
In the browser, “휴식 연출” is an optional local animation, off by default. It
does not create a worker status, signal, conversation or job; imported/stale
records, reduced motion and inactive tabs remain still.

## 실전 앱의 혼천의

`honcheonui.blend`는 `desk-app` 대시보드에서 움직이는 혼천의의 원본이다. 내려받은 모델이나 유료 생성은 쓰지 않았다. 모양을 고친 뒤 아래 명령으로 `machine-model.js`와 정지 그림 `machine-still.png`를 다시 만든다. 부품 이름과 회전축을 바꾸면 `desk-app/web/machine.js`도 함께 고쳐야 한다.

```sh
blender -b tools/blender/honcheonui.blend -P tools/blender/export_honcheonui.py -- desk-app/web
```
