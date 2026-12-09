"""고점 대비(underwater) 띠 옆에 붙는 작은 수조 그림.

유리 수조에 물이 고점 표시(민트 선)보다 아래까지만 차 있는 모습이다.
render_assets.py의 장면·재질 도구를 그대로 쓴다.

    python3 tools/blender/render_underwater.py --out public/assets
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import render_assets as R  # noqa: E402


def build():
    R.reset_scene()
    glass = R.mat_glass("Tank", "#ffffff", rough=0.02)
    water = R.mat_principled("Water", R.DOWN, rough=0.2, transmission=0.15)
    base = R.mat_principled("Base", R.SURF2, metallic=0.4, rough=0.45)
    mark = R.mat_emit("Peak", R.MINT, 6.0)
    tick = R.mat_principled("Tick", "#808a9e", rough=0.5)

    R.add_box("Base", (2.3, 1.1, 0.12), (0, 0, 0.06), base, bevel=0.04)
    R.add_box("Tank", (2.0, 0.9, 1.3), (0, 0, 0.12 + 0.65), glass, bevel=0.03)
    # 물은 고점 표시보다 낮게 둔다. 그 사이 빈 칸이 '물속 구간'이다.
    R.add_box("Water", (1.9, 0.8, 0.5), (0, 0, 0.14 + 0.25), water, bevel=0.01)
    R.add_box("PeakMark", (2.06, 0.02, 0.035), (0, -0.47, 1.18), mark, bevel=0.0)
    for i, z in enumerate((0.35, 0.6, 0.85)):
        R.add_box(f"Tick{i}", (0.18, 0.02, 0.018), (-0.92, -0.47, z), tick, bevel=0.0)

    R.studio_lights(0.7)
    R.add_camera((3.1, -3.6, 2.4), (0, 0, 0.62), lens=50)


def main():
    out = "public/assets"
    if "--out" in sys.argv:
        out = sys.argv[sys.argv.index("--out") + 1]
    build()
    png = "/tmp/underwater-tank.png"
    R.render_to(png, 480, 300, int(os.environ.get("SAMPLES", 64)))
    from PIL import Image
    im = Image.open(png).convert("RGBA")
    a = im.getchannel("A").point(lambda v: 255 if v > 6 else 0)
    im = im.crop(a.getbbox())
    im.thumbnail((192, 120), Image.LANCZOS)
    canvas = Image.new("RGBA", (192, 120), (0, 0, 0, 0))
    canvas.paste(im, ((192 - im.width) // 2, (120 - im.height) // 2))
    R.save_under(canvas, os.path.join(out, "underwater-tank.webp"), 8 * 1024, start_q=88)


if __name__ == "__main__":
    main()
