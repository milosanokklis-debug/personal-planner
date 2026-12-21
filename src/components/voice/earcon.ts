/** A short beep (~150ms) through Web Audio. No-op without AudioContext; `close` frees the audio context. */
export function createEarcon() {
  let ctx: AudioContext | null = null;
  return {
    play() {
      const w = window as unknown as Record<string, unknown>;
      const Ctx = (w.AudioContext ?? w.webkitAudioContext) as (new () => AudioContext) | undefined;
      if (!Ctx) return;
      try {
        ctx ??= new Ctx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = 880;
        gain.gain.value = 0.1;
        osc.connect(gain).connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.15);
      } catch {
        // audio blocked (autoplay policy, no device): the send still happened, only the beep is missing
      }
    },
    close() {
      void ctx?.close().catch(() => {});
      ctx = null;
    },
  };
}
