/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */
package app.luno

import android.content.Intent
import android.graphics.Bitmap
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.mozilla.geckoview.WebExtension
import java.io.File
import java.net.ServerSocket
import kotlin.concurrent.thread

/** Uses luno as a person would, on a real Android, with the real extensions from the real stores. */
@RunWith(AndroidJUnit4::class)
class ExtensionsTest {
    private val run = InstrumentationRegistry.getInstrumentation()
    private lateinit var luno: Browser

    // A page that tries to load three addresses (for well-known scripts uBlock Origin answers with a harmless stand-in, so not those) and shows the outcome in its title, which luno can read.
    private val page = """<!doctype html><meta name=viewport content="width=device-width"><title>wait</title><h1>A test page</h1><p>Plain black words on white.</p><script>
        (async () => {
          const tries = { plain: "/plain.js", ad: "https://ib.adnxs.com/robots.txt", tracker: "https://bat.bing.com/robots.txt" };
          const found = [];
          for (const [name, url] of Object.entries(tries)) {
            await fetch(url, { mode: "no-cors", cache: "no-store" }).then(() => found.push(name + "=loads"), () => found.push(name + "=blocked"));
          }
          const show = () => { document.title = "page" + location.search + " " + found.join(" ") + " dark=" + !!document.querySelector(".darkreader") + " monkey=" + (document.documentElement.dataset.monkey ?? "none"); };
          show(); setInterval(show, 500);
        })();
        </script>"""

    private fun serve(): String {
        val server = ServerSocket(0)
        thread(isDaemon = true) {
            while (true) server.accept().also { thread(isDaemon = true) { it.use { s ->
                val lines = s.getInputStream().bufferedReader()
                val path = lines.readLine().orEmpty().split(' ').getOrElse(1) { "/" }
                while (!lines.readLine().isNullOrEmpty()) Unit // the rest of the question, or the answer may get lost
                val (kind, body) = if (path == "/" || path.startsWith("/?")) "text/html" to page else "text/javascript" to "1"
                s.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Type: $kind\r\nContent-Length: ${body.toByteArray().size}\r\nConnection: close\r\n\r\n$body".toByteArray())
            } } }
        }
        return "http://127.0.0.1:${server.localPort}/"
    }

    private fun <T> ui(what: () -> T): T {
        var out: Result<T>? = null
        run.runOnMainSync { out = runCatching(what) }
        return out!!.getOrThrow()
    }

    private val problems = ArrayList<String>()

    /** Notes what went wrong and goes on, so that one run tells everything. */
    private fun failed(what: String) {
        Log.i("lunotest", "FAIL - $what")
        problems += what
        picture("failed-${problems.size}")
    }

    /** An extension's panel must show something: more than one colour in the middle of the sheet. */
    private fun panel(extension: WebExtension, name: String) {
        ui { luno.extensions.action(extension, luno.current!!.session)?.click() }
        until("$name's panel opens") { luno.popup != null }
        val end = System.currentTimeMillis() + 40_000
        var colours = 0
        while (colours < 3 && System.currentTimeMillis() < end) {
            Thread.sleep(1500)
            val shot = run.uiAutomation.takeScreenshot()?.copy(Bitmap.Config.ARGB_8888, false) ?: continue
            colours = buildSet { for (y in shot.height / 2 until shot.height * 9 / 10 step 5) for (x in shot.width / 10 until shot.width * 9 / 10 step 5) add(shot.getPixel(x, y)) }.size
        }
        if (colours < 3) failed("$name's panel shows nothing") else Log.i("lunotest", "ok - $name's panel shows something ($colours colours)")
        picture("panel-$name")
        ui { luno.closeSheet() }
        Thread.sleep(1000)
    }

    private fun until(what: String, seconds: Int = 60, true_: () -> Boolean) {
        val end = System.currentTimeMillis() + seconds * 1000
        while (System.currentTimeMillis() < end) { if (ui(true_)) { Log.i("lunotest", "ok - $what"); return }; Thread.sleep(250) }
        failed("did not happen: $what (title: ${ui { luno.current?.title }}, url: ${ui { luno.current?.url }}, extensions: ${ui { luno.extensions.list.map { it.id } }})")
    }

    private fun picture(name: String) {
        Thread.sleep(1500)
        val file = File(run.targetContext.getExternalFilesDir(null), "$name.png")
        run.uiAutomation.takeScreenshot()?.let { shot -> file.outputStream().use { shot.compress(Bitmap.CompressFormat.PNG, 100, it) } }
    }

    /** Taps what a person would see with these words, in luno or in a question above it. */
    private fun tap(words: String) {
        val end = System.currentTimeMillis() + 20_000
        while (System.currentTimeMillis() < end) {
            for (window in run.uiAutomation.windows) {
                val node = window.root?.findAccessibilityNodeInfosByText(words)?.firstOrNull { (it.text ?: it.contentDescription)?.toString().equals(words, true) } ?: continue
                generateSequence(node) { it.parent }.firstOrNull { it.isClickable }?.let {
                    it.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK)
                    Log.i("lunotest", "tapped $words")
                    return
                }
            }
            Thread.sleep(300)
        }
        failed("nothing to tap says: $words")
    }

    private fun add(id: String, name: String) {
        ui { luno.go("https://chromewebstore.google.com/detail/$id") }
        until("$name's page in the Chrome Web Store opens") { Extensions.chromeId(luno.current?.url) == id }
        Thread.sleep(5000)
        picture("store-$name")
        tap("Add to luno")
        Thread.sleep(1000)
        picture("asks-$name")
        tap("Add")
        until("$name is added from the Chrome Web Store", 90) { luno.extensions.list.any { it.id == "$id@chrome-web-store.luno" && it.metaData.enabled } }
    }

    @Test fun extensionsWork() {
        run.uiAutomation.serviceInfo = run.uiAutomation.serviceInfo.apply { flags = flags or android.accessibilityservice.AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS }
        val here = serve()
        val intent = Intent(run.targetContext, Browser::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        luno = run.startActivitySync(intent) as Browser
        until("uBlock Origin is there and on") { luno.extensions.list.any { it.id == Extensions.UBLOCK && it.metaData.enabled } }
        picture("newtab")
        until("uBlock Origin shows its button") { luno.extensions.action(luno.extensions.list.first { it.id == Extensions.UBLOCK }, null) != null }
        // On its very first start it unpacks its lists, so the page is loaded again until it is ready.
        val start = System.currentTimeMillis()
        var tries = 0
        do {
            ui { luno.go("$here?${++tries}") }
            until("page $tries finishes") { luno.current!!.title.startsWith("page?$tries ") && luno.current!!.title.contains("tracker=") }
            Log.i("lunotest", "${(System.currentTimeMillis() - start) / 1000} s: ${ui { luno.current!!.title }}")
            Thread.sleep(1000)
        } while (!ui { luno.current!!.title }.contains("ad=blocked") && System.currentTimeMillis() - start < 90_000)
        Log.i("lunotest", "blocking after ${(System.currentTimeMillis() - start) / 1000} s and $tries pages")
        val title = ui { luno.current!!.title }
        Log.i("lunotest", "page says: $title")
        assertTrue("uBlock Origin blocks ads and trackers, and nothing else: $title", title.contains("plain=loads ad=blocked tracker=blocked dark=false"))
        val ublock = ui { luno.extensions.list.first { it.id == Extensions.UBLOCK } }
        until("it counts what it blocked") { luno.extensions.action(ublock, luno.current!!.session)?.badgeText?.toIntOrNull().let { it != null && it >= 2 } }
        tap("Extensions"); picture("extensions")
        ui { luno.closeSheet() }
        panel(ublock, "uBlock Origin")

        ui { luno.extensions.turn(ublock, false) }
        until("uBlock Origin can be turned off") { luno.extensions.list.none { it.id == Extensions.UBLOCK && it.metaData.enabled } }
        ui { luno.go("$here?off") }
        until("without it the same ad and tracker load") { luno.current!!.title.contains("page?off plain=loads ad=loads tracker=loads") }
        ui { luno.extensions.turn(luno.extensions.list.first { it.id == Extensions.UBLOCK }, true) }
        until("and on again") { luno.extensions.list.any { it.id == Extensions.UBLOCK && it.metaData.enabled } }

        add("eimadpbcbfnmbkopoojfekhnkhdbieeh", "darkreader")
        ui { luno.openTab(here, true) }
        until("Dark Reader darkens the page") { luno.current!!.title.contains("dark=true") }
        picture("dark")
        val dark = ui { luno.extensions.list.firstOrNull { it.id.startsWith("eimadpbcbfnmbkopoojfekhnkhdbieeh") } }
        if (dark != null) panel(dark, "Dark Reader")

        add("nngceckbapebfimnlniiiahkandclblb", "bitwarden")
        val vault = ui { luno.extensions.list.firstOrNull { it.id.startsWith("nngceckbapebfimnlniiiahkandclblb") } }
        if (vault != null) {
            until("Bitwarden shows its button") { luno.extensions.action(vault, luno.current!!.session) != null }
            panel(vault, "Bitwarden")
        }

        ui { luno.showExtensions() }; picture("all"); ui { luno.closeSheet() }
        if (dark != null) {
            ui { luno.extensions.remove(dark) }
            until("an extension can be removed") { luno.extensions.list.none { it.id == dark.id } }
        }
        ui { luno.showTabs() }; picture("tabs"); ui { luno.closeSheet() }
        assertEquals("the version is the one of the whole project", run.targetContext.packageManager.getPackageInfo("app.luno", 0).versionName, InstrumentationRegistry.getArguments().getString("version"))
        assertTrue(problems.joinToString("\n"), problems.isEmpty())
    }
}
