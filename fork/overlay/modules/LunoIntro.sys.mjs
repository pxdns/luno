/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * The film of the seal swimming into the night sky, with luno's theme. It plays once on a
 * computer account: the first time luno starts there, whichever profile that is.
 */
const FILM = "chrome://browser/content/luno/intro.webm";
const HTML = "http://www.w3.org/1999/xhtml";

function marker() {
  const file = Services.dirsvc.get("UAppData", Ci.nsIFile);
  file.append("intro-played");
  return file.path;
}

export const LunoIntro = {
  /** Resolves when the film has ended or been skipped, or at once if it is not wanted. */
  async play(window) {
    const { document } = window;
    if (await IOUtils.exists(marker())) {
      return;
    }
    await IOUtils.writeUTF8(marker(), "luno's opening film has been shown on this computer.\n").catch(console.error);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    const stage = document.getElementById("zen-welcome");
    const film = document.createElementNS(HTML, "video");
    film.className = "luno-film";
    film.src = FILM;
    film.disablePictureInPicture = true;
    film.volume = 0.8;
    const buttons = document.createElementNS(HTML, "div");
    buttons.className = "luno-film-buttons";
    const button = (text, action) => {
      const element = document.createElementNS(HTML, "button");
      element.textContent = text;
      element.addEventListener("click", action);
      buttons.append(element);
      return element;
    };
    await new Promise(resolve => {
      const sound = button("Sound off", () => {
        film.muted = !film.muted;
        sound.textContent = film.muted ? "Sound on" : "Sound off";
      });
      button("Skip", resolve);
      const key = event => {
        if (event.key == "Escape") {
          window.removeEventListener("keydown", key, true);
          event.preventDefault();
          resolve();
        }
      };
      window.addEventListener("keydown", key, true);
      film.addEventListener("ended", resolve, { once: true });
      film.addEventListener("error", resolve, { once: true });
      stage.append(film, buttons);
      film.play().catch(resolve);
    });
    buttons.remove();
    // The still picture underneath is the film's last moment.
    const volume = film.volume;
    const fade = film.animate({ opacity: [1, 0] }, { duration: 900, easing: "ease-in-out", fill: "forwards" });
    const step = window.setInterval(() => { film.volume = Math.max(0, film.volume - volume / 18); }, 50);
    fade.finished.then(() => {
      window.clearInterval(step);
      film.remove();
    });
  },
};
