"""Offline only: run the pinned standalone MakeHuman 1.3.0 application core/exporter.
Usage: /usr/bin/python3 export_source.py /absolute/path/to/makehuman-repo outdir
Requires the MakeHuman prerequisites; no app code is distributed by this project.
"""
import hashlib, json, os, subprocess, sys
from pathlib import Path

PIN = "1f508f6083b2f823dab15de924b3bde72e08d77c"
BASE = "8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c"
repo, out = map(lambda s: Path(s).resolve(), sys.argv[1:3]); out.mkdir(exist_ok=True, parents=True)
if subprocess.check_output(["git", "-C", repo, "rev-parse", "HEAD"], text=True).strip() != PIN:
    raise SystemExit("Incorrect official MakeHuman revision")
if subprocess.check_output(["git", "-C", repo, "diff", "HEAD", "--name-only"], text=True).strip():
    raise SystemExit("Use an unmodified MakeHuman release")
os.chdir(repo / "makehuman"); sys.path.insert(0, str(Path.cwd()))
import makehuman
makehuman.set_sys_path()
import human, wavefront
base = Path("data/3dobjs/base.obj")
if hashlib.sha256(base.read_bytes()).hexdigest() != BASE: raise SystemExit("Unexpected hm08 base")
actor = human.Human(wavefront.loadObjFile(str(base)))
assert actor.getAgeYears() == 25, "Adult base only"
from types import SimpleNamespace
from core import G
# No GUI/Qt scene is started: the native preset writer wants only camera and progress.
G.app = SimpleNamespace(saveHandlers=[], modelCamera=SimpleNamespace(getRotation=lambda:[0,0,0],translation=[0,0,0],zoomFactor=4), progress=lambda *a:None)
actor.setName("Market Desk Office Adult")
actor.save(str(out / "office-adult.mhm"))
wavefront.writeObjFile(str(out / "adult.obj"), actor.mesh, False, filterMaskedFaces=True)
skeleton = json.loads(Path("data/rigs/default.mhskel").read_text())
assert skeleton["license"] == "CC0"
joints = {name: actor.mesh.coord[inds].mean(axis=0).tolist() for name, inds in skeleton["joints"].items()}
anchors = {name: joints[b["head"]] for name,b in skeleton["bones"].items()}
(out / "joints.json").write_text(json.dumps(anchors))
print("MakeHuman", makehuman.getVersionStr(), "hm08; age",actor.getAgeYears(), "visible quads", int(actor.mesh.face_mask.sum()))
