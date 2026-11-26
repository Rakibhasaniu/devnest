import { useEffect, useState } from 'react';

let offsetMs = 0;

export function updateServerTime(serverTime: string | undefined): void {
  if (!serverTime) return;
  const ms = Date.parse(serverTime);
  if (!Number.isNaN(ms)) offsetMs = ms - Date.now();
}

export function serverOffset(): number {
  return offsetMs;
}

export function serverNow(): number {
  return Date.now() + offsetMs;
}

export function useServerNow(intervalMs = 1000): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
