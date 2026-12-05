import { timeParts } from "@/lib/format";

export function Time({ iso, tz }: { iso: string; tz: string }) {
  const { t, ap } = timeParts(iso, tz);
  return (
    <>
      {t}
      <span className="ampm">{ap}</span>
    </>
  );
}

export function TimeRange({ start, end, tz }: { start: string; end: string; tz: string }) {
  return (
    <span className="tnum">
      <Time iso={start} tz={tz} />–<Time iso={end} tz={tz} />
    </span>
  );
}
