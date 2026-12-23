const NUMBER_WORDS = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
};

function quantityNumber(value) {
  if (/^\d+$/.test(value)) return Number(value);
  if (value in NUMBER_WORDS) return NUMBER_WORDS[value];
  if (value.includes('十')) {
    const [a, b] = value.split('十');
    return (NUMBER_WORDS[a] || 1) * 10 + (NUMBER_WORDS[b] || 0);
  }
  return null;
}

export function extractParts(text, source_ids, prefix) {
  const parts = [];
  const actions = /(?:换了|更换了?|替换了?|replaced?\b)\s*(?:the\s+)?([^，,。；;\n]+)/gi;

  for (const action of text.matchAll(actions)) {
    const before = text.slice(Math.max(0, action.index - 8), action.index);
    if (/(?:未|没(?:有)?|不(?:需要)?|无需|不用|not\s+)\s*$/i.test(before)) {
      continue;
    }

    let body = action[1].split(/(?:但|不过|仍然|仍|已经|已修复)/)[0];
    const continuation = text
      .slice(action.index + action[0].length)
      .match(
        /^(?:[，,]\s*(?:型号\s*[:：]?\s*[\w.-]+|数量\s*[:：]?\s*[一二两三四五六七八九十\d]+\s*[个件只套])){1,2}/
      );
    if (continuation) {
      body += ' ' + continuation[0].replace(/[，,]|型号\s*[:：]?|数量\s*[:：]?/g, ' ');
    }

    const chunks = body
      .split(/\s*(?:和|及|与|、|以及|\band\b|&)\s*/i)
      .filter(Boolean);
    const found = [];

    for (const chunk of chunks) {
      const qtyMatch =
        chunk.match(
          /(?:各\s*)?([一二两三四五六七八九十\d]+)\s*(?:个|件|只|套|pcs?\b|pieces?\b)/i
        ) || chunk.match(/\b(one|two|three|four|five)\b\s*(?:pieces?\b|pcs?\b)?/i);

      const qty = qtyMatch ? quantityNumber(qtyMatch[1].toLowerCase()) : null;
      let cleaned = qtyMatch
        ? chunk.slice(0, qtyMatch.index) + chunk.slice(qtyMatch.index + qtyMatch[0].length)
        : chunk;
      cleaned = cleaned
        .replace(/(?:共计|合计|总共|一共|各|共|数量|用了|使用)\s*$/, '')
        .trim()
        .replace(/[.!]$/, '');

      let name;
      let model = null;
      const english = cleaned.match(/^([a-z][a-z -]*?)(?:\s+([a-z]*-?\d[\w.-]*))?$/i);
      const chinese = cleaned.match(/^([\u4e00-\u9fff]+?)(?:\s+([a-z]*-?\d[\w.-]*))?$/i);
      if (english) {
        name = english[1].trim();
        model = english[2] || null;
      } else if (chinese) {
        name = chinese[1];
        model = chinese[2] || null;
      } else {
        continue;
      }

      found.push({
        entry_id: `${prefix}-part-${parts.length + found.length}`,
        name,
        model,
        qty,
        source_ids,
        quantity_basis: qty === null ? null : 'explicit',
      });
    }

    if (found.length > 1) {
      const last = found[found.length - 1];
      const onlyTrailing = found.slice(0, -1).every((p) => p.qty === null) && last.qty !== null;
      if (onlyTrailing) {
        if (/各\s*[一二两三四五六七八九十\d]+/.test(body)) {
          found.forEach((p) => {
            p.qty = last.qty;
            p.quantity_basis = 'each';
          });
        } else if (last.qty === found.length) {
          found.forEach((p) => {
            p.qty = 1;
            p.quantity_basis = 'shared_total';
            p.quantity_note_key = 'sharedTotalNote';
            p.quantity_note_count = found.length;
          });
        } else {
          const total = last.qty;
          found.forEach((p) => {
            p.qty = null;
            p.quantity_basis = 'ambiguous_total';
            p.quantity_note_key = 'ambiguousTotalNote';
            p.quantity_note_total = total;
          });
        }
      }
    }

    parts.push(...found);
  }

  return parts;
}

export function generateWorkLog(records) {
  const out = {
    summary_count: records.length,
    summary: `${records.length} entries organized locally`,
    equipment: [],
    open_issues: [],
    follow_ups: [],
    safety: [],
    needs_confirmation: [],
  };

  for (const [index, r] of records.entries()) {
    const text = r.text || '';
    const source_ids = [r.source_id || r.id];
    const prefix = r.id || `record-${index}`;
    const equipmentId = (r.equipment_id || '').trim();

    let eq = equipmentId
      ? out.equipment.find((x) => x.equipment_id === equipmentId)
      : null;
    if (!eq) {
      eq = {
        equipment_id: equipmentId,
        equipment_name: r.equipment?.name || '',
        entries: [],
        readings: [],
        parts_used: [],
      };
      out.equipment.push(eq);
    }

    eq.entries.push({ time: r.time, text, source_ids });

    const readingPattern =
      /(压力|温度|电压|电流|振动|转速|扭矩|torque|流量|pressure|temperature|voltage|current|vibration|speed|flow)\s*(?:大概|约|about)?\s*[:：]?\s*(-?\d+(?:\.\d+)?)\s*(MPa|兆帕|bar|psi|°C|℃|kW|rpm|mm\/s|mm|L\/min|Nm|N·m|%|A\b|V\b|C\b)?/gi;
    for (const m of text.matchAll(readingPattern)) {
      const reading = {
        entry_id: `${prefix}-reading-${eq.readings.length}`,
        name: m[1],
        value: Number(m[2]),
        unit: m[3] || null,
        status: m[3] ? 'ok' : 'needs_confirmation',
        source_ids,
      };
      eq.readings.push(reading);
      if (!reading.unit) {
        out.needs_confirmation.push({
          field: 'readings',
          target_id: reading.entry_id,
          text: `${reading.name} ${reading.value}`,
          reason_key: 'reasonMissingUnit',
          reason: 'Missing unit',
          source_ids,
        });
      }
    }

    const parts = extractParts(text, source_ids, prefix);
    eq.parts_used.push(...parts);
    for (const p of parts) {
      if (p.qty === null) {
        out.needs_confirmation.push({
          field: 'parts_used',
          target_id: p.entry_id,
          text: [p.name, p.model].filter(Boolean).join(' '),
          reason_key:
            p.quantity_basis === 'ambiguous_total'
              ? 'reasonAllocateTotal'
              : 'reasonUnknownQty',
          reason:
            p.quantity_basis === 'ambiguous_total'
              ? 'Allocate total quantity'
              : 'Unknown quantity',
          source_ids,
        });
      }
    }

    const clauses = text
      .split(/[，,。；;\n]+|\bbut\b|但是|不过|但/i)
      .map((x) => x.trim())
      .filter(Boolean);

    for (const clause of clauses) {
      const negated =
        /(?:没有|未见|无|不再|不)(?:\S{0,3})?(?:漏油|漏电|漏气)|(?:no|without)\s+(?:oil\s+|gas\s+|electrical\s+)?leaks?|(?:漏油|漏电|漏气|leaks?).{0,8}(?:已修复|已解决|已排除|已止住|停止|消除|不再|fixed|resolved|stopped)|^(?:已修复|已解决|fixed|resolved)/i.test(
          clause
        );
      const hazard = clause.match(/漏电|漏油|漏气|(?:oil\s+)?leaks?/i);
      const follow = clause.match(
        /(?:待[^，,。；;]*确认[^，,。；;]*|待订[^，,。；;]*|下周[一二三四五六日天]|明天|后天|需要跟进|需跟进|跟进|复检|复查|follow[ -]?up).*/i
      );
      const severity = /严重|紧急|立即|停机风险/.test(clause)
        ? 'high'
        : /安全隐患|漏电|漏油|漏气|遗留|未修复|待修/.test(clause)
          ? 'med'
          : 'low';

      if (follow && !negated) {
        out.follow_ups.push({
          text: follow[0],
          due:
            (follow[0].match(/明天|后天|下周[一二三四五六日天]|\d{4}[年/-]\d{1,2}[月/-]\d{1,2}日?/) ||
              [])[0] || null,
          severity: 'med',
          source_ids,
        });
      }
      if (!negated && (hazard || (!follow && /停机|危险/.test(clause)))) {
        const phrase = hazard ? hazard[0] : clause.match(/(?:停机|危险).*/)?.[0];
        if (phrase) {
          out.open_issues.push({ text: phrase, severity, source_ids });
        }
      }
      const safety =
        clause.match(/(?:安全隐患|防护缺失|防护损坏|安全防护缺失).*/) || hazard;
      if (!negated && safety) {
        out.safety.push({ text: safety[0], severity, source_ids });
      }
    }
  }

  for (const group of ['open_issues', 'follow_ups', 'safety']) {
    out[group] = out[group].filter(
      (item, index, all) =>
        all.findIndex(
          (x) => x.text === item.text && x.source_ids[0] === item.source_ids[0]
        ) === index
    );
  }
  out.open_issues = out.open_issues.filter(
    (i) => !out.safety.some((s) => s.text === i.text && s.source_ids[0] === i.source_ids[0])
  );

  return out;
}
