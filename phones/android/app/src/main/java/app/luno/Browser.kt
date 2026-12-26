/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */
package app.luno

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.app.Dialog
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoRuntimeSettings
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoView
import org.mozilla.geckoview.WebExtension

class Tab(val session: GeckoSession, var url: String?, var title: String = "") {
    var canGoBack = false
    var canGoForward = false
}

/** luno's only window: a page, and one bar at the bottom where the thumb is. */
@SuppressLint("SetTextI18n")
class Browser : Activity(), Extensions.Host {
    val tabs = ArrayList<Tab>()
    var current: Tab? = null
        private set
    lateinit var extensions: Extensions
        private set
    var popup: GeckoSession? = null
        private set

    private lateinit var page: GeckoView
    private lateinit var home: View
    private lateinit var address: EditText
    private lateinit var progress: ProgressBar
    private lateinit var offer: LinearLayout
    private lateinit var count: TextView
    private var sheet: Dialog? = null
    private var refreshSheet: (() -> Unit)? = null

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        build()
        extensions = Extensions(engine(this), this)
        val opened = intent?.dataString
        restore()
        if (opened != null || tabs.isEmpty()) openTab(opened, true)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.dataString?.let { openTab(it) }
    }

    override fun onStop() {
        super.onStop()
        val kept = JSONArray()
        tabs.filter { it.url != null }.forEach { kept.put(JSONObject().put("url", it.url).put("title", it.title).put("open", it == current)) }
        getSharedPreferences("tabs", MODE_PRIVATE).edit().putString("tabs", kept.toString()).apply()
    }

    override fun onDestroy() {
        page.releaseSession()
        tabs.forEach { it.session.close() }
        super.onDestroy()
    }

    private fun restore() {
        val kept = JSONArray(getSharedPreferences("tabs", MODE_PRIVATE).getString("tabs", "[]"))
        for (i in 0 until kept.length()) {
            val one = kept.getJSONObject(i)
            val tab = Tab(GeckoSession(), one.getString("url"), one.optString("title"))
            watch(tab)
            tabs.add(tab)
            if (one.optBoolean("open")) show(tab)
        }
        if (current == null) tabs.lastOrNull()?.let { show(it) }
    }

    // ---- Tabs

    override fun openTab(url: String?): GeckoSession = openTab(url, url != null || current == null).session

    override fun openBehind(): GeckoSession {
        if (current == null) return openTab(null)
        return Tab(GeckoSession(), null).also { watch(it); tabs.add(it); changed() }.session
    }

    fun openTab(url: String?, load: Boolean): Tab {
        val tab = Tab(GeckoSession(), url)
        watch(tab)
        tabs.add(tab)
        if (load) show(tab) else show(tab, open = false) // the engine opens a session it asked for by itself
        return tab
    }

    override fun closeTab(session: GeckoSession) {
        val tab = tabs.firstOrNull { it.session == session } ?: return
        val at = tabs.indexOf(tab)
        tabs.remove(tab)
        extensions.forget(session)
        if (tab == current) {
            current = null
            val next = tabs.getOrNull(at) ?: tabs.lastOrNull()
            if (next != null) show(next) else openTab(null, true)
        }
        session.close()
        changed()
    }

    fun show(tab: Tab, open: Boolean = true) {
        current?.let { extensions.controller.setTabActive(it.session, false) }
        page.releaseSession()
        if (open && !tab.session.isOpen) {
            tab.session.open(engine(this))
            tab.url?.let { tab.session.loadUri(it) }
        }
        current = tab
        page.setSession(tab.session)
        extensions.follow(tab.session)
        if (tab.session.isOpen) extensions.controller.setTabActive(tab.session, true)
        changed()
    }

    private fun watch(tab: Tab) {
        val session = tab.session
        session.navigationDelegate = object : GeckoSession.NavigationDelegate {
            override fun onLocationChange(s: GeckoSession, url: String?, allowed: MutableList<GeckoSession.PermissionDelegate.ContentPermission>, gesture: Boolean) {
                tab.url = url?.takeUnless { it == "about:blank" }
                changed()
            }
            override fun onCanGoBack(s: GeckoSession, can: Boolean) { tab.canGoBack = can }
            override fun onCanGoForward(s: GeckoSession, can: Boolean) { tab.canGoForward = can }
            override fun onNewSession(s: GeckoSession, uri: String): GeckoResult<GeckoSession> = GeckoResult.fromValue(openTab(uri, false).session)
        }
        session.contentDelegate = object : GeckoSession.ContentDelegate {
            override fun onTitleChange(s: GeckoSession, title: String?) { tab.title = title.orEmpty(); changed() }
            override fun onCloseRequest(s: GeckoSession) = closeTab(s)
            override fun onCrash(s: GeckoSession) = again()
            override fun onKill(s: GeckoSession) = again()
            private fun again() {
                session.open(engine(this@Browser))
                tab.url?.let { session.loadUri(it) }
            }
        }
        session.progressDelegate = object : GeckoSession.ProgressDelegate {
            override fun onProgressChange(s: GeckoSession, percent: Int) {
                if (tab == current) { progress.progress = percent; progress.visibility = if (percent in 1..99) View.VISIBLE else View.INVISIBLE }
            }
        }
        session.promptDelegate = Prompts(this)
    }

    fun go(text: String) {
        val typed = text.trim()
        if (typed.isEmpty()) return
        val isAddress = Regex("^[a-z][a-z0-9+.-]*:\\S+$", RegexOption.IGNORE_CASE).matches(typed) || (!typed.contains(' ') && Regex("^([\\w-]+\\.)+[a-z]{2,}([/:?#].*)?$|^localhost([/:].*)?$", RegexOption.IGNORE_CASE).matches(typed))
        val url = when {
            !isAddress -> "https://duckduckgo.com/?q=" + java.net.URLEncoder.encode(typed, "UTF-8")
            Regex("^[a-z][a-z0-9+.-]*:", RegexOption.IGNORE_CASE).containsMatchIn(typed) && !typed.startsWith("localhost") -> typed
            else -> "https://$typed"
        }
        val tab = current ?: return
        tab.url = url
        tab.session.loadUri(url)
        address.clearFocus()
        getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(address.windowToken, 0)
        page.requestFocus()
        changed()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val tab = current
        if (tab?.canGoBack == true) tab.session.goBack() else if (tabs.size > 1 && tab != null) closeTab(tab.session) else super.onBackPressed()
    }

    private var picked: ((List<Uri>) -> Unit)? = null

    fun pickFiles(pick: Intent, done: (List<Uri>) -> Unit) {
        picked?.invoke(emptyList())
        picked = done
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(pick, 1)
        } catch (_: ActivityNotFoundException) {
            picked = null
            done(emptyList())
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(request: Int, answer: Int, data: Intent?) {
        val many = data?.clipData
        val files = if (answer != RESULT_OK) emptyList() else if (many != null) List(many.itemCount) { many.getItemAt(it).uri } else listOfNotNull(data?.data)
        picked?.invoke(files)
        picked = null
    }

    // ---- What the extensions ask of the window

    override fun ask(title: String, text: String, yes: String, answer: (Boolean) -> Unit) {
        var said = false
        AlertDialog.Builder(this).setTitle(title).setMessage(text)
            .setPositiveButton(yes) { _, _ -> said = true; answer(true) }
            .setNegativeButton("Cancel", null)
            .setOnDismissListener { if (!said) answer(false) }
            .show()
    }

    override fun tell(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    override fun showPopup(name: String, session: GeckoSession) {
        val view = GeckoView(this)
        view.setViewBackend(GeckoView.BACKEND_TEXTURE_VIEW) // drawn with the sheet it is in
        session.open(engine(this)) // the engine then loads the panel's page into it
        view.setSession(session)
        popup = session
        val box = column()
        box.addView(heading(name))
        box.addView(view, LinearLayout.LayoutParams(MATCH_PARENT, (resources.displayMetrics.heightPixels * .62).toInt()))
        open(box) { popup = null; view.releaseSession(); session.close() }
        session.contentDelegate = object : GeckoSession.ContentDelegate {
            override fun onCloseRequest(s: GeckoSession) { sheet?.dismiss() }
        }
        session.promptDelegate = Prompts(this)
    }

    override fun changed() {
        val tab = current ?: return
        extensions.follow(tab.session)
        home.visibility = if (tab.url == null) View.VISIBLE else View.GONE
        if (!address.hasFocus()) address.setText(tab.url?.removePrefix("https://")?.removeSuffix("/").orEmpty())
        count.text = tabs.size.toString()
        val id = Extensions.chromeId(tab.url)
        offer.visibility = if (id != null && extensions.list.none { it.id.startsWith(id) }) View.VISIBLE else View.GONE
        refreshSheet?.invoke()
    }

    // ---- Sheets

    private fun open(content: View, closed: () -> Unit = {}) {
        sheet?.dismiss()
        val dialog = Dialog(this)
        dialog.setContentView(content)
        dialog.setOnDismissListener { if (sheet == dialog) { sheet = null; refreshSheet = null }; closed() }
        dialog.window!!.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            setGravity(Gravity.BOTTOM)
            setLayout(MATCH_PARENT, WRAP_CONTENT)
            attributes = attributes.apply { windowAnimations = android.R.style.Animation_InputMethod }
        }
        content.background = round(R.color.paper, 28)
        content.setPadding(dp(16), dp(20), dp(16), dp(24))
        sheet = dialog
        dialog.show()
    }

    fun closeSheet() { sheet?.dismiss() }

    private fun list(fill: (LinearLayout) -> Unit) {
        val rows = column()
        val scroll = object : ScrollView(this) {
            override fun onMeasure(w: Int, h: Int) = super.onMeasure(w, View.MeasureSpec.makeMeasureSpec((resources.displayMetrics.heightPixels * .7).toInt(), View.MeasureSpec.AT_MOST))
        }
        scroll.addView(rows)
        val again = { rows.removeAllViews(); fill(rows) }
        again()
        open(scroll)
        refreshSheet = again
    }

    fun showTabs() = list { rows ->
        rows.addView(heading("Tabs", "New tab") { sheet?.dismiss(); openTab(null, true) })
        for (tab in tabs.toList()) {
            rows.addView(row(null, tab.title.ifBlank { tab.url ?: "New tab" }, tab.url.orEmpty(), button(R.drawable.ic_close, "Close") { closeTab(tab.session) }, tab == current) {
                sheet?.dismiss()
                show(tab)
            })
        }
    }

    fun showExtensions() = list { rows ->
        rows.addView(heading("Extensions"))
        for (extension in extensions.list) {
            val action = extensions.action(extension, current?.session)
            val on = extension.metaData.enabled
            val about = when {
                !on -> "Off"
                !action?.badgeText.isNullOrEmpty() && extension.id == Extensions.UBLOCK -> "${action!!.badgeText} blocked on this page"
                extension.id == Extensions.UBLOCK -> "Built in. Blocks ads and trackers"
                Extensions.fromChrome(extension) -> "From the Chrome Web Store"
                else -> extension.metaData.description.orEmpty()
            }
            val more = button(R.drawable.ic_gear, "Settings of ${extension.metaData.name}") { showExtension(extension) }
            rows.addView(row(extension, extension.metaData.name ?: extension.id, about, more) {
                if (on && action != null) action.click() else showExtension(extension)
            })
        }
        rows.addView(wide("Chrome Web Store") { sheet?.dismiss(); openTab("https://chromewebstore.google.com/category/extensions", true) })
        rows.addView(wide("Firefox Add-ons") { sheet?.dismiss(); openTab("https://addons.mozilla.org/android/", true) })
    }

    private fun showExtension(start: WebExtension) = list { rows ->
        val extension = extensions.list.firstOrNull { it.id == start.id } ?: return@list
        rows.addView(heading(extension.metaData.name ?: extension.id))
        rows.addView(text(extension.metaData.description.orEmpty(), 14f, R.color.soft).apply { setPadding(dp(8), 0, dp(8), dp(12)) })
        rows.addView(Switch(this).apply {
            text = "On"; textSize = 16f; setTextColor(getColor(R.color.ink)); setPadding(dp(8), dp(12), dp(8), dp(12))
            isChecked = extension.metaData.enabled
            setOnCheckedChangeListener { _, on -> extensions.turn(extension, on) }
        })
        if (extension.metaData.optionsPageUrl != null) rows.addView(wide("Settings") { sheet?.dismiss(); extensions.openOptions(extension) })
        if (!extension.isBuiltIn) rows.addView(wide("Remove") { sheet?.dismiss(); extensions.remove(extension) })
        rows.addView(text("Version ${extension.metaData.version}", 13f, R.color.soft).apply { setPadding(dp(8), dp(12), dp(8), 0) })
    }

    // ---- Drawing

    private fun build() {
        val root = column().apply { setBackgroundColor(getColor(R.color.paper)) }
        root.setOnApplyWindowInsetsListener { view, insets ->
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                WindowInsets.CONSUMED
            } else view.onApplyWindowInsets(insets)
        }
        if (android.os.Build.VERSION.SDK_INT < 30) root.fitsSystemWindows = true
        val middle = FrameLayout(this)
        page = GeckoView(this)
        middle.addView(page, MATCH_PARENT, MATCH_PARENT)
        home = FrameLayout(this).apply {
            isClickable = true
            addView(ImageView(context).apply { setImageResource(R.drawable.sky); scaleType = ImageView.ScaleType.CENTER_CROP }, MATCH_PARENT, MATCH_PARENT)
            addView(ImageView(context).apply { setImageResource(R.mipmap.luno); contentDescription = "luno"; clipToOutline = true
                outlineProvider = object : android.view.ViewOutlineProvider() { override fun getOutline(v: View, o: android.graphics.Outline) = o.setOval(0, 0, v.width, v.height) }
            }, FrameLayout.LayoutParams(dp(112), dp(112), Gravity.CENTER))
        }
        middle.addView(home, MATCH_PARENT, MATCH_PARENT)
        root.addView(middle, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))

        offer = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL; setPadding(dp(16), dp(8), dp(8), dp(8)); visibility = View.GONE
            addView(text("Most Chrome extensions work in luno.", 14f, R.color.ink), LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(pill("Add to luno") { v -> v.isEnabled = false; extensions.add(current!!.url!!) { v.isEnabled = true } })
        }
        root.addView(offer, MATCH_PARENT, WRAP_CONTENT)
        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply { visibility = View.INVISIBLE; progressTintList = ColorStateList.valueOf(getColor(R.color.sky)) }
        root.addView(progress, MATCH_PARENT, dp(3))

        address = EditText(this).apply {
            hint = "Search or type an address"; textSize = 16f; isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO or EditorInfo.IME_FLAG_NO_EXTRACT_UI
            setSelectAllOnFocus(true); background = round(R.color.card, 24); setPadding(dp(18), 0, dp(18), 0)
            setTextColor(getColor(R.color.ink)); setHintTextColor(getColor(R.color.soft))
            setOnEditorActionListener { v, _, event -> if (event == null || event.action == KeyEvent.ACTION_DOWN) go(v.text.toString()); true }
            setOnFocusChangeListener { v, has -> if (has) (v as EditText).setText(current?.url.orEmpty()) else changed() }
        }
        root.addView(address, LinearLayout.LayoutParams(MATCH_PARENT, dp(48)).apply { setMargins(dp(12), dp(6), dp(12), dp(4)) })
        val bar = LinearLayout(this)
        fun add(view: View) = bar.addView(view, LinearLayout.LayoutParams(0, dp(48), 1f))
        add(button(R.drawable.ic_back, "Back") { current?.session?.goBack() })
        add(button(R.drawable.ic_forward, "Forward") { current?.session?.goForward() })
        add(button(R.drawable.ic_reload, "Reload") { current?.session?.reload() })
        add(button(R.drawable.ic_puzzle, "Extensions") { showExtensions() })
        val stack = FrameLayout(this).apply {
            addView(button(R.drawable.ic_tabs, "Tabs") { showTabs() }, MATCH_PARENT, MATCH_PARENT)
            count = text("1", 11f, R.color.ink).apply { typeface = Typeface.DEFAULT_BOLD; importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO }
            addView(count, FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.CENTER).apply { rightMargin = dp(3); topMargin = dp(3) })
        }
        add(stack)
        root.addView(bar, MATCH_PARENT, WRAP_CONTENT)
        setContentView(root)
    }

    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()
    private fun column() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    private fun round(color: Int, radius: Int) = GradientDrawable().apply { setColor(getColor(color)); cornerRadius = dp(radius).toFloat() }
    private fun text(words: String, size: Float, color: Int) = TextView(this).apply { text = words; textSize = size; setTextColor(getColor(color)) }

    private fun button(icon: Int, name: String, tapped: () -> Unit) = ImageButton(this).apply {
        setImageResource(icon); contentDescription = name; background = touch(); minimumWidth = dp(48); minimumHeight = dp(48)
        setOnClickListener { tapped() }
    }

    private fun touch() = obtainStyledAttributes(intArrayOf(android.R.attr.selectableItemBackgroundBorderless)).let { a -> a.getDrawable(0).also { a.recycle() } }

    private fun pill(words: String, tapped: (View) -> Unit) = text(words, 15f, R.color.paper).apply {
        typeface = Typeface.DEFAULT_BOLD; background = round(R.color.ink, 24); gravity = Gravity.CENTER
        setPadding(dp(18), 0, dp(18), 0); minHeight = dp(48); isClickable = true; setOnClickListener(tapped)
    }

    private fun wide(words: String, tapped: () -> Unit) = text(words, 16f, R.color.ink).apply {
        background = round(R.color.card, 16); gravity = Gravity.CENTER_VERTICAL; minHeight = dp(52); setPadding(dp(16), 0, dp(16), 0)
        layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(8) }
        setOnClickListener { tapped() }
    }

    private fun heading(words: String, more: String? = null, tapped: () -> Unit = {}) = LinearLayout(this).apply {
        gravity = Gravity.CENTER_VERTICAL; setPadding(dp(8), 0, 0, dp(12))
        addView(text(words, 22f, R.color.ink).apply { typeface = Typeface.DEFAULT_BOLD }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        if (more != null) addView(pill(more) { tapped() })
    }

    private fun row(extension: WebExtension?, title: String, about: String, end: View, chosen: Boolean = false, tapped: () -> Unit) = LinearLayout(this).apply {
        gravity = Gravity.CENTER_VERTICAL; background = round(R.color.card, 16); setPadding(dp(14), dp(6), dp(4), dp(6)); minimumHeight = dp(64)
        if (chosen) (background as GradientDrawable).setStroke(dp(2), getColor(R.color.sky))
        layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(8) }
        if (extension != null) addView(ImageView(context).apply {
            extensions.icon(extension)?.let { setImageBitmap(it) } ?: setImageResource(R.drawable.ic_puzzle)
        }, LinearLayout.LayoutParams(dp(32), dp(32)).apply { rightMargin = dp(12) })
        addView(column().apply {
            addView(text(title, 16f, R.color.ink).apply { isSingleLine = true; ellipsize = TextUtils.TruncateAt.END })
            if (about.isNotBlank()) addView(text(about, 13f, R.color.soft).apply { isSingleLine = true; ellipsize = TextUtils.TruncateAt.END })
        }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        addView(end)
        setOnClickListener { tapped() }
    }

    companion object {
        @SuppressLint("StaticFieldLeak")
        private var engine: GeckoRuntime? = null

        /** There is one engine for the whole app, and it lives as long as the app does. */
        fun engine(context: Context): GeckoRuntime = engine ?: GeckoRuntime.create(
            context.applicationContext,
            GeckoRuntimeSettings.Builder().extensionsWebAPIEnabled(true).consoleOutput(true)
                .preferredColorScheme(GeckoRuntimeSettings.COLOR_SCHEME_SYSTEM).build(),
        ).also { engine = it }
    }
}
