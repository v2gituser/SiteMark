/**
 * Supabase implementation of the SyncAdapter contract (Phase 1).
 * Tables / RLS / LWW RPCs live in supabase/migrations/0001_init.sql.
 */
import { getSupabase } from '../auth/authClient.js';

const PULL_PAGE = 500;

const COLUMNS = {
  jobs: ['id', 'org_id', 'assigned_to', 'external_id', 'date', 'customer', 'site', 'job_number', 'equipment', 'created', 'updated_at', 'deleted_at', 'device_id'],
  records: ['id', 'org_id', 'job_id', 'source_id', 'external_id', 'time', 'text', 'tags', 'gps', 'equipment_id', 'ai_status', 'ai_refined_text', 'media', 'updated_at', 'deleted_at', 'device_id'],
};

function pick(row, cols) {
  const out = {};
  for (const c of cols) if (row[c] !== undefined) out[c] = row[c];
  return out;
}

export function createSupabaseAdapter() {
  return {
    async isReady() {
      if (!navigator.onLine) return false;
      const sb = await getSupabase();
      if (!sb) return false;
      const { data } = await sb.auth.getSession();
      return Boolean(data.session);
    },

    async pushRows(entity, rows) {
      const sb = await getSupabase();
      const cols = COLUMNS[entity];
      if (!cols) throw new Error(`pushRows: unsupported entity ${entity}`);
      const cleaned = rows.map((r) => pick(r, cols));
      const rpcName = entity === 'jobs' ? 'sync_upsert_jobs' : 'sync_upsert_records';
      const { error } = await sb.rpc(rpcName, { p_rows: cleaned });
      if (error) {
        // Never fall back to unconditional upsert — it would silently defeat LWW conflict resolution.
        throw error;
      }
    },

    async uploadMedia(mediaRow, blob) {
      const sb = await getSupabase();
      const { data: userData } = await sb.auth.getUser();
      const ext = (blob.type.split('/')[1] || 'bin').replace('jpeg', 'jpg');
      const path = `${userData.user.id}/${mediaRow.record_id}/${mediaRow.id}.${ext}`;
      const { error } = await sb.storage
        .from('media')
        .upload(path, blob, { contentType: blob.type, upsert: true });
      if (error) throw error;
      return path;
    },

    async downloadMedia(remotePath) {
      const sb = await getSupabase();
      const { data, error } = await sb.storage.from('media').download(remotePath);
      if (error) throw error;
      return data;
    },

    async deleteMedia(remotePath) {
      const sb = await getSupabase();
      const { error } = await sb.storage.from('media').remove([remotePath]);
      if (error && !String(error.message || '').toLowerCase().includes('not found')) {
        throw error;
      }
    },

    async uploadReport(reportRow) {
      const sb = await getSupabase();
      const { data: userData } = await sb.auth.getUser();
      let pdfPath = reportRow.pdf_path || null;

      if (reportRow.pdf_blob && userData?.user?.id) {
        // Use unique reportRow.id so concurrent device confirmations never overwrite each other
        pdfPath = `${userData.user.id}/${reportRow.job_id}/${reportRow.id}.pdf`;
        const { error: uploadErr } = await sb.storage
          .from('reports')
          .upload(pdfPath, reportRow.pdf_blob, {
            contentType: 'application/pdf',
            upsert: false,
          });
        if (uploadErr && !String(uploadErr.message || '').toLowerCase().includes('already exists')) {
          throw uploadErr;
        }
      }

      const { data, error } = await sb.rpc('create_confirmed_report', {
        p_org_id: reportRow.org_id || null,
        p_job_id: reportRow.job_id,
        p_log: reportRow.log,
        p_confirmed_at: reportRow.confirmed_at,
        p_confirmed_by: reportRow.confirmed_by || '',
        p_pdf_path: pdfPath,
        p_pdf_sha256: reportRow.pdf_sha256 || null,
      });
      if (error) {
        throw error;
      }
      return { pdf_path: pdfPath, version: data?.version ?? reportRow.version };
    },

    async pullRows(entity, cursor) {
      const sb = await getSupabase();
      let q = sb
        .from(entity)
        .select('*')
        .order('server_updated_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(PULL_PAGE);
      if (cursor && typeof cursor === 'object' && cursor.ts && cursor.id) {
        q = q.or(
          `server_updated_at.gt.${cursor.ts},and(server_updated_at.eq.${cursor.ts},id.gt.${cursor.id})`
        );
      } else if (typeof cursor === 'string' && cursor) {
        q = q.gt('server_updated_at', cursor);
      }
      const { data, error } = await q;
      if (error) throw error;
      const last = data.length ? data[data.length - 1] : null;
      return {
        rows: data,
        cursor: last ? { ts: last.server_updated_at, id: last.id } : cursor,
      };
    },
  };
}
