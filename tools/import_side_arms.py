"""
Import an AI-redrawn upright chest-up side-peek image (matching redraw-kit/04_side_peek_base_whitebg.png)
and extract the dedicated forearms/paws overlay layer `assets/pet/cat_side_arms.webp` (460x128 at x=130, y=528)!
"""
import argparse
import shutil
from pathlib import Path
import numpy as np
from scipy import ndimage
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
SIDE_CROP = (80, 40, 640, 660)    # 560 x 620
ARMS_RECT = (130, 528, 460, 128)  # x, y, w, h in 720x1160 texture space
LEDGE_Y = 636
INK = np.array([28.0, 20.0, 42.0], dtype=np.float32)


def remove_white_bg_clean(rgb_img):
    arr = np.array(rgb_img.convert("RGB"), dtype=np.float32)
    h, w, _ = arr.shape
    min_c = arr.min(axis=2)
    max_c = arr.max(axis=2)
    is_white = (min_c >= 232) & ((max_c - min_c) <= 20)
    lbl, _ = ndimage.label(is_white)
    # Exterior white touching any border
    border_labels = set()
    border_labels.update(lbl[0, :].tolist())
    border_labels.update(lbl[-1, :].tolist())
    border_labels.update(lbl[:, 0].tolist())
    border_labels.update(lbl[:, -1].tolist())
    border_labels.discard(0)
    bg = np.isin(lbl, list(border_labels))

    dist = ndimage.distance_transform_edt(~bg)
    border = (~bg) & (dist <= 3.0)
    sat = arr.max(axis=2) - arr.min(axis=2)
    lum = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]

    out = np.zeros((h, w, 4), dtype=np.float32)
    out[:, :, :3] = arr
    out[:, :, 3] = np.where(bg, 0.0, 255.0)
    rim = border & (sat < 42) & (lum > 48)
    a_est = np.clip((255.0 - lum) / (255.0 - 24.0), 0.0, 1.0)
    a_est = np.where(a_est < 0.14, 0.0, np.power(a_est, 0.92))
    out[rim, 3] = a_est[rim] * 255.0
    safe_a = np.maximum(a_est[rim], 0.08)[:, None]
    defringe = np.clip((arr[rim] - (1.0 - safe_a) * 255.0) / safe_a, 0.0, 255.0)
    out[rim, :3] = 0.35 * defringe + 0.65 * INK
    out[out[:, :, 3] < 1.0, :3] = 0.0
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGBA")


def main():
    parser = argparse.ArgumentParser(description="Extract cat_side_arms.webp from an AI-redrawn side-peek image.")
    parser.add_argument("input", help="Path to redrawn upright chest-up image (white background).")
    parser.add_argument("--out-dir", default=str(REPO_ROOT / "assets" / "pet"))
    parser.add_argument("--sync-plugin", action="store_true")
    args = parser.parse_args()

    sw = SIDE_CROP[2] - SIDE_CROP[0]
    sh = SIDE_CROP[3] - SIDE_CROP[1]
    raw = Image.open(args.input).convert("RGB").resize((sw, sh), Image.Resampling.LANCZOS)
    rgba = remove_white_bg_clean(raw)

    ax, ay, aw, ah = ARMS_RECT
    lx0, ly0 = ax - SIDE_CROP[0], ay - SIDE_CROP[1]
    crop = rgba.crop((lx0, ly0, lx0 + aw, ly0 + ah))

    # Soft feather top 12px so forearms blend gently over shoulders/hair; hard flush cut at bottom ledge
    arr = np.array(crop, dtype=np.float32)
    yy = np.arange(ah)[:, None]
    top_fade = np.clip(yy / 12.0, 0.0, 1.0)
    arr[:, :, 3] *= top_fade
    arr[arr[:, :, 3] < 1.0, :3] = 0.0

    out_path = Path(args.out_dir) / "cat_side_arms.webp"
    Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA").save(
        out_path, "WEBP", lossless=False, quality=94, method=6
    )
    print(f"[OK] Saved {out_path}")
    if args.sync_plugin:
        p_dir = Path.home() / ".gemini" / "config" / "plugins" / "agy-catgirl-pet" / "assets" / "pet"
        if p_dir.exists():
            shutil.copy2(out_path, p_dir / "cat_side_arms.webp")
            print(f"     synced -> {p_dir / 'cat_side_arms.webp'}")


if __name__ == "__main__":
    main()
