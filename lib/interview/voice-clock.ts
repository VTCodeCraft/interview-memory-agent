export const VOICE_SESSION_DURATION_MS = 15 * 60 * 1000;

export interface VoiceSessionClock {
  startedAt: string;
  deadlineAt: string;
  serverNow: string;
}

export function isVoiceSessionClockEnabled() {
  return process.env.ENABLE_VOICE_SESSION_CLOCK === "true";
}

export function voiceClockSnapshot(time: { voiceStartedAt: Date | null; voiceDeadlineAt: Date | null }, now: Date): VoiceSessionClock | null {
  if (!time.voiceStartedAt || !time.voiceDeadlineAt) return null;
  return {
    startedAt: time.voiceStartedAt.toISOString(),
    deadlineAt: time.voiceDeadlineAt.toISOString(),
    serverNow: now.toISOString(),
  };
}
