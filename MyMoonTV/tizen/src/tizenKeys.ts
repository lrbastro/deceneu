export const TV_KEYS = {
  LEFT: 37,
  UP: 38,
  RIGHT: 39,
  DOWN: 40,
  ENTER: 13,
  BACK: 10009,
  PLAY: 415,
  PAUSE: 19,
  STOP: 413,
  REWIND: 412,
  FAST_FORWARD: 417,
  PLAY_PAUSE: 10252,
  CH_UP: 427,
  CH_DOWN: 428,
  RED: 403,
  GREEN: 404,
  YELLOW: 405,
  BLUE: 406,
  NUM_123: 71,
};

export function registerTizenKeys() {
  try {
    const tizen = (window as any).tizen;
    if (tizen && tizen.tvinputdevice) {
      const keys = [
        'MediaPlayPause',
        'MediaPlay',
        'MediaPause',
        'MediaStop',
        'MediaRewind',
        'MediaFastForward',
        'ChannelUp',
        'ChannelDown',
        'ColorF0Red',
        'ColorF1Green',
        'ColorF2Yellow',
        'ColorF3Blue',
      ];
      keys.forEach((k) => {
        try {
          tizen.tvinputdevice.registerKey(k);
        } catch (e) {}
      });
    }
  } catch (e) {}

  // Only translate Samsung legacy directional codes (29460/29461/4/5) without blocking standard 37-40 events
  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const legacyMap: Record<number, { key: string; keyCode: number }> = {
        29460: { key: 'ArrowUp', keyCode: 38 },
        29461: { key: 'ArrowDown', keyCode: 40 },
        4: { key: 'ArrowLeft', keyCode: 37 },
        5: { key: 'ArrowRight', keyCode: 39 },
      };

      if (legacyMap[e.keyCode]) {
        e.preventDefault();
        const mapped = legacyMap[e.keyCode];
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: mapped.key,
            keyCode: mapped.keyCode,
            which: mapped.keyCode,
            bubbles: true,
          })
        );
      }
    },
    { capture: true }
  );
}
