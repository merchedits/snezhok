import { useEffect, useState } from "react";

export function CallDuration({ connectedAt }: { connectedAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [connectedAt]);
  const seconds = Math.max(0, Math.floor((now - connectedAt) / 1000));
  const minutes = String(Math.floor(seconds / 60)).padStart(2, "0");
  const remainder = String(seconds % 60).padStart(2, "0");
  return <time className="call-duration" dateTime={`PT${seconds}S`}>{minutes}:{remainder}</time>;
}
