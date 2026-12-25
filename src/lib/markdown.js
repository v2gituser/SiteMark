import { dateTimeLabel, equipmentLabel, severityLabel, timeLabel } from './format.js';
import { createTranslator, tagLabel } from './i18n.js';

function buildTitle(job) {
  return (
    [
      job?.date,
      job?.customer,
      job?.site,
      equipmentLabel(job?.equipment),
      job?.job_number ? `#${job.job_number}` : '',
    ]
      .filter((v) => String(v ?? '').trim())
      .join(' · ') || 'Work Log'
  );
}

/**
 * Generate clean Markdown compatible with both Obsidian and Notion.
 * target: 'obsidian' adds YAML frontmatter; 'notion' omits YAML for clean paste/import.
 */
function yamlQuote(value) {
  return JSON.stringify(String(value ?? ''));
}

export function workLogToMarkdown({
  job,
  records = [],
  log = null,
  target = 'obsidian',
  lang = 'en',
}) {
  const t = createTranslator(lang);
  const title = buildTitle(job);
  const lines = [];

  if (target === 'obsidian') {
    lines.push('---');
    lines.push(`title: ${yamlQuote(title)}`);
    if (job?.date) lines.push(`date: ${job.date}`);
    if (job?.customer) lines.push(`customer: ${yamlQuote(job.customer)}`);
    if (job?.site) lines.push(`site: ${yamlQuote(job.site)}`);
    if (job?.job_number) lines.push(`job_number: ${yamlQuote(job.job_number)}`);
    lines.push(`status: ${log?.confirmed_at ? 'confirmed' : 'draft'}`);
    lines.push('tags:');
    lines.push('  - sitemark');
    lines.push('  - work-log');
    lines.push('---');
    lines.push('');
  }

  lines.push(`# ${title}`);
  lines.push('');

  if (log?.confirmed_at) {
    lines.push(
      `> ✅ ${t('footerConfirmed', { time: dateTimeLabel(log.confirmed_at, lang) })}${
        log.confirmed_by ? ` · ${log.confirmed_by}` : ''
      }`
    );
    lines.push('');
  }

  if (log) {
    if (log.needs_confirmation?.length) {
      lines.push(`## ${t('needsConfirmationTitle', { count: log.needs_confirmation.length })}`);
      for (const item of log.needs_confirmation) {
        const reason =
          item.reason_key ? t(item.reason_key) : item.reason;
        lines.push(`- [ ] **${item.text}** — ${reason}`);
      }
      lines.push('');
    }

    const groups = [
      ['open_issues', t('openIssuesTitle')],
      ['follow_ups', t('followUpsTitle')],
      ['safety', t('safetyTitle')],
    ];
    lines.push(`## ${t('keyItemsTitle')}`);
    for (const [key, label] of groups) {
      const items = log[key] || [];
      lines.push(`### ${label} (${items.length})`);
      if (items.length === 0) {
        lines.push(`- ${t('notDetected')}`);
      } else {
        for (const item of items) {
          const due = item.due ? ` · ${item.due}` : '';
          lines.push(`- ${item.text}${due} _(${severityLabel(item.severity, lang)})_`);
        }
      }
      lines.push('');
    }

    for (const eq of log.equipment || []) {
      const eqLabel =
        [eq.equipment_id, eq.equipment_name]
          .filter((v, i, a) => v && a.indexOf(v) === i)
          .join(' / ') ||
        equipmentLabel(job?.equipment) ||
        t('equipmentUnspecified');
      lines.push(`## ${eqLabel}`);

      if (eq.readings?.length) {
        lines.push(`### ${t('mdReadingsTitle')}`);
        for (const r of eq.readings) {
          const unit =
            r.unit || (r.confirmed_unknown ? t('unitUnknownAck') : t('unitPending'));
          lines.push(`- ${r.name}: **${r.value}** ${unit}`);
        }
        lines.push('');
      }

      if (eq.parts_used?.length) {
        lines.push(`### ${t('mdPartsTitle')}`);
        for (const p of eq.parts_used) {
          const model = p.model ? ` · ${t('modelPrefix')} ${p.model}` : '';
          const qty = p.qty ?? (p.confirmed_unknown ? t('qtyUnknownAck') : t('qtyUnknown'));
          lines.push(`- ${p.name}${model} · ${t('qtyLabel')} ${qty}`);
        }
        lines.push('');
      }
    }
  }

  lines.push(`## ${t('mdLogEntriesTitle')}`);
  const sorted = records
    .slice()
    .sort((a, b) => String(a?.time || '').localeCompare(String(b?.time || '')));
  if (sorted.length === 0) {
    lines.push(`- ${t('mdNoEntries')}`);
  } else {
    for (const r of sorted) {
      const tagStr = r.tags?.length
        ? ` \`${r.tags.map((tg) => tagLabel(tg, lang)).join(', ')}\``
        : '';
      const text =
        (r.text || '').trim() ||
        (r.image ? t('mdPhotoPlaceholder') : r.audio ? t('mdAudioPlaceholder') : '');
      lines.push(`- **${timeLabel(r.time, lang)}**${tagStr} ${text}`);
      if (r.ai_refined_text) {
        lines.push(`  - ✨ ${t('aiRefinedLabel')}: ${r.ai_refined_text}`);
      }
    }
  }
  lines.push('');

  lines.push('---');
  lines.push(`_${log?.confirmed_at ? t('footerConfirmedNote') : t('mdGeneratedOffline')}_`);

  return lines.join('\n');
}
