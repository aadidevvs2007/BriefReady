"""End-to-end reproducible generator for BriefReady Tutorial V3.

Generates:
  - Offline Windows SAPI5 TTS narration (zero cloud TTS / zero Gemini API calls)
  - Live isolated local demo UI captures via Playwright Chromium (1280x720)
  - Smooth 24 fps H.264 + AAC faststart MP4 (`frontend/public/tutorial/briefready-walkthrough-v3.mp4`)
  - WebVTT & SRT subtitles (`captions.vtt`, `captions.srt`), WebVTT chapters (`chapters.vtt`)
  - Markdown transcript (`transcript.md`), 1280x720 thumbnail (`thumbnail.png`)
  - Typed metadata update in `frontend/src/lib/tutorialChapters.ts` after MP4 validation
"""

from __future__ import annotations

import argparse
import fractions
import json
import math
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from typing import Dict, List, Tuple
import urllib.request
import wave

import av
import numpy as np
from PIL import Image, ImageDraw, ImageFont
import win32com.client

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

from tutorial_v3_script import CHAPTER_SPECS  # noqa: E402


FPS = 24
WIDTH = 1280
HEIGHT = 720
AUDIO_RATE = 44100
CUE_GAP_SEC = 0.45
CHAPTER_GAP_SEC = 0.70


def find_free_port(preferred: int) -> int:
    for p in range(preferred, preferred + 50):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(("127.0.0.1", p)) != 0:
                return p
    raise RuntimeError(f"No free port near {preferred}")


def wait_for_http(url: str, timeout_sec: float = 90.0) -> None:
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=3) as resp:
                if 200 <= resp.status < 400:
                    return
        except Exception:
            pass
        time.sleep(0.5)
    raise TimeoutError(f"Timed out waiting for {url}")


def fmt_vtt_ts(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    h = ms_total // 3_600_000
    m = (ms_total % 3_600_000) // 60_000
    s = (ms_total % 60_000) // 1000
    ms = ms_total % 1000
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def fmt_srt_ts(seconds: float) -> str:
    return fmt_vtt_ts(seconds).replace(".", ",")


def fmt_mmss(seconds: float) -> str:
    total_sec = max(0, int(round(seconds)))
    m = total_sec // 60
    s = total_sec % 60
    return f"{m:02d}:{s:02d}"


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        "C:/Windows/Fonts/segoeui.ttf" if not bold else "C:/Windows/Fonts/segoeuib.ttf",
        "C:/Windows/Fonts/arial.ttf" if not bold else "C:/Windows/Fonts/arialbd.ttf",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                pass
    return ImageFont.load_default()


def read_wav_float32_resampled(wav_path: Path, target_rate: int = AUDIO_RATE) -> Tuple[np.ndarray, float]:
    with wave.open(str(wav_path), "rb") as w:
        ch = w.getnchannels()
        sw = w.getsampwidth()
        sr = w.getframerate()
        nframes = w.getnframes()
        raw = w.readframes(nframes)

    if sw != 2:
        raise ValueError(f"Expected 16-bit PCM WAV at {wav_path}, got sample width {sw}")
    data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if ch > 1:
        data = data.reshape(-1, ch).mean(axis=1)
    duration = len(data) / float(sr)
    if sr != target_rate and len(data) > 1:
        target_len = int(round(len(data) * (target_rate / float(sr))))
        x_old = np.linspace(0.0, 1.0, num=len(data), endpoint=False)
        x_new = np.linspace(0.0, 1.0, num=target_len, endpoint=False)
        data = np.interp(x_new, x_old, data).astype(np.float32)
    return data, duration


def synthesize_tts_cues(audio_dir: Path, rate: int = 0) -> Tuple[Dict[str, dict], float]:
    audio_dir.mkdir(parents=True, exist_ok=True)
    voice = win32com.client.Dispatch("SAPI.SpVoice")
    for token in voice.GetVoices():
        if "David" in token.GetDescription():
            voice.Voice = token
            break
    voice.Rate = rate  # 0 = natural clear speaking speed

    cue_audio: Dict[str, dict] = {}
    t_cursor = 0.0
    for ch_idx, chapter in enumerate(CHAPTER_SPECS):
        for cue_idx, cue in enumerate(chapter["cues"]):
            wav_path = audio_dir / f"{cue['id']}.wav"
            fs = win32com.client.Dispatch("SAPI.SpFileStream")
            fs.Open(str(wav_path), 3)
            voice.AudioOutputStream = fs
            voice.Speak(cue["text"])
            fs.Close()

            samples, dur = read_wav_float32_resampled(wav_path, target_rate=AUDIO_RATE)
            gap = CHAPTER_GAP_SEC if cue_idx == len(chapter["cues"]) - 1 else CUE_GAP_SEC
            if ch_idx == len(CHAPTER_SPECS) - 1 and cue_idx == len(chapter["cues"]) - 1:
                gap = 1.2
            cue_audio[cue["id"]] = {
                "samples": samples,
                "speech_duration": dur,
                "gap": gap,
                "start": t_cursor,
                "speech_end": t_cursor + dur,
                "end": t_cursor + dur + gap,
            }
            t_cursor += dur + gap

    return cue_audio, t_cursor


def draw_cursor(img: Image.Image, x: float, y: float, click_alpha: float = 0.0) -> Image.Image:
    out = img.copy().convert("RGBA")
    overlay = Image.new("RGBA", out.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    ix, iy = int(round(x)), int(round(y))

    if click_alpha > 0.02:
        radius = int(12 + (1.0 - click_alpha) * 18)
        alpha = int(190 * click_alpha)
        draw.ellipse(
            (ix - radius, iy - radius, ix + radius, iy + radius),
            outline=(79, 70, 229, alpha),
            fill=(99, 102, 241, int(alpha * 0.25)),
            width=3,
        )

    # Crisp shadowed cursor arrow polygon
    poly = [
        (ix, iy),
        (ix, iy + 22),
        (ix + 6, iy + 17),
        (ix + 11, iy + 26),
        (ix + 15, iy + 24),
        (ix + 10, iy + 15),
        (ix + 17, iy + 15),
    ]
    shadow = [(px + 2, py + 2) for (px, py) in poly]
    draw.polygon(shadow, fill=(15, 23, 42, 110))
    draw.polygon(poly, fill=(255, 255, 255, 255), outline=(15, 23, 42, 255))

    return Image.alpha_composite(out, overlay).convert("RGB")


def overlay_chapter_pill(
    img: Image.Image, chapter_num: int, title: str, opacity: float
) -> Image.Image:
    if opacity <= 0.02:
        return img
    out = img.copy().convert("RGBA")
    overlay = Image.new("RGBA", out.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    font = load_font(16, bold=True)
    label = f"Ch {chapter_num}  •  {title}"
    bbox = draw.textbbox((0, 0), label, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    pad_x, pad_y = 14, 8
    x2 = WIDTH - 20
    x1 = x2 - tw - pad_x * 2
    y1 = 18
    y2 = y1 + th + pad_y * 2
    a = int(225 * opacity)
    draw.rounded_rectangle(
        (x1, y1, x2, y2),
        radius=10,
        fill=(15, 23, 42, a),
        outline=(99, 102, 241, int(245 * opacity)),
        width=2,
    )
    draw.text((x1 + pad_x, y1 + pad_y - 2), label, font=font, fill=(248, 250, 252, int(255 * opacity)))
    return Image.alpha_composite(out, overlay).convert("RGB")


def render_safeguards_recap_card(base_img: Image.Image) -> Image.Image:
    base = base_img.copy().convert("RGBA")
    dim = Image.new("RGBA", base.size, (15, 23, 42, 238))
    comp = Image.alpha_composite(base, dim)
    draw = ImageDraw.Draw(comp)

    title_f = load_font(34, bold=True)
    sub_f = load_font(18, bold=False)
    card_t = load_font(20, bold=True)
    card_b = load_font(15, bold=False)

    draw.text(
        (96, 84),
        "BriefReady v3 Trust & Accountability Safeguards",
        font=title_f,
        fill=(255, 255, 255, 255),
    )
    draw.text(
        (96, 134),
        "Deterministic Python verification + immutable PostgreSQL revision lineage around bounded AI.",
        font=sub_f,
        fill=(199, 210, 254, 255),
    )

    cards = [
        (
            "1. Evidence-Verified Grounding",
            "Every requirement & proposal quote is substring-verified against client input. Unsupported claims never pass quietly.",
        ),
        (
            "2. Canonical Baseline Integrity",
            "SHA-256 baseline state hashes ensure side-by-side diffs compare exact saved snapshots before approval.",
        ),
        (
            "3. Explicit Human Boundaries",
            "Accepting AI feedback stages a draft brief only; Decision Ledger entries require written client confirmation.",
        ),
        (
            "4. Non-Destructive History",
            "Manual brief edits, custom checklist items, review links, and superseded milestones stay preserved across updates.",
        ),
    ]

    for idx, (ct, cb) in enumerate(cards):
        col = idx % 2
        row = idx // 2
        x1 = 96 + col * 556
        y1 = 200 + row * 196
        x2 = x1 + 528
        y2 = y1 + 172
        draw.rounded_rectangle(
            (x1, y1, x2, y2),
            radius=14,
            fill=(30, 41, 59, 240),
            outline=(99, 102, 241, 220),
            width=2,
        )
        draw.text((x1 + 24, y1 + 24), ct, font=card_t, fill=(165, 180, 252, 255))
        # Wrap body text manually
        words = cb.split()
        lines: List[str] = []
        cur = ""
        for w in words:
            cand = f"{cur} {w}".strip()
            if len(cand) > 54:
                lines.append(cur)
                cur = w
            else:
                cur = cand
        if cur:
            lines.append(cur)
        for li, line in enumerate(lines[:4]):
            draw.text((x1 + 24, y1 + 64 + li * 24), line, font=card_b, fill=(226, 232, 240, 255))

    draw.text(
        (96, 626),
        "BriefReady Release Candidate (v0.2.x)  •  Zero auto-confirmed scope decisions  •  Full audit provenance",
        font=card_b,
        fill=(148, 163, 184, 255),
    )
    return comp.convert("RGB")


def generate_thumbnail(base_img_path: Path, out_thumb_path: Path) -> None:
    base = Image.open(base_img_path).convert("RGBA").resize((WIDTH, HEIGHT))
    overlay = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    # Dark bottom banner for instant readability at small preview sizes
    draw.rectangle((0, 0, WIDTH, 92), fill=(15, 23, 42, 235))
    draw.rectangle((0, HEIGHT - 120, WIDTH, HEIGHT), fill=(15, 23, 42, 235))

    head_f = load_font(30, bold=True)
    sub_f = load_font(20, bold=False)
    pill_f = load_font(16, bold=True)

    draw.text((36, 26), "BriefReady Walkthrough v3", font=head_f, fill=(255, 255, 255, 255))
    draw.rounded_rectangle(
        (WIDTH - 340, 24, WIDTH - 36, 68),
        radius=10,
        fill=(79, 70, 229, 255),
    )
    draw.text((WIDTH - 318, 35), "12 Chapters  •  End-to-End Flow", font=pill_f, fill=(255, 255, 255, 255))

    draw.text(
        (36, HEIGHT - 96),
        "Client Request → Scoping Intelligence → Review Portal → Feedback Triage → Verified Revisions",
        font=sub_f,
        fill=(226, 232, 240, 255),
    )
    draw.text(
        (36, HEIGHT - 54),
        "Evidence-grounded proposals, edit preservation, canonical baseline diffing & bidirectional history restore",
        font=pill_f,
        fill=(165, 180, 252, 255),
    )
    final = Image.alpha_composite(base, overlay).convert("RGB")
    out_thumb_path.parent.mkdir(parents=True, exist_ok=True)
    final.save(out_thumb_path, format="PNG", optimize=True)


def write_tracks_and_ts(
    cue_audio: Dict[str, dict],
    total_duration: float,
    tutorial_dir: Path,
    chapters_ts_path: Path,
) -> None:
    vtt_lines = ["WEBVTT", ""]
    srt_lines: List[str] = []
    ch_vtt_lines = ["WEBVTT", ""]
    transcript_md: List[str] = [
        "# BriefReady Walkthrough v3 Transcript",
        "",
        "Complete chapter-by-chapter transcript synchronized with `briefready-walkthrough-v3.mp4`.",
        "",
        "> **Version history note:** Tutorial v3 supersedes walkthrough v2 (`7450e13`, 11 chapters, `07:12`) and expands coverage to include safe open-draft replacement, bidirectionally restored revisions, review-link revocation/replacement, brief `.md`/`.txt`/`.docx` export, and saved-edit preservation on accept triage. Tutorial v2 remains preserved cleanly in Git history at commit `7450e13`.",
        "",
        "## Chapters",
        "",
    ]

    ts_chapters = []
    cue_counter = 0

    for ch in CHAPTER_SPECS:
        cues = ch["cues"]
        ch_start = cue_audio[cues[0]["id"]]["start"]
        ch_end = cue_audio[cues[-1]["id"]]["end"]
        ch_dur = ch_end - ch_start
        ch_start_label = fmt_mmss(ch_start)
        ch_dur_label = fmt_mmss(ch_dur)

        ch_vtt_lines.extend(
            [
                str(ch["number"]),
                f"{fmt_vtt_ts(ch_start)} --> {fmt_vtt_ts(ch_end)}",
                f"{ch['number']}. {ch['title']}",
                "",
            ]
        )
        transcript_md.append(
            f"- **[{ch_start_label}] {ch['number']}. {ch['title']}** ({ch_dur_label})"
        )

        ts_cues = []
        for cue in cues:
            cue_counter += 1
            meta = cue_audio[cue["id"]]
            s_t = meta["start"]
            e_t = min(meta["speech_end"] + 0.15, meta["end"])
            vtt_lines.extend(
                [
                    str(cue_counter),
                    f"{fmt_vtt_ts(s_t)} --> {fmt_vtt_ts(e_t)}",
                    cue["text"],
                    "",
                ]
            )
            srt_lines.extend(
                [
                    str(cue_counter),
                    f"{fmt_srt_ts(s_t)} --> {fmt_srt_ts(e_t)}",
                    cue["text"],
                    "",
                ]
            )
            ts_cues.append(
                {
                    "id": cue["id"],
                    "startSeconds": round(s_t, 2),
                    "timestampLabel": fmt_mmss(s_t),
                    "text": cue["text"],
                }
            )

        ts_chapters.append(
            {
                "id": ch["id"],
                "number": ch["number"],
                "title": ch["title"],
                "startSeconds": round(ch_start, 2),
                "endSeconds": round(ch_end, 2),
                "timestampLabel": ch_start_label,
                "durationLabel": ch_dur_label,
                "description": ch["description"],
                "cues": ts_cues,
            }
        )

    transcript_md.extend(["", "---", ""])
    for ch_obj in ts_chapters:
        transcript_md.append(
            f"## {ch_obj['number']}. {ch_obj['title']} ({ch_obj['timestampLabel']})"
        )
        transcript_md.append("")
        transcript_md.append(f"*{ch_obj['description']}*")
        transcript_md.append("")
        for cue_obj in ch_obj["cues"]:
            transcript_md.append(f"**[{cue_obj['timestampLabel']}]** {cue_obj['text']}")
            transcript_md.append("")

    (tutorial_dir / "captions.vtt").write_text("\n".join(vtt_lines), encoding="utf-8")
    (tutorial_dir / "captions.srt").write_text("\n".join(srt_lines), encoding="utf-8")
    (tutorial_dir / "chapters.vtt").write_text("\n".join(ch_vtt_lines), encoding="utf-8")
    (tutorial_dir / "transcript.md").write_text("\n".join(transcript_md), encoding="utf-8")

    ts_header = """export interface TutorialTranscriptCue {
  id: string;
  startSeconds: number;
  timestampLabel: string;
  text: string;
}

export interface TutorialChapter {
  id: string;
  number: number;
  title: string;
  startSeconds: number;
  endSeconds: number;
  timestampLabel: string;
  durationLabel: string;
  description: string;
  cues: TutorialTranscriptCue[];
}

export const TUTORIAL_VIDEO_SRC = "/tutorial/briefready-walkthrough-v3.mp4";
export const TUTORIAL_CAPTIONS_SRC = "/tutorial/captions.vtt";
export const TUTORIAL_CHAPTERS_SRC = "/tutorial/chapters.vtt";
export const TUTORIAL_TRANSCRIPT_SRC = "/tutorial/transcript.md";
export const TUTORIAL_THUMBNAIL_SRC = "/tutorial/thumbnail.png";
export const TUTORIAL_DURATION_SECONDS = """
    ts_body = (
        f"{round(total_duration, 2)};\n\n"
        + f"export const TUTORIAL_CHAPTERS: TutorialChapter[] = {json.dumps(ts_chapters, indent=2)};\n\n"
        + """export function getActiveTutorialChapter(
  currentTimeSeconds: number
): TutorialChapter {
  for (let i = TUTORIAL_CHAPTERS.length - 1; i >= 0; i -= 1) {
    if (currentTimeSeconds >= TUTORIAL_CHAPTERS[i].startSeconds) {
      return TUTORIAL_CHAPTERS[i];
    }
  }
  return TUTORIAL_CHAPTERS[0];
}
"""
    )
    chapters_ts_path.write_text(ts_header + ts_body, encoding="utf-8")


def encode_mp4(
    cue_audio: Dict[str, dict],
    frames_dir: Path,
    manifest: dict,
    out_mp4: Path,
) -> None:
    scenes = manifest["scenes"]
    out_mp4.parent.mkdir(parents=True, exist_ok=True)

    # Cache loaded raw screenshots for speed
    raw_cache: Dict[str, Image.Image] = {}
    def load_shot(fname: str) -> Image.Image:
        if fname not in raw_cache:
            raw_cache[fname] = Image.open(frames_dir / fname).convert("RGB").resize((WIDTH, HEIGHT))
        return raw_cache[fname]

    recap_card_img: Image.Image | None = None

    container = av.open(str(out_mp4), mode="w", options={"movflags": "faststart"})
    vstream = container.add_stream("libx264", rate=FPS)
    vstream.width = WIDTH
    vstream.height = HEIGHT
    vstream.pix_fmt = "yuv420p"
    vstream.options = {"crf": "21", "preset": "veryfast", "tune": "stillimage"}

    astream = container.add_stream("aac", rate=AUDIO_RATE)
    astream.bit_rate = 128000

    all_audio_chunks: List[np.ndarray] = []
    prev_cursor = (640.0, 360.0)
    frame_pts = 0

    for ch in CHAPTER_SPECS:
        ch_start = cue_audio[ch["cues"][0]["id"]]["start"]
        for cue in ch["cues"]:
            meta = cue_audio[cue["id"]]
            samples = meta["samples"]
            gap_samples = np.zeros(int(round(meta["gap"] * AUDIO_RATE)), dtype=np.float32)
            all_audio_chunks.append(samples)
            all_audio_chunks.append(gap_samples)

            scene_shots = scenes.get(cue["scene"]) or scenes["brief_export_menu"]
            cue_total_frames = max(
                1,
                int(round((meta["end"]) * FPS)) - frame_pts,
            )

            for f_i in range(cue_total_frames):
                t_abs = frame_pts / float(FPS)
                rel_t = f_i / float(cue_total_frames)
                shot_idx = min(len(scene_shots) - 1, int(rel_t * len(scene_shots)))
                shot = scene_shots[shot_idx]

                local_rel = (rel_t * len(scene_shots)) - shot_idx
                start_pt = prev_cursor if shot_idx == 0 else (scene_shots[shot_idx - 1]["x"], scene_shots[shot_idx - 1]["y"])
                end_pt = (float(shot["x"]), float(shot["y"]))

                move_u = min(1.0, local_rel / 0.45)
                ease = move_u * move_u * (3.0 - 2.0 * move_u)
                cx = start_pt[0] + (end_pt[0] - start_pt[0]) * ease
                cy = start_pt[1] + (end_pt[1] - start_pt[1]) * ease

                click_alpha = 0.0
                if shot.get("click") and 0.42 <= local_rel <= 0.72:
                    click_alpha = max(0.0, 1.0 - (local_rel - 0.42) / 0.30)

                if cue["scene"] in ("closing_safeguards_recap", "closing_outro"):
                    if recap_card_img is None:
                        recap_card_img = render_safeguards_recap_card(load_shot(shot["file"]))
                    frame_img = recap_card_img
                else:
                    frame_img = draw_cursor(load_shot(shot["file"]), cx, cy, click_alpha)

                # Chapter badge fades cleanly over 2.8 seconds at chapter start
                since_ch = t_abs - ch_start
                if 0.0 <= since_ch <= 2.8:
                    op = 1.0 if since_ch < 2.1 else max(0.0, (2.8 - since_ch) / 0.7)
                    frame_img = overlay_chapter_pill(frame_img, ch["number"], ch["title"], op)

                vf = av.VideoFrame.from_ndarray(np.asarray(frame_img), format="rgb24")
                vf.pts = frame_pts
                vf.time_base = fractions.Fraction(1, FPS)
                for pkt in vstream.encode(vf):
                    container.mux(pkt)
                frame_pts += 1

            prev_cursor = (float(scene_shots[-1]["x"]), float(scene_shots[-1]["y"]))

    for pkt in vstream.encode(None):
        container.mux(pkt)

    full_audio = np.concatenate(all_audio_chunks).astype(np.float32)
    # Match exact video length
    expected_samples = int(round((frame_pts / float(FPS)) * AUDIO_RATE))
    if len(full_audio) < expected_samples:
        full_audio = np.pad(full_audio, (0, expected_samples - len(full_audio)))
    else:
        full_audio = full_audio[:expected_samples]

    audio_cursor = 0
    chunk_size = 1024
    while audio_cursor < len(full_audio):
        seg = full_audio[audio_cursor : audio_cursor + chunk_size]
        af = av.AudioFrame.from_ndarray(seg.reshape(1, -1), format="fltp", layout="mono")
        af.sample_rate = AUDIO_RATE
        af.pts = audio_cursor
        af.time_base = fractions.Fraction(1, AUDIO_RATE)
        for pkt in astream.encode(af):
            container.mux(pkt)
        audio_cursor += len(seg)

    for pkt in astream.encode(None):
        container.mux(pkt)
    container.close()


def validate_mp4(mp4_path: Path) -> dict:
    if not mp4_path.exists():
        raise FileNotFoundError(f"Missing output MP4: {mp4_path}")
    size_mb = mp4_path.stat().st_size / (1024.0 * 1024.0)
    c = av.open(str(mp4_path))
    dur = (c.duration or 0) / 1_000_000.0
    vstreams = [s for s in c.streams if s.type == "video"]
    astreams = [s for s in c.streams if s.type == "audio"]
    if not vstreams or not astreams:
        c.close()
        raise RuntimeError(f"MP4 missing streams: video={len(vstreams)} audio={len(astreams)}")
    vs = vstreams[0]
    w, h = vs.codec_context.width, vs.codec_context.height
    codec_v = vs.codec_context.name
    codec_a = astreams[0].codec_context.name

    # Verify non-black frames across start/middle/end
    sample_means = []
    for target_s in (2.0, dur * 0.5, max(1.0, dur - 2.0)):
        c.seek(int(target_s * 1_000_000))
        for frame in c.decode(vs):
            arr = frame.to_ndarray(format="rgb24")
            sample_means.append(float(arr.mean()))
            break
    c.close()
    if any(m < 8.0 for m in sample_means):
        raise RuntimeError(f"Detected potential black frame in MP4: means={sample_means}")

    return {
        "path": str(mp4_path),
        "size_mb": round(size_mb, 2),
        "duration_seconds": round(dur, 2),
        "width": w,
        "height": h,
        "video_codec": codec_v,
        "audio_codec": codec_a,
        "sample_frame_luma_means": [round(m, 1) for m in sample_means],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build BriefReady Tutorial V3 deliverables")
    parser.add_argument("--work-dir", default="", help="Optional external scratch directory")
    parser.add_argument("--tts-only", action="store_true", help="Synthesize TTS only to inspect duration")
    parser.add_argument("--reencode-only", action="store_true", help="Encode MP4 and metadata from existing work-dir captures")
    args = parser.parse_args()

    tmp_ctx = None
    if args.work_dir:
        work_dir = Path(args.work_dir)
        work_dir.mkdir(parents=True, exist_ok=True)
    else:
        tmp_ctx = tempfile.TemporaryDirectory(prefix="briefready_tut_v3_")
        work_dir = Path(tmp_ctx.name)

    backend_proc = None
    frontend_proc = None
    try:
        audio_dir = work_dir / "audio"
        frames_dir = work_dir / "frames"

        print("[1/5] Synthesizing offline Windows SAPI5 narration...")
        cue_audio, total_duration = synthesize_tts_cues(audio_dir, rate=0)
        print(f"      Total narration duration: {total_duration:.2f}s ({fmt_mmss(total_duration)})")
        if args.tts_only:
            for ch in CHAPTER_SPECS:
                st = cue_audio[ch["cues"][0]["id"]]["start"]
                print(f"      Ch {ch['number']:02d} ({ch['title']}): starts at {st:.2f}s")
            return

        if not args.reencode_only:
            api_port = find_free_port(8788)
            web_port = find_free_port(3100)

            print(f"[2/5] Starting isolated local demo backend on :{api_port} & Next.js on :{web_port}...")
            backend_proc = subprocess.Popen(
                [
                    sys.executable,
                    str(REPO_ROOT / "scripts" / "tutorial_v3_demo_server.py"),
                    "--port",
                    str(api_port),
                    "--frontend-port",
                    str(web_port),
                ],
                cwd=str(REPO_ROOT),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            wait_for_http(f"http://127.0.0.1:{api_port}/ready", timeout_sec=30.0)

            fe_env = os.environ.copy()
            fe_env["NEXT_PUBLIC_API_BASE_URL"] = f"http://127.0.0.1:{api_port}"
            fe_env["NEXT_PUBLIC_SUPABASE_URL"] = f"http://127.0.0.1:{api_port}"
            fe_env["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"] = "demo-publishable-key"
            fe_env["NEXT_PUBLIC_TURNSTILE_SITE_KEY"] = ""
            fe_env["NEXT_PUBLIC_PASSWORD_RECOVERY_ENABLED"] = "false"
            fe_env["NEXT_PUBLIC_DEMO_EMAIL"] = "demo.owner@briefready.invalid"
            fe_env["NEXT_PUBLIC_DEMO_PASSWORD"] = "local-walkthrough-demo"
            fe_env["NEXT_PUBLIC_MAINTENANCE_MODE"] = "false"

            next_bin = REPO_ROOT / "frontend" / "node_modules" / "next" / "dist" / "bin" / "next"
            frontend_proc = subprocess.Popen(
                ["node", str(next_bin), "dev", "-p", str(web_port), "-H", "127.0.0.1"],
                cwd=str(REPO_ROOT / "frontend"),
                env=fe_env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            wait_for_http(f"http://127.0.0.1:{web_port}/login", timeout_sec=120.0)

            print("[3/5] Capturing real browser UI scenes with Playwright Chromium...")
            subprocess.run(
                [
                    "node",
                    str(REPO_ROOT / "scripts" / "tutorial_v3_driver.mjs"),
                    "--base-url",
                    f"http://localhost:{web_port}",
                    "--out-dir",
                    str(frames_dir),
                ],
                cwd=str(REPO_ROOT),
                check=True,
            )
        else:
            print("[2-3/5] Reusing existing captured frames in work-dir...")
        manifest = json.loads((frames_dir / "manifest.json").read_text(encoding="utf-8"))

        print("[4/5] Encoding 1280x720 H.264+AAC faststart Tutorial V3 MP4...")
        tutorial_dir = REPO_ROOT / "frontend" / "public" / "tutorial"
        mp4_out = tutorial_dir / "briefready-walkthrough-v3.mp4"
        encode_mp4(cue_audio, frames_dir, manifest, mp4_out)

        print("[5/5] Validating MP4 & writing captions, chapters, thumbnail, transcript & TS metadata...")
        report = validate_mp4(mp4_out)
        generate_thumbnail(frames_dir / "thumbnail_base.png", tutorial_dir / "thumbnail.png")
        write_tracks_and_ts(
            cue_audio,
            report["duration_seconds"],
            tutorial_dir,
            REPO_ROOT / "frontend" / "src" / "lib" / "tutorialChapters.ts",
        )
        print("Tutorial V3 validation passed:", json.dumps(report, indent=2))
    finally:
        for proc in (frontend_proc, backend_proc):
            if proc is not None and proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
        if tmp_ctx is not None:
            tmp_ctx.cleanup()


if __name__ == "__main__":
    main()
