"""
High-precision green-screen MP4 -> Transparent VP9-Alpha WebM converter for agy-catgirl-pet.
Uses border-connected green-excess soft matting + despill so anime indigo/cyan hair and
glowing cyan props stay 100% intact with zero green halo.

Usage:
  python tools/convert_greenscreen_webm.py --input video.mp4 --output assets/webm/eat_feast.webm --height 600
"""
import argparse
import re
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy import ndimage


def find_ffmpeg():
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return None


def probe_video(ff, path):
    p = subprocess.run([ff, "-i", str(path)], capture_output=True, text=True)
    text = p.stderr
    m_size = re.search(r"Video:.*?,\s*(\d{2,5})x(\d{2,5})", text)
    m_fps = re.search(r"(\d+(?:\.\d+)?)\s*fps", text)
    if not m_size:
        raise RuntimeError(f"Could not probe video dimensions for {path}")
    w, h = int(m_size.group(1)), int(m_size.group(2))
    fps = float(m_fps.group(1)) if m_fps else 24.0
    return w, h, fps


def key_frame_rgba(frame_rgb, bg_rgb, low_excess=12.0, high_excess=44.0):
    """
    Border-connected + enclosed-hair-hole green-excess soft matte + strong green spill suppression.
    Cleans both outer green-screen haze (e.g. AI video glow halo) and tiny green holes trapped inside wavy hair locks,
    while keeping indigo/cyan anime hair (B >= G) 100% untouched.
    """
    h, w, _ = frame_rgb.shape
    r = frame_rgb[:, :, 0].astype(np.float32)
    g = frame_rgb[:, :, 1].astype(np.float32)
    b = frame_rgb[:, :, 2].astype(np.float32)

    max_rb = np.maximum(r, b)
    g_excess = g - max_rb

    # Color distance to sampled green-screen reference
    dist_bg = np.sqrt(
        (r - bg_rgb[0]) ** 2 + (g - bg_rgb[1]) ** 2 + (b - bg_rgb[2]) ** 2
    )

    # 1. Outer green-screen region (connected to canvas border, captures subtle green fog/glow)
    outer_cand = (g_excess > low_excess) & ((dist_bg < 135.0) | (g_excess > high_excess * 0.7))
    labeled, _ = ndimage.label(outer_cand)
    border_labels = set()
    border_labels.update(np.unique(labeled[0, :]).tolist())
    border_labels.update(np.unique(labeled[h - 1, :]).tolist())
    border_labels.update(np.unique(labeled[:, 0]).tolist())
    border_labels.update(np.unique(labeled[:, w - 1]).tolist())
    border_labels.discard(0)
    ext_green = np.isin(labeled, list(border_labels)) if border_labels else np.zeros((h, w), dtype=bool)

    # 2. Enclosed pure-green backdrop pockets trapped inside wavy hair loops / under arms
    # Safe because anime character palette is indigo/purple/cyan (B >= G), white, black, and warm skin — zero pure green!
    inner_green = (g_excess > high_excess * 0.62) & (dist_bg < 115.0) & (g > 110.0) & (r < g * 0.78) & (b < g * 0.84)
    all_green = ext_green | inner_green

    # Dilate mask by 3px to clean soft anti-aliased outlines and faint green rim-glow
    fringe_zone = ndimage.binary_dilation(all_green, iterations=3)

    # Compute crisp yet anti-aliased alpha
    alpha_f = np.ones((h, w), dtype=np.float32)
    ramp = np.clip((high_excess - g_excess) / max(1.0, (high_excess - low_excess)), 0.0, 1.0)
    # Suppress low-opacity green fog cleanly to 0
    ramp = np.where(ramp < 0.28, 0.0, (ramp - 0.28) / 0.72)
    alpha_f = np.where(all_green, np.where(g_excess >= high_excess * 0.88, 0.0, ramp * ramp), alpha_f)

    # Soften remaining fringe pixels touching removed green screen
    edge_only = fringe_zone & (~all_green)
    edge_ramp = np.clip((high_excess * 0.58 - g_excess) / max(1.0, high_excess * 0.58 - 4.0), 0.0, 1.0)
    alpha_f = np.where(edge_only & (g_excess > 4.0), np.minimum(alpha_f, edge_ramp), alpha_f)

    # Strong despill on fringe + any slight green tint on dark hair/outlines
    out_r = r.copy()
    out_g = g.copy()
    out_b = b.copy()
    spill_mask = fringe_zone & (g_excess > 2.0)
    out_g = np.where(spill_mask, np.minimum(out_g, max_rb), out_g)
    # Also remove subtle residual green spill anywhere on dark outer silhouettes
    global_spill = (g_excess > 10.0) & (b < g) & (r < g)
    out_g = np.where(global_spill, np.minimum(out_g, max_rb + 1.0), out_g)

    semi = fringe_zone & (alpha_f > 0.02) & (alpha_f < 0.82)
    out_r = np.where(semi, out_r * 0.86, out_r)
    out_g = np.where(semi, out_g * 0.80, out_g)
    out_b = np.where(semi, out_b * 0.90, out_b)

    alpha_u8 = np.clip(np.round(alpha_f * 255.0), 0, 255).astype(np.uint8)
    out = np.empty((h, w, 4), dtype=np.uint8)
    out[:, :, 0] = np.clip(out_r, 0, 255).astype(np.uint8)
    out[:, :, 1] = np.clip(out_g, 0, 255).astype(np.uint8)
    out[:, :, 2] = np.clip(out_b, 0, 255).astype(np.uint8)
    out[:, :, 3] = alpha_u8
    out[alpha_u8 < 8, :3] = 0
    out[alpha_u8 < 8, 3] = 0
    return out


def convert_video(inp: Path, out: Path, target_height: int = 600, crf: int = 26, bitrate: str = "950k"):
    ff = find_ffmpeg()
    if not ff:
        raise RuntimeError("ffmpeg not found (install ffmpeg or Python package imageio-ffmpeg).")

    src_w, src_h, fps = probe_video(ff, inp)
    if target_height and target_height < src_h:
        out_h = target_height - (target_height % 2)
        out_w = int(round(src_w * (out_h / src_h)))
        out_w -= out_w % 2
    else:
        out_w = src_w - (src_w % 2)
        out_h = src_h - (src_h % 2)

    out.parent.mkdir(parents=True, exist_ok=True)

    dec_cmd = [
        ff,
        "-v",
        "error",
        "-i",
        str(inp),
        "-vf",
        f"scale={out_w}:{out_h}:flags=lanczos",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
    ]
    enc_cmd = [
        ff,
        "-y",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        f"{out_w}x{out_h}",
        "-r",
        f"{fps:.3f}",
        "-i",
        "pipe:0",
        "-c:v",
        "libvpx-vp9",
        "-pix_fmt",
        "yuva420p",
        "-crf",
        str(crf),
        "-b:v",
        bitrate,
        "-deadline",
        "good",
        "-cpu-used",
        "4",
        "-row-mt",
        "1",
        "-threads",
        "8",
        "-auto-alt-ref",
        "0",
        "-an",
        str(out),
    ]

    dec = subprocess.Popen(dec_cmd, stdout=subprocess.PIPE)
    enc = subprocess.Popen(enc_cmd, stdin=subprocess.PIPE)
    frame_bytes = out_w * out_h * 3
    bg_rgb = None
    count = 0

    try:
        while True:
            raw = dec.stdout.read(frame_bytes)
            if len(raw) < frame_bytes:
                break
            frame = np.frombuffer(raw, dtype=np.uint8).reshape((out_h, out_w, 3))
            if bg_rgb is None:
                # Sample median of 4 outer 12x12 corner patches as exact green-screen reference
                patches = np.concatenate(
                    [
                        frame[:12, :12].reshape(-1, 3),
                        frame[:12, -12:].reshape(-1, 3),
                        frame[-12:, :12].reshape(-1, 3),
                        frame[-12:, -12:].reshape(-1, 3),
                    ],
                    axis=0,
                )
                bg_rgb = np.median(patches, axis=0).astype(np.float32)
                bg_excess = float(bg_rgb[1] - max(bg_rgb[0], bg_rgb[2]))
                low_ex = max(8.0, bg_excess * 0.12)
                high_ex = max(28.0, bg_excess * 0.48)
            rgba = key_frame_rgba(frame, bg_rgb, low_excess=low_ex, high_excess=high_ex)
            enc.stdin.write(rgba.tobytes())
            count += 1
    finally:
        if dec.stdout:
            dec.stdout.close()
        if enc.stdin:
            enc.stdin.close()
        dec.wait()
        enc.wait()

    if enc.returncode != 0:
        raise RuntimeError(f"ffmpeg VP9 encode failed with exit code {enc.returncode}")
    kb = out.stat().st_size / 1024.0
    print(f"[OK] {inp.name} -> {out.name} ({out_w}x{out_h}, {count} frames @ {fps:.1f}fps, bg={bg_rgb.astype(int).tolist()}, {kb:.1f} KB)")


def main():
    parser = argparse.ArgumentParser(description="Convert green-screen MP4 to transparent VP9-Alpha WebM.")
    parser.add_argument("--input", required=True, help="Input green-screen MP4 path.")
    parser.add_argument("--output", required=True, help="Output transparent .webm path.")
    parser.add_argument("--height", type=int, default=600, help="Output video height (default 600).")
    parser.add_argument("--crf", type=int, default=26, help="VP9 CRF quality (lower=better, default 26).")
    parser.add_argument("--bitrate", default="950k", help="Target max bitrate (default 950k).")
    args = parser.parse_args()
    convert_video(Path(args.input), Path(args.output), target_height=args.height, crf=args.crf, bitrate=args.bitrate)


if __name__ == "__main__":
    main()
