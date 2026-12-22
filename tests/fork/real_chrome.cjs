// The Chrome half of real_chrome.py: uses the real Google Chrome as a person would, in a new profile.
// usage: real_chrome.cjs PROFILE_FOLDER first|second      (NODE_PATH must lead to Playwright)
"use strict";
let playwright;
try { playwright = require("playwright"); } catch { playwright = require("playwright-core"); }
const http = require("http");
const [, , folder, part] = process.argv;
const first = part == "first";
const PAGE = `<form action="/thanks"><input name="city"><button>Send</button></form>`;

/** Presses "Add extension" in Chrome's own question, which no page can reach. */
function confirm() {
  const run = (...command) => { const r = require("child_process").spawnSync(command[0], command.slice(1), { encoding: "utf8", timeout: 30000 }); return `${r.stdout}${r.stderr}`.trim().slice(0, 300); };
  if (process.platform == "darwin") {
    return run("osascript", "-e", `tell application "System Events" to tell process "Google Chrome"
      set frontmost to true
      try
        set value of attribute "AXEnhancedUserInterface" to true
      end try
      delay 2
      set seen to ""
      repeat with w in windows
        repeat with e in (entire contents of w)
          try
            if role of e is "AXButton" and (name of e is "Add extension" or description of e is "Add extension") then
              click e
              return "pressed"
            end if
            if role of e is "AXButton" then set seen to seen & (name of e as text) & "/" & (description of e as text) & ", "
          end try
        end repeat
      end repeat
      -- Not told of its name: the question is in the middle of the browser window, and the button always in the same place of it.
      set most to 0
      repeat with w in windows
        set {wide, high} to size of w
        if wide * high > most then
          set most to wide * high
          set {x, y} to position of w
          set there to {x + wide div 2 + 142, y + high div 2 + 59}
        end if
      end repeat
      click at there
      return "pressed by its place, as Chrome only showed: " & seen
    end tell`);
  }
  if (process.platform == "win32") {
    return run("powershell", "-NoProfile", "-Command", `Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
      $named = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::NameProperty, 'Add extension')
      $button = [Windows.Automation.AutomationElement]::RootElement.FindFirst('Descendants', $named)
      if ($button) { $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); 'pressed' } else { 'no such button' }`);
  }
  return "";
}

const server = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(`<title>${q.headers.host}</title>${PAGE}`); }).listen(0, async () => {
  const chrome = await playwright.chromium.launchPersistentContext(folder, {
    headless: false, viewport: null,
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : process.platform == "linux" && !process.env.CI ? {} : { channel: "chrome" }),
    // Its own keyring and extensions, which Playwright switches off.
    ignoreDefaultArgs: ["--password-store=basic", "--use-mock-keychain", "--disable-extensions", "--disable-component-extensions-with-background-pages", "--enable-automation"],
    args: [`--host-resolver-rules=MAP *.example:80 127.0.0.1:${server.address().port}`, "--apps-gallery-install-auto-confirm-for-tests=accept",
      // On a Mac, Chrome locks the passwords of a profile outside its usual folder in another way. This one is moved there later.
      ...(process.platform == "darwin" ? ["--disable-features=KeychainKeyProviderUserDataDirProtection"] : []),
      ...(process.env.STORE ? [`--password-store=${process.env.STORE}`] : [])],
    proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "*.example" } : undefined,
  });
  const page = await chrome.newPage();
  const seen = {};
  const at = async (url, work, arg) => { await page.goto(url); return page.evaluate(work, arg); };
  const visit = async name => { await page.goto(`http://${name}.example/`); };
  const bookmark = (title, parentId = "1") => page.evaluate(b => new Promise(done => chrome.bookmarks.create(b, x => done(x.id))), { parentId, title, url: `http://${title.toLowerCase()}.example/` });
  const password = (url, password) => at("chrome://password-manager/passwords", p => chrome.passwordsPrivate.addPassword(p), { url, username: "sam", password, note: "", useAccountStore: false });
  try {
    seen.version = await page.evaluate(() => navigator.userAgent.match(/Chrome\/([\d.]+)/)[1]);
    if (first) {
      await visit("lakes");
      await visit("rivers");
      await page.goto("chrome://bookmarks/");
      await bookmark("Lakes");
      const trips = await page.evaluate(() => new Promise(done => chrome.bookmarks.create({ parentId: "1", title: "Trips" }, x => done(x.id))));
      await bookmark("Rivers", trips);
      await password("https://shop.example/", "Pässwörd 1");
      seen.cards = await at("chrome://settings/payments", async () => {
        chrome.autofillPrivate.saveCreditCard({ name: "Sam Test", cardNumber: "4111111111111111", expirationMonth: "04", expirationYear: "2031", nickname: "", network: "", cvc: "" });
        await new Promise(r => setTimeout(r, 1000));
        return (await chrome.autofillPrivate.getCreditCardList()).length;
      });
      await at("chrome://settings/appearance", () => chrome.settingsPrivate.setPref("webkit.webprefs.default_font_size", 20, ""));
      try { // the store is another company's page, and may be away or look different one day
        await page.goto("https://chromewebstore.google.com/search/dark%20reader?hl=en", { timeout: 20000 });
        const link = page.locator('a[href*="/detail/dark-reader/"]').first();
        await link.waitFor({ state: "attached", timeout: 10000 });
        const address = new URL(await link.getAttribute("href"), "https://chromewebstore.google.com/").href;
        await page.waitForTimeout(2000); // the page is still settling, and would call this one off
        await page.goto(address).catch(() => page.goto(address));
        await page.getByRole("button", { name: /Add to Chrome|Get/ }).first().click({ timeout: 10000 });
        await page.waitForTimeout(3000);
        seen.asked = confirm();
        for (let i = 0; i < 20 && !seen.extension; i++) {
          await page.waitForTimeout(1000);
          const other = await chrome.newPage();
          await other.goto("chrome://extensions/");
          seen.extension = await other.evaluate(() => new Promise(done => chrome.developerPrivate.getExtensionsInfo({}, all => done(all.find(e => e.location == "FROM_STORE")?.name))));
          await other.close();
        }
        if (!seen.extension) {
          seen.store = "clicked, and nothing was installed";
          await page.screenshot({ path: `${process.env.PICTURES}/real-chrome-store.png` });
          if (process.platform == "darwin") {
            require("child_process").spawnSync("screencapture", ["-x", `${process.env.PICTURES}/real-chrome-store-screen.png`]);
          }
        }
      } catch (e) {
        seen.store = String(e.message).split("\n")[0];
      }
    } else {
      await visit("mountains");
      await page.goto("chrome://bookmarks/");
      await bookmark("Mountains");
      await password("https://hut.example/", "two");
      await at("chrome://password-manager/passwords", async () => {
        const all = (await chrome.passwordsPrivate.getCredentialGroups()).flatMap(g => g.entries);
        await chrome.passwordsPrivate.changeCredential({ ...all.find(e => JSON.stringify(e).includes("shop.example")), password: "changed" });
      });
    }
    await page.waitForTimeout(first ? 1500 : 12000); // it writes its history down every ten seconds
  } catch (e) {
    seen.error = String(e.message).slice(0, 400);
    if (process.platform == "darwin") { // what the whole screen shows, a question of the system too
      require("child_process").spawnSync("screencapture", ["-x", `${process.env.PICTURES}/real-chrome-stuck.png`]);
    }
  }
  console.log(JSON.stringify(seen));
  const end = async () => { await chrome.close(); process.exit(); };
  if (first) {
    await end();
  } else { // stays open until it is told
    process.stdin.resume();
    process.stdin.on("end", end);
  }
});
