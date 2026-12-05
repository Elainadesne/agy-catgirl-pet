"""
Import AI-redrawn expression images into agy-catgirl-pet!

Supported input images inside --input-dir (named blink/smug/happy/focus/shock/talk with .png/.jpg/.webp):
  1. Direct FACE crop (~326x178, aspect ~1.83)
  2. Head-reference redraw (~480x450, aspect ~1.07, matching redraw-kit/01_head_reference_whitebg.png)
  3. Full-body redraw (~720x1160, aspect ~0.62, matching redraw-kit/00_full_reference_whitebg.png)

Automatically aligns minor AI pixel drift against cat_base.webp, preserves face silhouette & outer bangs,
feathers patch edges cleanly, writes assets/pet/cat_face_<name>.webp, and optionally syncs to installed AGY plugin.
"""
import argparse
import shutil
from pathlib import Path
import numpy as np
from scipy import ndimage
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
TW, TH = 720, 1160
FACE = (152, 312, 396, 244)
HEAD_CROP = (120, 150, 600, 600)
VALID_NAMES = ("blink", "smug", "happy", "focus", "shock", "talk", "eat", "full")


def align_shift(ref_gray, mov_gray, max_shift=12):
    """Find integer (dy, dx) shift maximizing normalized correlation on upper bangs/contour."""
    # Use upper 45px (hairline & outer side hair) as stable alignment anchor unaffected by eye/mouth changes!
    h, w = ref_gray.shape
    a = ref_gray[:48, :].astype(np.float32)
    b = mov_gray[:48, :].astype(np.float32)
    a -= a.mean()
    b -= b.mean()
    best_score = -1e18
    best = (0, 0)
    for dy in range(-max_shift, max_shift + 1):
        for dx in range(-max_shift, max_shift + 1):
            y0a, y1a = max(0, dy), min(a.shape[0], a.shape[0] + dy)
            x0a, x1a = max(0, dx), min(a.shape[1], a.shape[1] + dx)
            y0b, y1b = y0a - dy, y1a - dy
            x0b, x1b = x0a - dx, x1a - dx
            pa = a[y0a:y1a, x0a:x1a]
            pb = b[y0b:y1b, x0b:x1b]
            denom = (np.linalg.norm(pa) * np.linalg.norm(pb)) + 1e-6
            score = float((pa * pb).sum() / denom)
            if score > best_score:
                best_score = score
                best = (dy, dx)
    return best, best_score


def extract_face_region(img):
    """Resize/crop any of the 3 supported redraw formats into exact 326x178 FACE coordinates."""
    w, h = img.size
    aspect = w / float(h)
    fx, fy, fw, fh = FACE
    hx0, hy0, hx1, hy1 = HEAD_CROP
    hw, hh = hx1 - hx0, hy1 - hy0

    if aspect > 1.45:
        # Direct FACE patch crop
        return img.resize((fw, fh), Image.Resampling.LANCZOS), "face"
    elif aspect > 0.85:
        # Head-reference redraw (480x450 ratio ~1.07)
        resized = img.resize((hw, hh), Image.Resampling.LANCZOS)
        return resized.crop((fx - hx0, fy - hy0, fx - hx0 + fw, fy - hy0 + fh)), "head"
    else:
        # Full-body redraw (720x1160 ratio ~0.62)
        resized = img.resize((TW, TH), Image.Resampling.LANCZOS)
        return resized.crop((fx, fy, fx + fw, fy + fh)), "full"


def build_clean_patch(redrawn_face_rgba, base_face_rgba, is_talk=False):
    """Align, match face contour & outer bangs protection, feather edges, and zero transparent RGB."""
    fh, fw, _ = base_face_rgba.shape
    ref_gray = np.array(Image.fromarray(base_face_rgba).convert("L"))
    mov_gray = np.array(redrawn_face_rgba.convert("L"))
    (dy, dx), corr = align_shift(ref_gray, mov_gray, max_shift=10)

    shifted = Image.new("RGBA", (fw, fh), (0, 0, 0, 0))
    shifted.paste(redrawn_face_rgba, (dx, dy))
    arr = np.array(shifted, dtype=np.uint8)

    # Feather 10px edge margin & stay strictly inside base face alpha
    yy, xx = np.mgrid[0:fh, 0:fw]
    if is_talk:
        # For talk mouth overlay, keep ONLY a feathered oval around the mouth region (x: 118..204, y: 118..164 in local FACE coords)
        mx = (xx - 156.0) / 36.0
        my = (yy - 142.0) / 22.0
        dist = np.sqrt(mx * mx + my * my)
        alpha = np.clip((1.0 - dist) / 0.28, 0.0, 1.0)
    else:
        margin = 10.0
        mx = np.minimum(xx / margin, (fw - 1 - xx) / margin)
        my = np.minimum(yy / margin, (fh - 1 - yy) / margin)
        alpha = np.clip(np.minimum(mx, my), 0.0, 1.0)
        # Keep jawline bottom intact (relative to expanded 396x244 FACE height)
        jaw_fade = np.clip((fh - 16.0 - yy) / 12.0, 0.0, 1.0)
        alpha = alpha * jaw_fade

    out = arr.copy()
    out[:, :, 3] = np.minimum(out[:, :, 3], base_face_rgba[:, :, 3])
    out[:, :, 3] = (out[:, :, 3].astype(np.float32) * alpha).astype(np.uint8)
    out[out[:, :, 3] == 0, :3] = 0
    return Image.fromarray(out, "RGBA"), (dy, dx), corr


def main():
    parser = argparse.ArgumentParser(description="Import AI-redrawn catgirl expressions into assets/pet/.")
    parser.add_argument("--input-dir", default=str(REPO_ROOT / "redraw-kit" / "redrawn"), help="Directory containing <expr>.png/webp/jpg files.")
    parser.add_argument("--out-dir", default=str(REPO_ROOT / "assets" / "pet"), help="Target assets/pet directory.")
    parser.add_argument("--sync-plugin", action="store_true", help="Also copy generated patches into ~/.gemini/config/plugins/agy-catgirl-pet/assets/pet.")
    args = parser.parse_args()

    in_dir = Path(args.input_dir)
    out_dir = Path(args.out_dir)
    base = Image.open(out_dir / "cat_base.webp").convert("RGBA")
    fx, fy, fw, fh = FACE
    base_face_rgba = np.array(base.crop((fx, fy, fx + fw, fy + fh)), dtype=np.uint8)

    plugin_assets = Path.home() / ".gemini" / "config" / "plugins" / "agy-catgirl-pet" / "assets" / "pet"
    imported = 0

    for name in VALID_NAMES:
        found = None
        for ext in (".png", ".webp", ".jpg", ".jpeg"):
            cand = in_dir / f"{name}{ext}"
            if cand.exists():
                found = cand
                break
        if not found:
            continue

        raw = Image.open(found).convert("RGBA")
        face_im, kind = extract_face_region(raw)
        patch, (dy, dx), corr = build_clean_patch(face_im, base_face_rgba, is_talk=(name == "talk"))
        target = out_dir / f"cat_face_{name}.webp"
        patch.save(target, "WEBP", lossless=False, quality=92, method=6)
        print(f"[OK] {name:6s} <- {found.name} (mode={kind}, shift=({dx:+d},{dy:+d}), corr={corr:.3f}) -> {target}")

        if args.sync_plugin and plugin_assets.exists():
            shutil.copy2(target, plugin_assets / target.name)
            print(f"     synced -> {plugin_assets / target.name}")
        imported += 1

    if imported == 0:
        print(f"No redrawn files found in {in_dir}. Place blink.png / smug.png / happy.png / focus.png / shock.png / talk.png there and re-run.")
    else:
        print(f"\nDone! Imported {imported} expression patch(es). Refresh panel or restart desktop overlay to preview.")


if __name__ == "__main__":
    main()
