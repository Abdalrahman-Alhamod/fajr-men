/**
 * Cooldown filter for the camera loop: the same QR text is let through at most once per `cooldownMs`
 * (a card held in front of the camera is recorded once). `gate.forget(text)` drops its cooldown (e.g. the
 * save failed, so the next sighting must retry).
 * @param {number} [cooldownMs]
 * @returns {((text: string, nowMs: number) => boolean) & {forget: (text: string) => void}}
 */
export function createScanGate(cooldownMs = 3000) {
  const last = new Map();
  const gate = (text, nowMs) => {
    const prev = last.get(text);
    if (prev !== undefined && nowMs - prev < cooldownMs) return false;
    last.set(text, nowMs);
    return true;
  };
  /** Drop `text` from the cooldown (e.g. its save failed, so the next sighting must retry). */
  gate.forget = (text) => { last.delete(text); };
  return gate;
}
