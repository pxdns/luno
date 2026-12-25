/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */

/** The person's own picture behind the new tab. */

export const dataOf = blob => new Promise((done, failed) => {
  const reader = new FileReader();
  reader.onload = () => done(reader.result);
  reader.onerror = () => failed(new Error("The file could not be read."));
  reader.readAsDataURL(blob);
});

/** Keeps a picture, no larger than a screen needs. */
export async function own(file) {
  const picture = await createImageBitmap(file).catch(() => { throw new Error("That is not a picture that Chrome can show."); });
  const part = Math.min(1, 3000 / Math.max(picture.width, picture.height));
  const canvas = new OffscreenCanvas(picture.width * part, picture.height * part); // drawn anew, so nothing else that the file says is kept
  canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
  await chrome.storage.local.set({ picture: await dataOf(await canvas.convertToBlob({ type: "image/webp", quality: 0.88 })) });
}
