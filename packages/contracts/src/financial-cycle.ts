function monthlyBoundary(date: Date, offset: number, startDay: number) {
  const boundary = new Date(date);
  boundary.setUTCMonth(boundary.getUTCMonth() + offset + 1, 0);
  boundary.setUTCDate(Math.min(startDay, boundary.getUTCDate()));
  return boundary;
}

export function financialCycleAt(isoDate: string, startDay: number) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const offset = date < monthlyBoundary(date, 0, startDay) ? -1 : 0;
  const start = monthlyBoundary(date, offset, startDay);
  const end = monthlyBoundary(date, offset + 1, startDay);
  end.setUTCDate(end.getUTCDate() - 1);
  return {
    from: start.getUTCFullYear() < 0 ? "0000-01-01" : start.toISOString().slice(0, 10),
    to: end.getUTCFullYear() > 9999 ? "9999-12-31" : end.toISOString().slice(0, 10),
  };
}
