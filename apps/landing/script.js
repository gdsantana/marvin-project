const screens = [...document.querySelectorAll("[data-screen]")];
const picker = document.querySelector(".picker select");
const preview = document.querySelector(".preview");
const picture = preview.querySelector("picture");
const screenshot = picture.querySelector("img");
const caption = document.querySelector("figcaption span");
const dialog = document.querySelector("dialog");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function showScreen(index) {
  const screen = screens[index];
  const previous = screens.findIndex(button => button.getAttribute("aria-pressed") === "true");
  const path = "assets/screens/" + screen.dataset.screen;
  screens.forEach(button => button.setAttribute("aria-pressed", String(button === screen)));
  picker.selectedIndex = index;
  caption.textContent = screen.dataset.caption;
  picture.querySelector("source").srcset = path + "-mobile.webp";
  screenshot.src = path + ".webp";
  screenshot.alt = screen.textContent.trim() + " do Marvin com dados fictícios";
  preview.href = screenshot.src;
  if (reducedMotion.matches || index === previous) return;

  const from = screens[previous].getBoundingClientRect();
  const to = screen.getBoundingClientRect();
  const easing = "cubic-bezier(.22,.75,.25,1)";
  screen.animate([
    { translate: `${from.left - to.left}px ${from.top - to.top}px`, width: from.width + "px" },
    { translate: "0", width: to.width + "px" },
  ], { duration: 380, easing, pseudoElement: "::before" });
  // Wait for the new image so the old one does not slide in.
  screenshot.decode().then(() => {
    const shift = (index > previous ? 1 : -1) * 1.5 + "rem";
    screenshot.animate([{ opacity: 0, translate: shift }, { opacity: 1, translate: "0" }], { duration: 420, easing });
  }, () => {});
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
