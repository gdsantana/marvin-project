// Turns the static hero SVG into a live chart. Without this script, or with reduced motion, the SVG stays.
{
  const HEIGHT = 540; // SVG units. One unit is worth R$ 20.
  const GRID = 56; // One grid column per day.
  const PERIOD = 26; // Days before the shape repeats, always at a higher balance.
  const DAYS_PER_SECOND = .24;
  const CYCLE = 8; // Seconds between light pulses.
  const SWEEP = 2.8; // Seconds a pulse takes to cross the chart.
  const TAIL = 200;

  const hero = document.querySelector(".hero");
  const chart = hero.querySelector(".hero-chart");
  const canvas = chart.querySelector("canvas");
  const context = canvas.getContext("2d");
  const reading = chart.querySelector(".reading");
  const headline = hero.querySelector("h1 span");
  const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const date = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short" });
  // Same condition that swaps the SVG for the canvas in style.css.
  const motion = window.matchMedia("(prefers-reduced-motion: no-preference) and (scripting: enabled)");
  const hover = window.matchMedia("(min-width: 900px) and (hover: hover) and (pointer: fine)");

  const balance = readSeries(chart.querySelector(".balance"));
  const backdrop = readSeries(chart.querySelector(".backdrop"));

  let width = 0;
  let height = 0;
  let step = GRID;
  let dots;
  let glow;
  let camera = 0; // Day at the left edge.
  let speed = DAYS_PER_SECOND;
  let elapsed = 0;
  let previous;
  let frame;
  let inView = false;
  let pointer = null;

  function readSeries(polygon) {
    const heights = [];
    let end;
    for (const { x, y } of polygon.points) {
      if (y === HEIGHT) continue;
      if (x === GRID * PERIOD) end = y;
      else if (x >= 0) heights[x / GRID] = y;
    }
    const climb = heights[0] - end;
    return {
      trend: climb / PERIOD,
      at: day => {
        const cycle = Math.floor(day / PERIOD);
        return heights[day - cycle * PERIOD] - cycle * climb;
      },
    };
  }

  // The camera climbs with the trend, so a day keeps its value while it drifts left.
  const toX = (day, from) => (day - from) * step;
  const toY = (series, day, from) => (series.at(day) + from * series.trend) / HEIGHT * height;

  function trace(series, from) {
    const path = new Path2D();
    const last = Math.ceil(from + width / step) + 1;
    for (let day = Math.floor(from) - 1; day <= last; day++) path.lineTo(toX(day, from), toY(series, day, from));
    const area = new Path2D(path);
    area.lineTo(toX(last, from), height);
    area.lineTo(-2 * step, height);
    return { path, area };
  }

  function heightAt(x) {
    const day = camera + x / step;
    const start = Math.floor(day);
    const from = toY(balance, start, camera);
    return from + (toY(balance, start + 1, camera) - from) * (day - start);
  }

  function resize() {
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    width = chart.clientWidth;
    height = chart.clientHeight;
    step = Math.max(width / 1440 * GRID, 32);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);

    const tile = document.createElement("canvas");
    tile.width = tile.height = 5 * scale;
    const ink = tile.getContext("2d");
    ink.scale(scale, scale);
    ink.fillStyle = "#7effdb42";
    ink.arc(2, 2, .8, 0, 7);
    ink.fill();
    dots = context.createPattern(tile, "repeat");
    dots.setTransform(new DOMMatrix().scale(5 / tile.width));

    glow = context.createLinearGradient(0, 0, 0, height);
    glow.addColorStop(.15, "#27edae3d");
    glow.addColorStop(1, "#00936b00");
    draw(); // Resizing clears the canvas.
  }

  function circle(x, y, radius, fill, stroke) {
    context.beginPath();
    context.arc(x, y, radius, 0, 7);
    if (fill) {
      context.fillStyle = fill;
      context.fill();
    }
    if (stroke) {
      context.strokeStyle = stroke;
      context.stroke();
    }
  }

  function halo(x, y, radius, alpha) {
    const light = context.createRadialGradient(x, y, 0, x, y, radius);
    light.addColorStop(0, `rgb(99 255 203 / ${alpha})`);
    light.addColorStop(1, "rgb(47 255 240 / 0)");
    circle(x, y, radius, light);
  }

  function drawGrid() {
    const rise = GRID / HEIGHT * height;
    const top = camera * balance.trend / HEIGHT * height % rise;
    context.beginPath();
    for (let x = -camera % 1 * step; x < width; x += step) {
      context.moveTo(x, 0);
      context.lineTo(x, height);
    }
    for (let y = top; y < height; y += rise) {
      context.moveTo(0, y);
      context.lineTo(width, y);
    }
    context.lineWidth = 1;
    context.strokeStyle = "#a5ffe21a";
    context.stroke();
  }

  function draw() {
    const pulse = elapsed % CYCLE / SWEEP * (width + TAIL);
    context.clearRect(0, 0, width, height);

    const back = trace(backdrop, camera * .55);
    context.fillStyle = dots;
    context.fill(back.area);
    context.strokeStyle = "#34d9ad47";
    context.stroke(back.path);

    const front = trace(balance, camera);
    context.fillStyle = glow;
    context.fill(front.area);
    context.lineJoin = "round";
    context.lineWidth = 1.8;
    context.strokeStyle = "#4ae6b3";
    context.stroke(front.path);

    // The first pulse draws the chart. Hide what it has not reached yet.
    if (elapsed < SWEEP) {
      const veil = context.createLinearGradient(pulse - TAIL, 0, pulse, 0);
      veil.addColorStop(0, "#0000");
      veil.addColorStop(1, "#000");
      context.globalCompositeOperation = "destination-out";
      context.fillStyle = veil;
      context.fillRect(0, 0, width, height);
    }
    context.globalCompositeOperation = "destination-over";
    drawGrid();
    context.globalCompositeOperation = "source-over";

    for (let day = Math.floor(camera); day <= camera + width / step + 1; day++) {
      if (balance.at(day) > balance.at(day - 1) || balance.at(day) > balance.at(day + 1)) continue;
      const x = toX(day, camera);
      const y = toY(balance, day, camera);
      if (elapsed < SWEEP && x > pulse) break;
      const age = (pulse - x) / (width + TAIL) * SWEEP;
      const lit = age > 0 && age < 1.4 ? 1 - age / 1.4 : 0;
      context.lineWidth = 1;
      halo(x, y, 22 + lit * 14, .55 + lit * .35);
      circle(x, y, 7, "#32fcb226", "#59ebbb73");
      circle(x, y, 3 + lit, "#acffdb");
      if (lit) circle(x, y, 7 + (1 - lit) * 30, null, `rgb(142 247 204 / ${lit * .7})`);
    }

    if (pulse < width + TAIL) {
      context.save();
      context.beginPath();
      context.rect(pulse - TAIL, 0, TAIL, height);
      context.clip();
      const tail = context.createLinearGradient(pulse - TAIL, 0, pulse, 0);
      tail.addColorStop(0, "#8ef7cc00");
      tail.addColorStop(1, "#e4fff4");
      context.lineWidth = 3;
      context.strokeStyle = tail;
      context.stroke(front.path);
      context.restore();
      const y = heightAt(pulse);
      halo(pulse, y, 34, .8);
      circle(pulse, y, 3, "#fff");
    }
    return pulse;
  }

  function updateReading() {
    const x = pointer === null || !hover.matches || elapsed < SWEEP ? .5 : pointer / width;
    const active = x <= .2 || x >= .8;
    reading.classList.toggle("active", active);
    if (!active) return false;

    const day = Math.min(Math.max(Math.round(camera + pointer / step), Math.ceil(camera)), Math.floor(camera + width / step));
    const y = toY(balance, day, camera);
    reading.style.setProperty("--x", toX(day, camera) + "px");
    reading.style.setProperty("--y", y + "px");
    reading.classList.toggle("right", x > .5);
    reading.classList.toggle("high", y < height * .39);
    if (reading.dataset.day !== String(day)) {
      reading.dataset.day = day;
      reading.querySelector(".quote span").textContent = date.format(new Date(2026, 11, day)).replace(" de ", " ").replace(".", "") + " · Saldo";
      reading.querySelector("strong").textContent = currency.format((HEIGHT - balance.at(day)) * 20);
    }
    return true;
  }

  function tick(now) {
    const seconds = Math.min((now - (previous ?? now)) / 1000, .05);
    previous = now;
    elapsed += seconds;
    // The chart settles while someone reads a value.
    const target = updateReading() ? 0 : DAYS_PER_SECOND;
    speed += (target - speed) * Math.min(seconds * 6, 1);
    camera += speed * seconds;
    const left = headline.getBoundingClientRect().left;
    const pulse = draw();
    headline.style.setProperty("--light", pulse < width + TAIL ? pulse - left + "px" : "-20rem");
    frame = requestAnimationFrame(tick);
  }

  function update() {
    cancelAnimationFrame(frame);
    previous = undefined;
    if (inView && motion.matches) frame = requestAnimationFrame(tick);
    else reading.classList.remove("active");
  }

  hero.addEventListener("pointermove", event => {
    if (event.pointerType === "mouse") pointer = event.clientX - chart.getBoundingClientRect().left;
  });
  hero.addEventListener("pointerleave", () => { pointer = null });
  motion.addEventListener("change", update);
  new ResizeObserver(resize).observe(chart);
  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    update();
  }).observe(chart);
}
