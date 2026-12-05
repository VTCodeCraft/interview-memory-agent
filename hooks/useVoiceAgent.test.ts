import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useInterviewStore } from "../store/useInterviewStore";
import { useVoiceAgentStore } from "../store/useVoiceAgentStore";
import { useVoiceAgent, type UseVoiceAgentReturn } from "./useVoiceAgent";
import type { AgentConnectionHandlers } from "../lib/deepgram/voice-agent/connection";

const audio = vi.hoisted(() => ({ connection: vi.fn(), mic: vi.fn(), player: vi.fn() }));
vi.mock("@/lib/deepgram/voice-agent/connection", () => ({ AgentConnection: audio.connection }));
vi.mock("@/lib/deepgram/voice-agent/audio/mic-recorder", () => ({ MicRecorder: audio.mic }));
vi.mock("@/lib/deepgram/voice-agent/audio/pcm-player", () => ({ PcmPlayer: audio.player }));
vi.mock("@/lib/deepgram/voice-agent/question-text", () => import("../lib/deepgram/voice-agent/question-text"));
vi.mock("@/lib/deepgram/voice-agent/settings", () => import("../lib/deepgram/voice-agent/settings"));
vi.mock("@/store/useVoiceAgentStore", () => import("../store/useVoiceAgentStore"));
vi.mock("@/store/useInterviewStore", () => import("../store/useInterviewStore"));
vi.mock("@/lib/utils/constants", () => import("../lib/utils/constants"));
vi.mock("@/lib/utils/messages", () => import("../lib/utils/messages"));
vi.mock("@/types/voiceAgent", () => import("../types/voiceAgent"));

function renderVoiceHook() {
  const capture = vi.fn<(hook: UseVoiceAgentReturn) => void>();

  function HookProbe() {
    capture(useVoiceAgent());
    return null;
  }

  renderToString(createElement(HookProbe));
  return capture.mock.calls[0][0];
}

describe("voice session startup", () => {
  afterEach(() => {
    useInterviewStore.getState().reset();
    useVoiceAgentStore.getState().reset();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it("hands off to report completion without requesting voice access when all answers were saved", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    useInterviewStore.getState().setCurrentIndex(1);
    const { start } = renderVoiceHook();
    const result = await start({
      id: "interview-fixture",
      questions: [{ sequence: 10, prompt: "How did you test this change?" }],
    });

    expect(result).toEqual({ ok: true });
    expect(useVoiceAgentStore.getState()).toMatchObject({ state: "WAIT_FOR_BACKEND", currentQuestion: 1, totalQuestions: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(audio.connection).not.toHaveBeenCalled();
    expect(audio.mic).not.toHaveBeenCalled();
    expect(audio.player).not.toHaveBeenCalled();
  });

  it("registers the clock once after SettingsApplied and usable microphone and speaker audio", async () => {
    let handlers: AgentConnectionHandlers | undefined;
    let playbackStateChanged: (() => void) | undefined;
    const player = {
      suspended: true,
      prepare: (onStateChange: () => void) => { playbackStateChanged = onStateChange; },
      clear: vi.fn(),
      dispose: vi.fn(),
    };
    audio.player.mockImplementation(function () { return player; });
    audio.mic.mockImplementation(function () {
      return { suspended: false, start: vi.fn().mockResolvedValue(undefined), stop: vi.fn() };
    });
    audio.connection.mockImplementation(function (options: AgentConnectionHandlers) {
      handlers = options;
      return {
        connect: vi.fn().mockResolvedValue(undefined),
        sendSettings: vi.fn(),
        sendInjectAgentMessage: vi.fn(),
        close: vi.fn(),
      };
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ success: true, data: { token: "fixture-token" } }))
      .mockResolvedValueOnce(Response.json({ success: true }));
    vi.stubGlobal("fetch", fetchMock);
    const { start, stop } = renderVoiceHook();

    try {
      expect(await start({
        id: "interview-fixture",
        questions: [{ sequence: 10, prompt: "How did you test this change?" }],
        clockEnabled: true,
      })).toEqual({ ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      handlers?.onMessage?.({ type: "SettingsApplied" });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      player.suspended = false;
      playbackStateChanged?.();
      playbackStateChanged?.();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenLastCalledWith("/api/interview/voice/ready", expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ interviewId: "interview-fixture", clientId: useInterviewStore.getState().clientId }),
      }));
    } finally {
      stop();
    }
  });
});
