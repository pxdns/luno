// SPDX-License-Identifier: GPL-3.0-or-later
// luno's Lull keeps its choices in the browser's settings; here they are kept in the page's own storage.
globalThis.Services = { prefs: {
  getStringPref: (name, usual) => localStorage.getItem(name) ?? usual,
  setStringPref: (name, value) => localStorage.setItem(name, value),
  getIntPref: (name, usual) => Number(localStorage.getItem(name) ?? usual),
} };
