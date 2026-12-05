"""
Import optional quota-eating expressions (cat_face_eat.webp, cat_face_full.webp)
and custom anime snack prop (prop_fish_token.webp) into assets/pet/.

Usage examples:
  python tools/import_extra_assets.py --eat path/to/eat.png --full path/to/full.png --fish path/to/fish.png --sync-plugin
"""
import argparse
import shutil
from collections import deque
from pathlib import Path
import numpy as np
from PIL import Image

from import_redrawn_faces import FACE, build_clean_patch, extract_face_region

REPO_ROOT = Path(__file__).resolve().parent.parent


def flood_remove_white_bg(img_rgba, thr=236):
    """Remove outer pure-white background cleanly via 4-neighbor BFS while preserving white highlights inside outlines."""
    arr = np.array(img_rgba.convert("RGBA"), dtype=np.uint8)
    h, w, _ = arr.shape
    rgb = arr[:, :, :3].astype(np.int32)
    lum = (rgb[:, :, 0] * 299 + rgb[:, :, 1] * 587 + rgb[:, :, 2] * 114) // 1000
    sat = rgb.max(axis=2) - rgb.min(axis=2)
    is_white = (lum >= thr) & (sat <= 26)

    visited = np.zeros((h, w), dtype=bool)
    q = deque()
    for x in range(w):
        if is_white[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if is_white[h - 1, x]:
            visited[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(h):
        if is_white[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if is_white[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            q.append((y, w - 1))

    while q:
        cy, cx = q.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and is_white[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    alpha = arr[:, :, 3].copy()
    alpha[visited] = 0

    # Soften 1px bright fringe touching removed background
    bg_dil = visited.copy()
    bg_dil[1:, :] |= visited[:-1, :]
    bg_dil[:-1, :] |= visited[1:, :]
    bg_dil[:, 1:] |= visited[:, :-1]
    bg_dil[:, :-1] |= visited[:, 1:]
    fringe = bg_dil & (~visited) & (lum >= 210) & (sat <= 34)
    alpha[fringe] = (alpha[fringe].astype(np.float32) * 0.35).astype(np.uint8)

    out = arr.copy()
    out[:, :, 3] = alpha
    out[alpha == 0, :3] = 0

    ys, xs = np.where(alpha > 16)
    if len(xs) == 0:
        return Image.fromarray(out, "RGBA")
    pad = 8
    x0, x1 = max(0, int(xs.min()) - pad), min(w, int(xs.max()) + pad + 1)
    y0, y1 = max(0, int(ys.min()) - pad), min(h, int(ys.max()) + pad + 1)
    cropped = Image.fromarray(out[y0:y1, x0:x1], "RGBA")
    cropped.thumbnail((192, 192), Image.Resampling.LANCZOS)
    return cropped


def main():
    parser = argparse.ArgumentParser(description="Import optional quota-eating expressions and snack prop.")
    parser.add_argument("--eat", help="AI-redrawn eat expression image (open mouth / chewing).")
    parser.add_argument("--full", help="AI-redrawn full-belly expression image (stuffed / dizzy / tongue out).")
    parser.add_argument("--fish", help="White-bg cyber fish-snack prop image.")
    parser.add_argument("--out-dir", default=str(REPO_ROOT / "assets" / "pet"), help="Target assets/pet directory.")
    parser.add_argument("--sync-plugin", action="store_true", help="Copy outputs to ~/.gemini/config/plugins/agy-catgirl-pet/assets/pet.")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    plugin_assets = Path.home() / ".gemini" / "config" / "plugins" / "agy-catgirl-pet" / "assets" / "pet"
    base = Image.open(out_dir / "cat_base.webp").convert("RGBA")
    fx, fy, fw, fh = FACE
    base_face_rgba = np.array(base.crop((fx, fy, fx + fw, fy + fh)), dtype=np.uint8)

    count = 0
    for name, src in (("eat", args.eat), ("full", args.full)):
        if not src:
            continue
        p = Path(src)
        raw = Image.open(p).convert("RGBA")
        face_im, kind = extract_face_region(raw)
        patch, (dy, dx), corr = build_clean_patch(face_im, base_face_rgba, is_talk=False)
        target = out_dir / f"cat_face_{name}.webp"
        patch.save(target, "WEBP", lossless=False, quality=92, method=6)
        print(f"[OK] {name:6s} <- {p.name} (mode={kind}, shift=({dx:+d},{dy:+d}), corr={corr:.3f}) -> {target}")
        if args.sync_plugin and plugin_assets.exists():
            shutil.copy2(target, plugin_assets / target.name)
            print(f"     synced -> {plugin_assets / target.name}")
        count += 1

    if args.fish:
        p = Path(args.fish)
        raw = Image.open(p).convert("RGBA")
        prop = flood_remove_white_bg(raw)
        target = out_dir / "prop_fish_token.webp"
        prop.save(target, "WEBP", lossless=False, quality=92, method=6)
        print(f"[OK] fish   <- {p.name} ({prop.size[0]}x{prop.size[1]}) -> {target}")
        if args.sync_plugin and plugin_assets.exists():
            shutil.copy2(target, plugin_assets / target.name)
            print(f"     synced -> {plugin_assets / target.name}")
        count += 1

    if count == 0:
        print("Provide at least one of --eat, --full, or --fish.")
    else:
        print(f"\nImported {count} extra asset(s)! Restart overlay or refresh panel to see them live.")


if __name__ == "__main__":
    main()
