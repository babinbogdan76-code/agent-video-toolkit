"use client";

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { decode, loadDecoder } from "@/components/scanner/decode";

/** unloaded: камера працює, а розпізнавач загубився в мережі. */
export type CameraState = "starting" | "ready" | "denied" | "missing" | "unsupported" | "failed" | "unloaded";

const FRAME_DELAY = 120;
/** Той самий код рахується знову, лише коли його прибрали з кадру на цей час. */
const SAME_CODE_PAUSE = 1_200;
const MAX_WIDTH = 1280;

const stateOf = (error: unknown): CameraState => {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "missing";
  return "failed";
};

interface Camera {
  video: RefObject<HTMLVideoElement | null>;
  state: CameraState;
  torch: boolean | null;
  toggleTorch: () => void;
  restart: () => void;
}

/** Камера та розпізнавання штрихкодів. Працює в Safari на iPhone, бо не покладається на BarcodeDetector. */
export function useCamera(onCode: (code: string) => void): Camera {
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const [state, setState] = useState<CameraState>("starting");
  /** null означає, що ліхтарика немає. */
  const [torch, setTorch] = useState<boolean | null>(null);
  const [attempt, setAttempt] = useState(0);
  const handler = useRef(onCode);
  useEffect(() => {
    handler.current = onCode;
  });

  const restart = useCallback(() => {
    setState("starting");
    setTorch(null);
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let stream: MediaStream | null = null;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const last = { code: "", seenAt: 0 };

    const scan = async (): Promise<void> => {
      const element = video.current;
      if (stopped) return;
      if (element && context && element.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA && element.videoWidth > 0) {
        const scale = Math.min(1, MAX_WIDTH / element.videoWidth);
        canvas.width = Math.round(element.videoWidth * scale);
        canvas.height = Math.round(element.videoHeight * scale);
        context.drawImage(element, 0, 0, canvas.width, canvas.height);
        const code = await decode(context.getImageData(0, 0, canvas.width, canvas.height)).catch(() => null);
        if (stopped) return;
        if (code) {
          const now = performance.now();
          const repeated = code === last.code && now - last.seenAt < SAME_CODE_PAUSE;
          last.code = code;
          last.seenAt = now;
          if (!repeated) handler.current(code);
        }
      }
      timer = setTimeout(() => void scan(), FRAME_DELAY);
    };

    const start = async (): Promise<void> => {
      if (!("mediaDevices" in navigator) || !navigator.mediaDevices?.getUserMedia) {
        setState("unsupported");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (stopped) {
          for (const item of stream.getTracks()) item.stop();
          return;
        }
        track.current = stream.getVideoTracks()[0] ?? null;
        const element = video.current;
        if (!element) return;
        element.srcObject = stream;
        await element.play();
        const loaded = await loadDecoder().then(
          () => true,
          () => false,
        );
        if (stopped) return;
        if (!loaded) {
          setState("unloaded");
          return;
        }
        const capabilities = track.current?.getCapabilities?.() as
          (MediaTrackCapabilities & { torch?: boolean }) | undefined;
        if (capabilities?.torch) setTorch(false);
        setState("ready");
        void scan();
      } catch (error) {
        if (!stopped) setState(stateOf(error));
      }
    };
    // Після згортання застосунку iPhone зупиняє камеру: коли користувач повернувся, вмикаємо її знову.
    const onVisible = (): void => {
      if (document.visibilityState === "visible" && track.current?.readyState === "ended") restart();
    };

    void start();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      for (const item of stream?.getTracks() ?? []) item.stop();
      track.current = null;
    };
  }, [attempt, restart]);

  const toggleTorch = useCallback(() => {
    if (torch === null || !track.current) return;
    const next = !torch;
    track.current
      .applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] })
      .then(() => setTorch(next))
      .catch(() => setTorch(null));
  }, [torch]);

  return { video, state, torch, toggleTorch, restart };
}
