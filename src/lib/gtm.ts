type PomodoroEventPayload = Record<string, unknown>;

export function pushDataLayerEvent(
  event: string,
  payload: PomodoroEventPayload = {},
): void {
  if (typeof window === 'undefined' || !window.dataLayer) {
    return;
  }

  window.dataLayer.push({ event, ...payload });
}
