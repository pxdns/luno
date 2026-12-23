/* SPDX-License-Identifier: GPL-3.0-or-later
 * luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
 * version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/. */
package app.luno

import android.app.AlertDialog
import android.content.Intent
import android.widget.EditText
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSession.PromptDelegate.AlertPrompt
import org.mozilla.geckoview.GeckoSession.PromptDelegate.BasePrompt
import org.mozilla.geckoview.GeckoSession.PromptDelegate.ButtonPrompt
import org.mozilla.geckoview.GeckoSession.PromptDelegate.ChoicePrompt
import org.mozilla.geckoview.GeckoSession.PromptDelegate.FilePrompt
import org.mozilla.geckoview.GeckoSession.PromptDelegate.PromptResponse
import org.mozilla.geckoview.GeckoSession.PromptDelegate.TextPrompt

/** The questions a page can ask: messages, yes or no, a line of text, a menu, a file. */
class Prompts(private val window: Browser) : GeckoSession.PromptDelegate {
    private fun show(prompt: BasePrompt, fill: AlertDialog.Builder.(answer: (PromptResponse) -> Unit) -> Unit): GeckoResult<PromptResponse> {
        val result = GeckoResult<PromptResponse>()
        var done = false
        val answer = { response: PromptResponse -> if (!done) { done = true; result.complete(response) } }
        AlertDialog.Builder(window).setTitle(prompt.title).apply { fill(answer) }
            .setOnDismissListener { if (!done && !prompt.isComplete) answer(prompt.dismiss()) }.show()
        return result
    }

    override fun onAlertPrompt(session: GeckoSession, prompt: AlertPrompt) = show(prompt) {
        setMessage(prompt.message).setPositiveButton("OK", null)
    }

    override fun onButtonPrompt(session: GeckoSession, prompt: ButtonPrompt) = show(prompt) { answer ->
        setMessage(prompt.message)
        setPositiveButton("OK") { _, _ -> answer(prompt.confirm(ButtonPrompt.Type.POSITIVE)) }
        setNegativeButton("Cancel") { _, _ -> answer(prompt.confirm(ButtonPrompt.Type.NEGATIVE)) }
    }

    override fun onTextPrompt(session: GeckoSession, prompt: TextPrompt) = show(prompt) { answer ->
        val field = EditText(context).apply { setText(prompt.defaultValue) }
        setMessage(prompt.message).setView(field)
        setPositiveButton("OK") { _, _ -> answer(prompt.confirm(field.text.toString())) }.setNegativeButton("Cancel", null)
    }

    override fun onChoicePrompt(session: GeckoSession, prompt: ChoicePrompt) = show(prompt) { answer ->
        val all = prompt.choices.flatMap { it.items?.toList() ?: listOf(it) }.filter { !it.separator && !it.disabled }
        val names = all.map { it.label }.toTypedArray()
        if (prompt.type == ChoicePrompt.Type.MULTIPLE) {
            val on = all.map { it.selected }.toBooleanArray()
            setMultiChoiceItems(names, on) { _, at, now -> on[at] = now }
            setPositiveButton("Done") { _, _ -> answer(prompt.confirm(all.filterIndexed { i, _ -> on[i] }.toTypedArray())) }
        } else {
            setSingleChoiceItems(names, all.indexOfFirst { it.selected }) { dialog, at -> answer(prompt.confirm(all[at])); dialog.dismiss() }
        }
    }

    override fun onFilePrompt(session: GeckoSession, prompt: FilePrompt): GeckoResult<PromptResponse> {
        val result = GeckoResult<PromptResponse>()
        val pick = Intent(Intent.ACTION_GET_CONTENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE)
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, prompt.type == FilePrompt.Type.MULTIPLE)
        prompt.mimeTypes?.filter { it.contains('/') }?.takeIf { it.isNotEmpty() }?.let { pick.putExtra(Intent.EXTRA_MIME_TYPES, it.toTypedArray()) }
        window.pickFiles(pick) { files ->
            result.complete(if (files.isEmpty()) prompt.dismiss() else prompt.confirm(window, files.toTypedArray()))
        }
        return result
    }
}
