"""일별 손익 달력 옆에 붙는 작은 타일판 그림.

평일 다섯 칸 × 네 주짜리 받침 위에 낮은 블록을 깔았다. 오른 날은 빨강,
내린 날은 파랑(한국 시세 색), 변동이 작은 날은 회색이고 높이는 변동 크기를
흉내 낸 것뿐이라 실제 기록과는 상관없다.

    python3 tools/blender/render_daygrid.py --out public/assets
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import render_assets as R  # noqa: E402

# 손으로 정한 4주치 무늬. +는 상승, -는 하락, 0은 보합에 가까운 날.
PATTERN = (
    (+2, -1, +1, 0, +3),
    (-2, -3, +1, +1, 0),
    (+1, 0, -1, +2, +2),
    (-1, +1, +3, -2, +1),
)


def build():
    R.reset_scene()
    base = R.mat_principled("Base", R.SURF2, metallic=0.35, rough=0.5)
    up = R.mat_principled("Up", R.UP, rough=0.35)
    down = R.mat_principled("Down", R.DOWN, rough=0.35)
    flat = R.mat_principled("Flat", "#5a6273", rough=0.55)
    today = R.mat_emit("Today", R.MINT, 5.0)

    R.add_box("Board", (3.0, 2.45, 0.1), (0, 0, 0.05), base, bevel=0.04)
    step = 0.56
    for row, week in enumerate(PATTERN):
        for col, move in enumerate(week):
            x = (col - 2) * step
            y = (1.5 - row) * step
            h = 0.06 + 0.07 * abs(move)
            mat = up if move > 0 else down if move < 0 else flat
            R.add_box(f"D{row}{col}", (0.46, 0.46, h), (x, y, 0.1 + h / 2), mat, bevel=0.025)
    # 마지막 칸 앞에 '오늘' 표시 막대 하나.
    R.add_box("TodayMark", (0.46, 0.04, 0.03), (2 * step, -1.5 * step - 0.3, 0.115), today, bevel=0.0)

    R.studio_lights(0.75)
    R.add_camera((2.6, -3.9, 3.3), (0, -0.1, 0.1), lens=50)


def main():
    out = "public/assets"
    if "--out" in sys.argv:
        out = sys.argv[sys.argv.index("--out") + 1]
    build()
    png = "/tmp/daygrid-tiles.png"
    R.render_to(png, 480, 300, int(os.environ.get("SAMPLES", 64)))
    from PIL import Image
    im = Image.open(png).convert("RGBA")
    a = im.getchannel("A").point(lambda v: 255 if v > 6 else 0)
    im = im.crop(a.getbbox())
    im.thumbnail((192, 120), Image.LANCZOS)
    canvas = Image.new("RGBA", (192, 120), (0, 0, 0, 0))
    canvas.paste(im, ((192 - im.width) // 2, (120 - im.height) // 2))
    R.save_under(canvas, os.path.join(out, "daygrid-tiles.webp"), 8 * 1024, start_q=88)


if __name__ == "__main__":
    main()
