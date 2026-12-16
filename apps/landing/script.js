const screens = [...document.querySelectorAll("[data-screen]")];
const picker = document.querySelector(".picker select");
const preview = document.querySelector(".preview");
const picture = preview.querySelector("picture");
const screenshot = picture.querySelector("img");
const caption = document.querySelector("figcaption span");
const dialog = document.querySelector("dialog");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const hero = document.querySelector(".hero");
const chart = hero.querySelector(".hero-chart");
const reading = chart.querySelector(".reading");
const series = chart.querySelector("polygon");
const { width, height } = series.ownerSVGElement.viewBox.baseVal;
// The backdrop uses one 56-unit grid column per day and R$ 20 per vertical unit.
const days = [...series.points].filter(point => point.x > 0 && point.x < width);
const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const hoverMotion = window.matchMedia("(min-width: 900px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
const stopTracking = () => reading.classList.remove("active");

hero.addEventListener("pointermove", event => {
  if (!hoverMotion.matches || event.pointerType !== "mouse") return;
  const bounds = chart.getBoundingClientRect();
  const x = (event.clientX - bounds.left) / bounds.width;
  if (x > .2 && x < .8) return stopTracking();

  const point = days.reduce((a, b) => Math.abs(a.x - x * width) < Math.abs(b.x - x * width) ? a : b);
  const day = Math.round(point.x / 56);
  reading.classList.add("active");
  if (reading.dataset.day === String(day)) return;
  reading.dataset.day = day;
  reading.classList.toggle("right", x > .5);
  reading.classList.toggle("high", point.y < 210);
  reading.style.setProperty("--x", point.x / width * 100 + "%");
  reading.style.setProperty("--y", point.y / height * 100 + "%");
  reading.querySelector(".quote span").textContent = day + " dez · Saldo";
  reading.querySelector("strong").textContent = currency.format((height - point.y) * 20);
});
hero.addEventListener("pointerleave", stopTracking);
hoverMotion.addEventListener("change", stopTracking);

function showScreen(index) {
  const screen = screens[index];
  const path = "assets/screens/" + screen.dataset.screen;
  screens.forEach(button => button.setAttribute("aria-pressed", String(button === screen)));
  picker.selectedIndex = index;
  caption.textContent = screen.dataset.caption;
  picture.querySelector("source").srcset = path + "-mobile.webp";
  screenshot.src = path + ".webp";
  screenshot.alt = screen.textContent.trim() + " do Marvin com dados fictícios";
  preview.href = screenshot.src;
  if (!reducedMotion.matches) {
    picture.animate([{ opacity: .55 }, { opacity: 1 }], { duration: 240 });
  }
}

screens.forEach((button, index) => {
  picker.add(new Option(button.textContent.trim()));
  button.addEventListener("click", () => showScreen(index));
});
picker.addEventListener("change", () => showScreen(picker.selectedIndex));
for (const button of document.querySelectorAll("[data-step]")) {
  button.addEventListener("click", () => {
    showScreen((picker.selectedIndex + Number(button.dataset.step) + screens.length) % screens.length);
  });
}
document.querySelector("#show-entry").addEventListener("click", () => {
  showScreen(screens.findIndex(button => button.dataset.screen === "entries"));
});

preview.addEventListener("click", event => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || !dialog.showModal) return;
  event.preventDefault();
  dialog.append(picture.cloneNode(true));
  dialog.showModal();
});
dialog.addEventListener("close", () => dialog.querySelector("picture").remove());
dialog.addEventListener("click", event => {
  if (event.target === dialog) dialog.close();
});

const chat = document.querySelector(".chat");
const replay = document.querySelector("#replay");
function playChat(playing) {
  chat.classList.toggle("playing", playing);
  replay.textContent = playing ? "Mostrar tudo" : "Repetir conversa";
}
replay.addEventListener("click", () => playChat(!chat.classList.contains("playing")));
chat.querySelector("li:last-child").addEventListener("animationend", () => playChat(false));
reducedMotion.addEventListener("change", () => playChat(false));

if (!reducedMotion.matches && "IntersectionObserver" in window) {
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    observer.disconnect();
    if (!reducedMotion.matches) playChat(true);
  });
  observer.observe(chat);
}

const flow = document.querySelector(".flow");
const turns = [0, 0];
let inView = false;
let timers = [];

function updateRotation() {
  timers.forEach(clearInterval);
  timers = [];
  if (!inView || reducedMotion.matches) return;
  flow.querySelectorAll(".cube").forEach((cube, index) => {
    timers.push(setInterval(() => {
      cube.querySelector(".current").classList.remove("current");
      turns[index]++;
      cube.children[turns[index] % cube.children.length].classList.add("current");
      cube.style.setProperty("--turn", turns[index] * 90 + "deg");
    }, 3000 + index * 1000));
  });
}

reducedMotion.addEventListener("change", updateRotation);
if ("IntersectionObserver" in window) {
  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    updateRotation();
  }).observe(flow);
} else {
  inView = true;
  updateRotation();
}

document.querySelector("#copy").addEventListener("click", async () => {
  const status = document.querySelector("[role=status]");
  try {
    await navigator.clipboard.writeText(document.querySelector(".command code").textContent);
    status.textContent = "Comando copiado.";
  } catch {
    status.textContent = "Não foi possível copiar. Selecione o comando e copie manualmente.";
  }
});
