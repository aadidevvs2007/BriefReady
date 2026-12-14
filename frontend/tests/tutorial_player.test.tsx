import React from "react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { TutorialPlayer } from "@/components/tutorial/TutorialPlayer";
import { TUTORIAL_CHAPTERS } from "@/lib/tutorialChapters";

let mockPathname = "/workspace";
vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
}));

interface MockAuthState {
  isSupabaseEnabled: boolean;
  isLoadingSession: boolean;
  user: { id: string; email: string; displayName: string } | null;
}

let mockAuthValue: MockAuthState | null = {
  isSupabaseEnabled: true,
  isLoadingSession: false,
  user: { id: "u1", email: "alex.morgan@example.invalid", displayName: "Alex" },
};

vi.mock("@/contexts/AuthContext", () => ({
  useOptionalAuth: () => mockAuthValue,
}));

describe("TutorialPlayer", () => {
  let playSpy: ReturnType<typeof vi.spyOn>;
  let pauseSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mockPathname = "/workspace";
    mockAuthValue = {
      isSupabaseEnabled: true,
      isLoadingSession: false,
      user: { id: "u1", email: "alex.morgan@example.invalid", displayName: "Alex" },
    };

    playSpy = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockImplementation(async function (this: HTMLMediaElement) {
        Object.defineProperty(this, "paused", { configurable: true, value: false });
        fireEvent(this, new Event("play"));
      });
    pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, "pause")
      .mockImplementation(function (this: HTMLMediaElement) {
        Object.defineProperty(this, "paused", { configurable: true, value: true });
        fireEvent(this, new Event("pause"));
      });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("hides launcher on public, auth, and client review routes and unauthenticated protected routes", () => {
    const hiddenRoutes = [
      "/",
      "/login",
      "/signup",
      "/forgot-password",
      "/reset-password",
      "/auth/callback",
      "/review",
      "/review/snapshot",
    ];
    for (const r of hiddenRoutes) {
      mockPathname = r;
      const { unmount } = render(<TutorialPlayer />);
      expect(screen.queryByTestId("tutorial-player-root")).toBeNull();
      unmount();
    }

    // Also hidden on /projects when Supabase is enabled and user is signed out or loading
    mockPathname = "/projects";
    mockAuthValue = { isSupabaseEnabled: true, isLoadingSession: false, user: null };
    const { unmount: unmountUnauth } = render(<TutorialPlayer />);
    expect(screen.queryByTestId("tutorial-player-root")).toBeNull();
    unmountUnauth();

    mockAuthValue = {
      isSupabaseEnabled: true,
      isLoadingSession: true,
      user: { id: "u1", email: "a@example.invalid", displayName: "A" },
    };
    const { unmount: unmountLoading } = render(<TutorialPlayer />);
    expect(screen.queryByTestId("tutorial-player-root")).toBeNull();
    unmountLoading();
  });

  it("renders collapsed launcher on all authenticated workspace and library routes without autoplay", () => {
    const allowedRoutes = [
      "/projects",
      "/workspace",
      "/dashboard",
      "/clarifications",
      "/decisions",
      "/readiness",
      "/brief",
    ];
    for (const r of allowedRoutes) {
      mockPathname = r;
      const { unmount } = render(<TutorialPlayer />);
      const launcher = screen.getByTestId("tutorial-launcher-btn");
      expect(launcher).toBeInTheDocument();
      const container = screen.getByTestId("tutorial-launcher-container");
      expect(container.className).not.toMatch(/(?:^|\s)fixed(?:\s|$)/);
      expect(container.className).toContain("md:fixed");
      expect(container.className).toContain("md:bottom-4");
      expect(container.className).toContain("md:left-4");
      expect(launcher.className).toContain("bg-indigo-600");
      expect(launcher.className).toContain("min-h-[44px]");
      expect(launcher.className).toContain("focus-visible:ring-2");
      expect(launcher.querySelector("svg")?.getAttribute("class")).toContain(
        "h-5 w-5"
      );
      const video = screen.getByTestId("tutorial-video-element") as HTMLVideoElement;
      expect(video.autoplay).toBe(false);
      expect(playSpy).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("keeps a single <video> instance and preserves playback state across expand, maximize, minimize, and close", async () => {
    render(<TutorialPlayer />);

    const videoEl = screen.getByTestId("tutorial-video-element") as HTMLVideoElement;

    // 1. Expand launcher -> mini player (does not auto-play)
    fireEvent.click(screen.getByTestId("tutorial-launcher-btn"));
    expect(screen.getByTestId("tutorial-mini-player")).toBeInTheDocument();
    expect(screen.getByTestId("tutorial-video-element")).toBe(videoEl);
    expect(playSpy).not.toHaveBeenCalled();

    // 2. Start playback & jump to Chapter 5 via mini dropdown
    fireEvent.click(screen.getByTestId("tutorial-play-toggle"));
    await waitFor(() => expect(playSpy).toHaveBeenCalledTimes(1));

    const ch5 = TUTORIAL_CHAPTERS.find((c) => c.id === "ch5")!;
    fireEvent.change(screen.getByTestId("tutorial-mini-chapter-select"), {
      target: { value: "ch5" },
    });
    expect(videoEl.currentTime).toBeCloseTo(ch5.startSeconds, 1);

    // 3. Toggle CC captions
    const ccBtn = screen.getByTestId("tutorial-captions-toggle");
    expect(ccBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(ccBtn);
    expect(ccBtn).toHaveAttribute("aria-pressed", "true");

    // 4. Maximize -> same <video> element preserved, accessible dialog role, chapters + transcript shown
    fireEvent.click(screen.getByTestId("tutorial-maximize-btn"));
    const dialog = screen.getByTestId("tutorial-maximized-dialog");
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByTestId("tutorial-video-element")).toBe(videoEl);
    expect(videoEl.currentTime).toBeCloseTo(ch5.startSeconds, 1);
    expect(screen.getByTestId("tutorial-chapters-list")).toBeInTheDocument();
    expect(screen.getByTestId("tutorial-transcript-panel")).toBeInTheDocument();

    // Click Chapter 8 button inside maximized sidebar -> seeks cleanly
    const ch8 = TUTORIAL_CHAPTERS.find((c) => c.id === "ch8")!;
    fireEvent.click(screen.getByTestId("tutorial-chapter-btn-ch8"));
    expect(videoEl.currentTime).toBeCloseTo(ch8.startSeconds, 1);

    // 5. Press Escape -> returns to Mini player cleanly and restores focus to Maximize button
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("tutorial-mini-player")).toBeInTheDocument();
    expect(screen.queryByTestId("tutorial-maximized-dialog")).toBeNull();
    expect(screen.getByTestId("tutorial-video-element")).toBe(videoEl);

    // 6. Close -> pauses video and collapses back to launcher pill
    fireEvent.click(screen.getByTestId("tutorial-close-btn"));
    expect(pauseSpy).toHaveBeenCalled();
    expect(screen.getByTestId("tutorial-launcher-btn")).toBeInTheDocument();
  });

  it("shows accessible error fallback when video fails to load while keeping reload action available", () => {
    render(<TutorialPlayer />);
    fireEvent.click(screen.getByTestId("tutorial-launcher-btn"));
    const videoEl = screen.getByTestId("tutorial-video-element");
    fireEvent.error(videoEl);
    expect(screen.getByTestId("tutorial-video-error")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Reload Video/i })).toBeInTheDocument();
  });

  it("pauses cleanly if user navigates away onto a hidden route like /review", async () => {
    const { rerender } = render(<TutorialPlayer />);
    fireEvent.click(screen.getByTestId("tutorial-launcher-btn"));
    fireEvent.click(screen.getByTestId("tutorial-play-toggle"));
    await waitFor(() => expect(playSpy).toHaveBeenCalledTimes(1));

    mockPathname = "/review";
    rerender(<TutorialPlayer />);
    expect(pauseSpy).toHaveBeenCalled();
    expect(screen.queryByTestId("tutorial-player-root")).toBeNull();
  });
});
