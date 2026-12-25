import { useRef, useState } from 'react';

/**
 * Tempo from taps: average interval over the last taps; a pause of more than 2 s starts over.
 * `tap` returns whether that tap started over.
 */
export function useTapTempo() {
  const taps = useRef<number[]>([]);
  const [bpm, setBpmValue] = useState<number | null>(null);
  const [count, setCount] = useState(0);
  const tap = () => {
    const now = Date.now();
    const last = taps.current[taps.current.length - 1];
    const fresh = !last || now - last > 2000;
    if (fresh) {
      taps.current = [];
      setBpmValue(null);
    }
    taps.current = [...taps.current, now].slice(-12);
    setCount(taps.current.length);
    if (taps.current.length >= 2) {
      const t = taps.current;
      setBpmValue(Math.round(60000 / ((t[t.length - 1] - t[0]) / (t.length - 1))));
    }
    return fresh;
  };
  const reset = () => {
    taps.current = [];
    setCount(0);
    setBpmValue(null);
  };
  return { bpm, count, tap, reset, ready: !!bpm && taps.current.length >= 4 };
}
