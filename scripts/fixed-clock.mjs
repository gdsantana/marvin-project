// Starts the clock at BENCHMARK_NOW and lets it run, so the same data and periods are measured on any day.
// Loaded in the servers with --import and, as text, in the browser page.
export const fixedClock = now => `{
  const RealDate = Date, offset = Date.parse(${JSON.stringify(now)}) - RealDate.now(), current = () => RealDate.now() + offset;
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, type) => Reflect.construct(target, args.length ? args : [current()], type),
    apply: () => new Date().toString(),
    get: (target, key) => key === "now" ? current : Reflect.get(target, key),
  });
}`;
if (typeof process !== "undefined" && process.env.BENCHMARK_NOW) (0, eval)(fixedClock(process.env.BENCHMARK_NOW));
