# SiteMark — Automation & Integration Recipes

Copy-paste guides for connecting SiteMark to **n8n**, **Make**, **Zapier**, **Microsoft Power Automate**, and company chat bots.

---

## 1. n8n (Recommended for Custom Client Workflows & Self-Hosting)

1. Import [sitemark-to-sheets-and-chat.json](../integrations/n8n/sitemark-to-sheets-and-chat.json) into n8n.
2. Copy the Webhook Trigger's **Production URL** (`https://your-n8n/webhook/sitemark-report`).
3. In SiteMark **Settings → Organization & Integrations → Webhooks**:
   - Paste the URL, choose format **`SiteMark v1 (n8n / Make / Zapier)`**, select events (`report.confirmed`, `issue.flagged`), and click **Add webhook**.
   - Copy the one-time `whsec_...` signing secret into n8n's `SITEMARK_WEBHOOK_SECRET` environment variable.
   - Click **Test** on the webhook tile while n8n is listening to map fields (`summary.customer`, `summary.site`, `summary.job_number`, `summary.pdf_url`, `summary.has_high_severity`) in 1 click.

---

## 2. Make (Integromat) & Zapier

### Trigger (SiteMark → Make / Zapier)
1. Create a **Custom Webhook** (Make) or **Webhooks by Zapier → Catch Hook** (Zapier).
2. Paste the hook URL into SiteMark **Settings → Webhooks** with format **`SiteMark v1`**.
3. Click **Test** in SiteMark to send a sample `v1` payload with flat top-level `summary.*` fields.
4. Connect downstream steps: **Google Sheets / Excel 365 / Smartsheet** (append row), **Google Drive / SharePoint** (HTTP GET `summary.pdf_url` → upload file), or **Slack / Teams / WhatsApp**.

### Two-Way Inbound Action (CRM / ERP / Calendar → SiteMark)
1. Create an API key in SiteMark **Settings → API keys** with **"Allow writing jobs & entries"** enabled.
2. Send an HTTP `POST` with `Authorization: Bearer smk_<your_key>`:

```bash
# Auto-create a SiteMark job (idempotent via external_id)
curl -X POST "https://<project>.supabase.co/functions/v1/api/jobs" \
  -H "Authorization: Bearer smk_..." \
  -H "Content-Type: application/json" \
  -d '{
    "external_id": "WO-2026-088",
    "date": "2026-12-25",
    "customer": "East Manufacturing",
    "site": "Plant 2 · Line 3",
    "job_number": "WO-2026-088",
    "equipment_id": "PUMP-01"
  }'
```

Jobs created this way automatically sync down to org technicians' phones on their next sync.

---

## 3. Microsoft Power Automate (Teams + SharePoint + Excel)

- **Teams**: Create a Teams Workflow ("Post to a channel when a webhook request is received"), paste its HTTPS URL into SiteMark with format **`Microsoft Teams`** (emits Adaptive Card v1.4), and click **Test**.
- **SharePoint + Excel**: Create a Power Automate HTTP Trigger, paste its URL into SiteMark with format **`SiteMark v1`**, click **Test** to auto-generate the JSON schema, then add **HTTP (GET `summary.pdf_url`) → SharePoint Create File** and **Excel Online (Business) → Add a row into a table**.

---

## 4. Verifying `X-SiteMark-Signature` (HMAC-SHA256)

Every SiteMark webhook includes:
- `X-SiteMark-Event`: e.g. `report.confirmed`
- `X-SiteMark-Event-Id`: unique ID for idempotency deduplication
- `X-SiteMark-Signature`: `t=<unix_seconds>,v1=<hex_hmac_sha256>`

### Node.js
```js
import crypto from 'node:crypto';

export function verifySiteMarkSignature(rawBody, header, secret) {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const ageSec = Math.abs(Date.now() / 1000 - Number(parts.t));
  if (!Number.isFinite(ageSec) || ageSec > 300) return false; // 5-min replay window
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${parts.t}.${rawBody}`)
    .digest('hex');
  return crypto.timingSafeEqual(Buffer.from(parts.v1, 'hex'), Buffer.from(expected, 'hex'));
}
```

### Python
```python
import hashlib, hmac, time

def verify_sitemark_signature(raw_body: str, header: str, secret: str) -> bool:
    parts = dict(item.split("=", 1) for item in header.split(","))
    if abs(time.time() - int(parts["t"])) > 300:
        return False
    expected = hmac.new(
        secret.encode(), f"{parts['t']}.{raw_body}".encode(), hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(parts["v1"], expected)
```
