/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */
package app.luno

import android.graphics.Bitmap
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.WebExtension
import org.mozilla.geckoview.WebExtensionController
import org.mozilla.geckoview.WebExtensionController.EnableSource

/**
 * Everything about extensions. uBlock Origin comes with luno; others are added from the Chrome Web
 * Store (the engine's LunoChromeExtensions module checks and adapts them) or from Mozilla's site.
 */
class Extensions(runtime: GeckoRuntime, private val host: Host) {
    interface Host {
        fun ask(title: String, text: String, yes: String, answer: (Boolean) -> Unit)
        fun openTab(url: String?): GeckoSession
        fun openBehind(): GeckoSession
        fun closeTab(session: GeckoSession)
        fun showPopup(name: String, session: GeckoSession)
        fun changed()
        fun tell(text: String)
    }

    val controller: WebExtensionController = runtime.webExtensionController
    var list: List<WebExtension> = emptyList()
        private set
    private val actions = HashMap<String, WebExtension.Action>()
    private val tabActions = HashMap<Pair<String, GeckoSession>, WebExtension.Action>()
    private val icons = HashMap<String, Bitmap?>()

    private val actionDelegate = object : WebExtension.ActionDelegate {
        override fun onBrowserAction(extension: WebExtension, session: GeckoSession?, action: WebExtension.Action) {
            if (session == null) actions[extension.id] = action else tabActions[extension.id to session] = action
            host.changed()
        }
        override fun onTogglePopup(extension: WebExtension, action: WebExtension.Action) = popup(extension)
        override fun onOpenPopup(extension: WebExtension, action: WebExtension.Action) = popup(extension)
    }

    private var added = 0L

    private val tabDelegate = object : WebExtension.TabDelegate {
        override fun onNewTab(extension: WebExtension, details: WebExtension.CreateTabDetails): GeckoResult<GeckoSession> =
            // Many open a page about themselves as soon as they are added. It waits among the tabs.
            GeckoResult.fromValue(if (details.active == false || System.currentTimeMillis() - added < 20_000) host.openBehind() else host.openTab(null))
        override fun onOpenOptionsPage(extension: WebExtension) = openOptions(extension)
    }

    private val sessionTabDelegate = object : WebExtension.SessionTabDelegate {
        override fun onCloseTab(extension: WebExtension?, session: GeckoSession): GeckoResult<AllowOrDeny> {
            host.closeTab(session)
            return GeckoResult.allow()
        }
        override fun onUpdateTab(extension: WebExtension, session: GeckoSession, details: WebExtension.UpdateTabDetails): GeckoResult<AllowOrDeny> =
            GeckoResult.allow()
    }

    init {
        controller.setPromptDelegate(object : WebExtensionController.PromptDelegate {
            override fun onInstallPromptRequest(
                extension: WebExtension, permissions: Array<String>, origins: Array<String>, data: Array<String>,
            ): GeckoResult<WebExtension.PermissionPromptResponse> {
                val result = GeckoResult<WebExtension.PermissionPromptResponse>()
                host.ask("Add ${extension.metaData.name}?", wants(permissions, origins), "Add") {
                    added = System.currentTimeMillis()
                    result.complete(WebExtension.PermissionPromptResponse(it, false, false))
                }
                return result
            }
            override fun onUpdatePrompt(extension: WebExtension, permissions: Array<String>, origins: Array<String>, data: Array<String>) =
                more("Update ${extension.metaData.name}?", permissions, origins)
            override fun onOptionalPrompt(extension: WebExtension, permissions: Array<String>, origins: Array<String>, data: Array<String>) =
                more("Allow this for ${extension.metaData.name}?", permissions, origins)
        })
        controller.setAddonManagerDelegate(object : WebExtensionController.AddonManagerDelegate {
            override fun onInstalled(extension: WebExtension) = refresh()
            override fun onEnabled(extension: WebExtension) = refresh()
            override fun onDisabled(extension: WebExtension) = refresh()
            override fun onUninstalled(extension: WebExtension) = refresh()
        })
        controller.ensureBuiltIn("resource://android/assets/ublock/", UBLOCK).accept({ refresh() }, {
            host.tell("uBlock Origin could not be started: ${it?.message}")
            refresh()
        })
    }

    private fun more(title: String, permissions: Array<String>, origins: Array<String>): GeckoResult<AllowOrDeny> {
        val result = GeckoResult<AllowOrDeny>()
        host.ask(title, wants(permissions, origins), "Allow") { result.complete(if (it) AllowOrDeny.ALLOW else AllowOrDeny.DENY) }
        return result
    }

    private fun wants(permissions: Array<String>, origins: Array<String>): String {
        val everywhere = origins.any { it == "<all_urls>" || it.startsWith("*://*/") || it.startsWith("http://*/") || it.startsWith("https://*/") }
        val lines = permissions.toList() + when {
            everywhere -> listOf("read and change what is on every website")
            origins.isNotEmpty() -> listOf("read and change what is on " + origins.joinToString())
            else -> emptyList()
        }
        return if (lines.isEmpty()) "It asks for nothing special." else "It wants to use:\n" + lines.joinToString("\n") { "•  $it" }
    }

    private fun popup(extension: WebExtension): GeckoResult<GeckoSession> {
        val session = GeckoSession()
        host.showPopup(extension.metaData.name ?: extension.id, session)
        return GeckoResult.fromValue(session)
    }

    private fun refresh() {
        controller.list().accept({ found ->
            list = found.orEmpty().sortedBy { it.metaData.name?.lowercase() }
            for (extension in list) {
                extension.setActionDelegate(actionDelegate)
                extension.tabDelegate = tabDelegate
                if (extension.id !in icons) {
                    icons[extension.id] = null
                    extension.metaData.icon.getBitmap(96).accept({ icons[extension.id] = it; host.changed() }, {})
                }
            }
            host.changed()
        }, { host.tell("The extensions could not be read: ${it?.message}") })
    }

    /** Lets every extension know about a tab: its button there, and closing or changing it. */
    fun follow(session: GeckoSession) {
        for (extension in list) {
            session.webExtensionController.setActionDelegate(extension, actionDelegate)
            session.webExtensionController.setTabDelegate(extension, sessionTabDelegate)
        }
    }

    fun forget(session: GeckoSession) {
        tabActions.keys.removeAll { it.second == session }
    }

    fun icon(extension: WebExtension): Bitmap? = icons[extension.id]

    fun action(extension: WebExtension, session: GeckoSession?): WebExtension.Action? {
        val whole = actions[extension.id]
        val here = session?.let { tabActions[extension.id to it] } ?: return whole
        return if (whole == null) here else here.withDefault(whole)
    }

    fun openOptions(extension: WebExtension) {
        extension.metaData.optionsPageUrl?.let { host.openTab(it) }
    }

    /** `address` is a page of the Chrome Web Store or the address of a Firefox extension's file. */
    fun add(address: String, done: (String?) -> Unit = {}) {
        controller.install(address).accept({ done(null) }, { error ->
            val code = (error as? WebExtension.InstallException)?.code
            if (code != WebExtension.InstallException.ErrorCodes.ERROR_USER_CANCELED) {
                host.tell("The extension could not be added: ${error?.message ?: code}")
            }
            done(error?.toString() ?: "failed")
        })
    }

    fun turn(extension: WebExtension, on: Boolean) {
        if (on) controller.enable(extension, EnableSource.USER) else controller.disable(extension, EnableSource.USER)
    }

    fun remove(extension: WebExtension) = controller.uninstall(extension).accept({ refresh() }, { host.tell("It could not be removed: ${it?.message}") })

    companion object {
        const val UBLOCK = "uBlock0@raymondhill.net"
        private val STORE = Regex("^https://(?:chromewebstore\\.google\\.com/detail|chrome\\.google\\.com/webstore/detail)/(?:[^/?#]+/)?([a-p]{32})(?:[/?#]|$)")

        fun chromeId(url: String?): String? = url?.let { STORE.find(it) }?.groupValues?.get(1)

        fun fromChrome(extension: WebExtension) = extension.id.endsWith("@chrome-web-store.luno")
    }
}
