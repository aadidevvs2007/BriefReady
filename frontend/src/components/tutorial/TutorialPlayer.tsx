"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  AlertCircle,
  BookOpen,
  Captions,
  FileText,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  PlayCircle,
  RotateCcw,
  X,
} from "lucide-react";
import { useOptionalAuth } from "@/contexts/AuthContext";
import {
  TUTORIAL_CAPTIONS_SRC,
  TUTORIAL_CHAPTERS,
  TUTORIAL_CHAPTERS_SRC,
  TUTORIAL_DURATION_SECONDS,
  TUTORIAL_THUMBNAIL_SRC,
  TUTORIAL_VIDEO_SRC,
  getActiveTutorialChapter,
} from "@/lib/tutorialChapters";

type PlayerMode = "collapsed" | "mini" | "maximized";

const ALLOWED_TUTORIAL_PREFIXES = [
  "/projects",
  "/workspace",
  "/dashboard",
  "/clarifications",
  "/decisions",
  "/readiness",
  "/brief",
];

function isTutorialRouteAllowed(pathname: string | null): boolean {
  if (!pathname) return false;
  return ALLOWED_TUTORIAL_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const rounded = Math.floor(seconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function TutorialPlayer() {
  const pathname = usePathname();
  const auth = useOptionalAuth();

  const routeAllowed = isTutorialRouteAllowed(pathname);
  const authReadyToShow =
    !auth?.isSupabaseEnabled || (!auth.isLoadingSession && Boolean(auth.user));
  const isVisible = routeAllowed && authReadyToShow;

  const [mode, setMode] = useState<PlayerMode>("collapsed");
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(TUTORIAL_DURATION_SECONDS);
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(true);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastVideoNodeRef = useRef<HTMLVideoElement | null>(null);
  const launcherBtnRef = useRef<HTMLButtonElement | null>(null);
  const maximizeBtnRef = useRef<HTMLButtonElement | null>(null);
  const closeMaxBtnRef = useRef<HTMLButtonElement | null>(null);
  const modeBeforeHideRef = useRef<PlayerMode>("collapsed");
  const prevVisibleRef = useRef<boolean>(isVisible);
  const pendingFocusRestoreRef = useRef<"launcher" | "maximize" | null>(null);

  const activeChapter = useMemo(
    () => getActiveTutorialChapter(currentTime),
    [currentTime]
  );

  // Sync WebVTT captions track mode reliably without remounting the video element
  const syncTextTracks = useCallback((enabled: boolean) => {
    const vid = videoRef.current;
    if (!vid || !vid.textTracks) return;
    for (let i = 0; i < vid.textTracks.length; i += 1) {
      const track = vid.textTracks[i];
      if (track.kind === "captions" || track.kind === "subtitles") {
        track.mode = enabled ? "showing" : "hidden";
      }
    }
  }, []);

  useEffect(() => {
    syncTextTracks(captionsEnabled);
  }, [captionsEnabled, syncTextTracks]);

  // If user leaves allowed routes (e.g. goes to /login or /review), pause cleanly
  useEffect(() => {
    if (prevVisibleRef.current && !isVisible) {
      modeBeforeHideRef.current = mode;
      const vid = videoRef.current ?? lastVideoNodeRef.current;
      if (vid && !vid.paused) {
        vid.pause();
      }
      setIsPlaying(false);
      setMode("collapsed");
    }
    prevVisibleRef.current = isVisible;
  }, [isVisible, mode]);

  // Restore focus appropriately after state transitions
  useEffect(() => {
    const target = pendingFocusRestoreRef.current;
    if (!target) return;
    pendingFocusRestoreRef.current = null;
    if (target === "launcher") {
      launcherBtnRef.current?.focus();
    } else if (target === "maximize") {
      maximizeBtnRef.current?.focus();
    }
  }, [mode]);

  // Move keyboard focus inside modal when maximized, and handle Escape to minimize
  useEffect(() => {
    if (mode !== "maximized") return;
    const focusTimer = window.setTimeout(() => {
      closeMaxBtnRef.current?.focus();
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        pendingFocusRestoreRef.current = "maximize";
        setMode("mini");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mode]);

  const handleOpenMini = () => {
    setMode("mini");
  };

  const handleClose = () => {
    const vid = videoRef.current;
    if (vid && !vid.paused) {
      vid.pause();
    }
    setIsPlaying(false);
    pendingFocusRestoreRef.current = "launcher";
    setMode("collapsed");
  };

  const handleMaximize = () => {
    setMode("maximized");
  };

  const handleMinimizeToCorner = () => {
    pendingFocusRestoreRef.current = "maximize";
    setMode("mini");
  };

  const handleTogglePlay = async () => {
    const vid = videoRef.current;
    if (!vid || videoError) return;
    if (vid.paused || vid.ended) {
      try {
        await vid.play();
        setIsPlaying(true);
      } catch {
        setVideoError("Playback could not start cleanly. Try pressing Play again.");
      }
    } else {
      vid.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (nextSeconds: number) => {
    const vid = videoRef.current;
    const bounded = Math.max(0, Math.min(duration || TUTORIAL_DURATION_SECONDS, nextSeconds));
    setCurrentTime(bounded);
    if (vid) {
      vid.currentTime = bounded;
    }
  };

  const handleJumpToChapter = (startSeconds: number) => {
    handleSeek(startSeconds);
    if (mode === "collapsed") {
      setMode("mini");
    }
  };

  const handleRetryVideo = () => {
    setVideoError(null);
    const vid = videoRef.current;
    if (vid) {
      vid.load();
    }
  };

  if (!isVisible) {
    return null;
  }

  const isCollapsed = mode === "collapsed";
  const isMini = mode === "mini";
  const isMax = mode === "maximized";
  const effectiveDuration = duration > 0 ? duration : TUTORIAL_DURATION_SECONDS;

  return (
    <div
      data-testid="tutorial-player-root"
      className="print:hidden"
    >
      {/* Collapsed Launcher: in-flow non-overlapping bar on mobile, fixed corner pill on tablet/desktop */}
      {isCollapsed && (
        <div
          data-testid="tutorial-launcher-container"
          className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 md:fixed md:bottom-4 md:left-4 md:z-40 md:block md:border-0 md:bg-transparent md:p-0"
        >
          <button
            ref={launcherBtnRef}
            type="button"
            data-testid="tutorial-launcher-btn"
            aria-label="Open BriefReady walkthrough video tutorial"
            aria-expanded="false"
            onClick={handleOpenMini}
            className="inline-flex min-h-[44px] items-center gap-2.5 rounded-full border border-indigo-700 bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-md transition-colors hover:border-indigo-800 hover:bg-indigo-700 active:bg-indigo-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 motion-reduce:transition-none"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/25">
              <PlayCircle className="h-5 w-5 text-white" aria-hidden="true" />
            </span>
            <span>Tutorial</span>
            <span className="hidden rounded-full bg-indigo-700/90 px-2 py-0.5 text-[11px] font-medium text-indigo-50 sm:inline">
              {formatTime(effectiveDuration)}
            </span>
          </button>
          <span className="text-xs font-medium text-slate-600 sm:hidden">
            Full workflow walkthrough · {formatTime(effectiveDuration)}
          </span>
        </div>
      )}

      {/* Backdrop when maximized (click outside minimizes to mini corner player) */}
      {isMax && (
        <div
          aria-hidden="true"
          data-testid="tutorial-modal-backdrop"
          onClick={handleMinimizeToCorner}
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-[1px] transition-opacity motion-reduce:transition-none"
        />
      )}

      {/* Single persistent container holding ONE <video> node across Collapsed <-> Mini <-> Maximized */}
      <section
        aria-label={isMax ? "BriefReady Video Tutorial" : "BriefReady Tutorial Mini Player"}
        aria-hidden={isCollapsed ? true : undefined}
        role={isCollapsed ? undefined : isMax ? "dialog" : "region"}
        aria-modal={isMax ? "true" : undefined}
        data-testid={isMax ? "tutorial-maximized-dialog" : isMini ? "tutorial-mini-player" : "tutorial-hidden-shell"}
        className={
          isCollapsed
            ? "pointer-events-none sr-only"
            : isMax
            ? "fixed inset-3 z-50 mx-auto my-auto flex max-h-[92vh] max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl sm:inset-6 motion-reduce:transition-none"
            : "fixed bottom-4 left-4 z-40 w-[calc(100vw-2rem)] max-w-[380px] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl motion-reduce:transition-none"
        }
      >
        {/* Header Bar (rendered only when expanded so zero hidden focusable controls exist when collapsed) */}
        {!isCollapsed && (
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2.5">
          <div className="min-w-0 flex items-center gap-2">
            <PlayCircle className="h-4 w-4 shrink-0 text-indigo-600" aria-hidden="true" />
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-900">
                BriefReady Walkthrough
              </p>
              <p className="truncate text-[11px] text-slate-500">
                Ch {activeChapter.number}: {activeChapter.title}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {isMini && (
              <button
                ref={maximizeBtnRef}
                type="button"
                data-testid="tutorial-maximize-btn"
                aria-label="Maximize tutorial player"
                onClick={handleMaximize}
                className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            {isMax && (
              <button
                ref={closeMaxBtnRef}
                type="button"
                data-testid="tutorial-minimize-btn"
                aria-label="Minimize to corner mini-player"
                onClick={handleMinimizeToCorner}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Minimize</span>
              </button>
            )}
            <button
              type="button"
              data-testid="tutorial-close-btn"
              aria-label="Close tutorial player"
              onClick={handleClose}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
        )}

        {/* Body Layout: Single column in Mini mode; Video + Chapters/Transcript split in Maximized */}
        <div
          className={
            isMax
              ? "grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] overflow-hidden lg:grid-cols-12 lg:grid-rows-1"
              : "flex flex-col"
          }
        >
          {/* Video + Primary Controls Pane */}
          <div
            className={
              isMax
                ? "flex min-h-0 flex-col bg-slate-950 lg:col-span-8"
                : "flex flex-col bg-slate-950"
            }
          >
            <div
              className={
                isMax
                  ? "relative flex min-h-0 w-full flex-1 items-center justify-center bg-slate-950"
                  : "relative flex aspect-video w-full items-center justify-center bg-slate-950"
              }
            >
              {videoError ? (
                <div
                  data-testid="tutorial-video-error"
                  role="alert"
                  className="flex max-w-sm flex-col items-center gap-2 p-4 text-center text-xs text-slate-200"
                >
                  <AlertCircle className="h-6 w-6 text-amber-400" aria-hidden="true" />
                  <p className="font-semibold text-white">Video playback interrupted</p>
                  <p className="text-slate-300">{videoError}</p>
                  <button
                    type="button"
                    onClick={handleRetryVideo}
                    className="mt-1 inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reload Video</span>
                  </button>
                </div>
              ) : (
                <video
                  ref={(el) => {
                    videoRef.current = el;
                    if (el) {
                      lastVideoNodeRef.current = el;
                    }
                  }}
                  tabIndex={isCollapsed ? -1 : undefined}
                  data-testid="tutorial-video-element"
                  src={TUTORIAL_VIDEO_SRC}
                  poster={TUTORIAL_THUMBNAIL_SRC}
                  preload="metadata"
                  playsInline
                  controls={isMax}
                  onLoadedMetadata={(e) => {
                    const dur = e.currentTarget.duration;
                    if (Number.isFinite(dur) && dur > 0) {
                      setDuration(dur);
                    }
                    syncTextTracks(captionsEnabled);
                  }}
                  onTimeUpdate={(e) => {
                    setCurrentTime(e.currentTarget.currentTime);
                  }}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  onError={() => {
                    setVideoError(
                      "Unable to load the walkthrough video file. You can still read the chapter guide and transcript."
                    );
                  }}
                  className="h-full w-full object-contain"
                >
                  <track
                    kind="captions"
                    srcLang="en"
                    label="English Captions"
                    src={TUTORIAL_CAPTIONS_SRC}
                  />
                  <track
                    kind="chapters"
                    srcLang="en"
                    label="Tutorial Chapters"
                    src={TUTORIAL_CHAPTERS_SRC}
                  />
                </video>
              )}
            </div>

            {/* Control Strip (rendered only when expanded so collapsed state has zero hidden focus targets) */}
            {!isCollapsed && (
            <div className="space-y-2 border-t border-slate-200 bg-white px-3 py-2.5 text-xs">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="tutorial-play-toggle"
                  aria-label={isPlaying ? "Pause tutorial video" : "Play tutorial video"}
                  onClick={() => void handleTogglePlay()}
                  disabled={Boolean(videoError)}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  {isPlaying ? (
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>

                <input
                  type="range"
                  aria-label="Seek video timeline"
                  data-testid="tutorial-seek-slider"
                  min={0}
                  max={effectiveDuration}
                  step={0.5}
                  value={Math.min(currentTime, effectiveDuration)}
                  onChange={(e) => handleSeek(Number(e.target.value))}
                  disabled={Boolean(videoError)}
                  className="h-1.5 min-w-0 flex-1 cursor-pointer accent-indigo-600"
                />

                <span
                  data-testid="tutorial-time-readout"
                  className="shrink-0 font-mono text-[11px] text-slate-600"
                >
                  {formatTime(currentTime)} / {formatTime(effectiveDuration)}
                </span>

                <button
                  type="button"
                  data-testid="tutorial-captions-toggle"
                  aria-pressed={captionsEnabled}
                  aria-label={captionsEnabled ? "Disable captions" : "Enable captions"}
                  onClick={() => setCaptionsEnabled((v) => !v)}
                  className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                    captionsEnabled
                      ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <Captions className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>CC</span>
                </button>
              </div>

              {/* Quick Chapter Selector inside Mini Mode */}
              {isMini && (
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="mini-chapter-select" className="sr-only">
                    Jump to chapter
                  </label>
                  <select
                    id="mini-chapter-select"
                    aria-label="Jump to tutorial chapter"
                    data-testid="tutorial-mini-chapter-select"
                    value={activeChapter.id}
                    onChange={(e) => {
                      const found = TUTORIAL_CHAPTERS.find(
                        (ch) => ch.id === e.target.value
                      );
                      if (found) handleJumpToChapter(found.startSeconds);
                    }}
                    className="min-w-0 flex-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                  >
                    {TUTORIAL_CHAPTERS.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.number}. {ch.title} ({ch.timestampLabel})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleMaximize}
                    className="shrink-0 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700"
                  >
                    Chapters &amp; Transcript
                  </button>
                </div>
              )}
            </div>
            )}
          </div>

          {/* Right Pane in Maximized Mode: Chapters & Synchronized Transcript */}
          {isMax && (
            <div className="flex min-h-0 flex-col border-t border-slate-200 bg-white lg:col-span-4 lg:border-l lg:border-t-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
                <div className="flex gap-1" role="tablist" aria-label="Tutorial panels">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!showTranscript}
                    onClick={() => setShowTranscript(false)}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                      !showTranscript
                        ? "bg-indigo-50 text-indigo-700"
                        : "text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Chapters ({TUTORIAL_CHAPTERS.length})</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={showTranscript}
                    onClick={() => setShowTranscript(true)}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                      showTranscript
                        ? "bg-indigo-50 text-indigo-700"
                        : "text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Transcript &amp; Chapters</span>
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-4">
                {/* Chapter List (always accessible or primary tab) */}
                <div>
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Walkthrough Chapters
                  </p>
                  <ul className="space-y-1.5" data-testid="tutorial-chapters-list">
                    {TUTORIAL_CHAPTERS.map((ch) => {
                      const isCurrent = ch.id === activeChapter.id;
                      return (
                        <li key={ch.id}>
                          <button
                            type="button"
                            data-testid={`tutorial-chapter-btn-${ch.id}`}
                            aria-current={isCurrent ? "true" : undefined}
                            onClick={() => handleJumpToChapter(ch.startSeconds)}
                            className={`flex w-full items-start justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${
                              isCurrent
                                ? "border-indigo-300 bg-indigo-50/80 text-indigo-950"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="font-semibold">
                                {ch.number}. {ch.title}
                              </p>
                              <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
                                {ch.description}
                              </p>
                            </div>
                            <span className="shrink-0 font-mono text-[11px] font-semibold text-slate-500">
                              {ch.timestampLabel}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                {/* Synchronized Transcript for Current / All Chapters */}
                {showTranscript && (
                  <div
                    data-testid="tutorial-transcript-panel"
                    className="border-t border-slate-200 pt-3"
                  >
                    <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Transcript — {activeChapter.title}
                    </p>
                    <div className="space-y-2">
                      {activeChapter.cues.map((cue) => (
                        <button
                          key={cue.id}
                          type="button"
                          onClick={() => handleJumpToChapter(cue.startSeconds)}
                          className="block w-full rounded-md border border-slate-100 bg-slate-50/70 p-2 text-left text-xs leading-relaxed text-slate-700 hover:border-indigo-200 hover:bg-indigo-50/40"
                        >
                          <span className="mr-1.5 font-mono text-[11px] font-semibold text-indigo-700">
                            [{cue.timestampLabel}]
                          </span>
                          <span>{cue.text}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
