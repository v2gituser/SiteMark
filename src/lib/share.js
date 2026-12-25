/**
 * Native mobile & cross-platform sharing helpers for SiteMark.
 *
 * Uses the Web Share API (`navigator.share`) on iOS Safari / Android Chrome
 * so users can 1-tap share Work Logs, Markdown, or PDFs directly to:
 *   - Notion, Obsidian, Notes
 *   - WhatsApp, WeChat, Telegram, Slack, Teams, Mail
 *   - Gemini, ChatGPT, Claude mobile apps
 * Falls back gracefully on desktop browsers (clipboard / deep link / download).
 */

import { equipmentLabel } from './format.js';
import { workLogToMarkdown } from './markdown.js';
import { isNativePlatform, shareNativeFile, shareNativeText } from './native/platform.js';

export function buildShareTitle(job, lang = 'en') {
  const parts = [
    job?.date,
    job?.customer,
    job?.site,
    equipmentLabel(job?.equipment),
  ].filter(Boolean);
  return parts.join(' · ') || (lang === 'zh' ? 'SiteMark 工作日志' : 'SiteMark Work Log');
}

export function canNativeShareText() {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

export function canNativeShareFiles(file) {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  );
}

/**
 * Copy text to clipboard with fallback.
 */
async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  return false;
}

/**
 * 1-Tap Native OS Share Sheet (Android & iPhone).
 * Lets the user pick Notion, WhatsApp, WeChat, Telegram, Gemini, ChatGPT, Mail, etc.
 */
export async function shareViaNativeSheet({ job, records, log, lang = 'en', target = 'notion' }) {
  const title = buildShareTitle(job, lang);
  const text = workLogToMarkdown({ job, records, log, target, lang });

  if (isNativePlatform()) {
    return shareNativeText({ title, text });
  }

  if (canNativeShareText()) {
    try {
      await navigator.share({ title, text });
      return { method: 'native' };
    } catch (err) {
      if (err?.name === 'AbortError') return { method: 'cancelled' };
    }
  }

  const copied = await copyText(text);
  return { method: copied ? 'copied' : 'unsupported', text };
}

/**
 * 1-Tap Share Markdown as an attachable `.md` file via OS Share Sheet
 * (ideal for Obsidian, Notion import, Files, Drive, ChatGPT/Gemini file upload).
 */
export async function shareMarkdownFile({ job, records, log, lang = 'en', target = 'obsidian' }) {
  const title = buildShareTitle(job, lang);
  const md = workLogToMarkdown({ job, records, log, target, lang });
  const slug = (job?.date || 'work-log').replace(/[^\w-]+/g, '-');
  const filename = `sitemark-${slug}-${target}.md`;

  if (isNativePlatform()) {
    return shareNativeFile({ filename, text: md, title });
  }

  const file = new File([md], filename, { type: 'text/markdown;charset=utf-8' });

  if (canNativeShareFiles(file)) {
    try {
      await navigator.share({ title, files: [file] });
      return { method: 'native-file' };
    } catch (err) {
      if (err?.name === 'AbortError') return { method: 'cancelled' };
    }
  }

  // Fallback to native text share if file share isn't supported on this OS/browser
  if (canNativeShareText()) {
    try {
      await navigator.share({ title, text: md });
      return { method: 'native' };
    } catch (err) {
      if (err?.name === 'AbortError') return { method: 'cancelled' };
    }
  }

  // Desktop fallback: download .md file
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { method: 'downloaded' };
}

/**
 * 1-Tap Share directly to WhatsApp (`https://wa.me/?text=...`).
 * Works on iOS, Android, and WhatsApp Web without any API keys.
 */
export function shareToWhatsApp({ job, records, log, lang = 'en' }) {
  const md = workLogToMarkdown({ job, records, log, target: 'notion', lang });
  // Keep URL well within safe cross-platform length limits (~3500 chars)
  const trimmed = md.length > 3200 ? `${md.slice(0, 3200)}\n…` : md;
  const url = `https://wa.me/?text=${encodeURIComponent(trimmed)}`;
  window.open(url, '_blank', 'noopener,noreferrer');
  return { method: 'whatsapp' };
}

/**
 * 1-Tap Email Daily Report (`mailto:?subject=...&body=...`).
 * Body is capped at 1,800 chars before encoding so iOS Mail, Gmail, and
 * Outlook mobile never truncate or fail on long logs.
 */
export function shareViaEmail({ job, records, log, lang = 'en' }) {
  const subjectParts = [
    '[SiteMark]',
    job?.date,
    job?.customer,
    job?.site,
    job?.job_number ? `#${job.job_number}` : '',
  ].filter(Boolean);
  const subject = subjectParts.join(' · ');

  const md = workLogToMarkdown({ job, records, log, target: 'notion', lang });
  const attachHint =
    lang === 'zh'
      ? '\n\n（如需附带正式 PDF 报告，请在 SiteMark 中导出 PDF 后添加为附件）'
      : '\n\n(Tip: Export PDF in SiteMark to attach the formal report to this email.)';
  const body =
    md.length > 1800 ? `${md.slice(0, 1800)}\n…${attachHint}` : `${md}${attachHint}`;

  const url = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  window.location.href = url;
  return { method: 'email' };
}

/**
 * 1-Tap Send Work Log to ChatGPT or Gemini for further analysis/summarization.
 * - `provider === 'chatgpt'`: opens ChatGPT with pre-filled prompt (`?q=...`)
 * - `provider === 'gemini'`: copies formatted prompt to clipboard and opens Gemini
 *   (or uses native Share Sheet on mobile where Gemini app is a direct target).
 */
export async function shareToAIAssistant({ job, records, log, lang = 'en', provider = 'chatgpt' }) {
  const md = workLogToMarkdown({ job, records, log, target: 'notion', lang });
  const prefix =
    lang === 'zh'
      ? '请帮我整理以下现场维修工作日志（不要编造任何未提供的数值、单位或零件）：\n\n'
      : 'Please help me review and organize this field-service work log (do not fabricate any missing values, units, or parts):\n\n';
  const prompt = `${prefix}${md}`;

  if (provider === 'chatgpt') {
    const trimmed = prompt.length > 3500 ? `${prompt.slice(0, 3500)}\n…` : prompt;
    window.open(`https://chatgpt.com/?q=${encodeURIComponent(trimmed)}`, '_blank', 'noopener,noreferrer');
    return { method: 'chatgpt' };
  }

  // Gemini: copy prompt so user can tap Paste immediately in Gemini web/app
  await copyText(prompt).catch(() => {});
  window.open('https://gemini.google.com/app', '_blank', 'noopener,noreferrer');
  return { method: 'gemini-copied' };
}
