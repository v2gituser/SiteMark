/**
 * Supabase implementation of the SyncAdapter contract (Phase 1).
 * Tables / RLS / LWW RPCs live in supabase/migrations/0001_init.sql.
 */
import { getSupabase } from '../auth/authClient.js';

const PULL_PAGE = 500;

const COLUMNS = {
  jobs: ['id', 'org_id', 'date', 'customer', 'site', 'job_number', 'equipment', 'created', 'updated_at', 'deleted_at', 'device_id'],
  records: ['id', 'org_id', 'job_id', 'source_id', 'time', 'text', 'tags', 'gps', 'equipment_id', 'ai_status', 'ai_refined_text', 'media', 'updated_at', 'deleted_at', 'device_id'],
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
        // Fallback to standard upsert if RPC migration not yet applied
        const fallback = await sb.from(entity).upsert(cleaned, { onConflict: 'id' });
        if (fallback.error) throw fallback.error;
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

    async uploadReport(reportRow) {
      const sb = await getSupabase();
      const { data: userData } = await sb.auth.getUser();
      let pdfPath = reportRow.pdf_path || null;

      if (reportRow.pdf_blob && userData?.user?.id) {
        pdfPath = `${userData.user.id}/${reportRow.job_id}/v${reportRow.version || 1}.pdf`;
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

      const { error } = await sb.from('reports').insert({
        org_id: reportRow.org_id || null,
        job_id: reportRow.job_id,
        version: reportRow.version || 1,
        log: reportRow.log,
        confirmed_at: reportRow.confirmed_at,
        confirmed_by: reportRow.confirmed_by || '',
        pdf_path: pdfPath,
        pdf_sha256: reportRow.pdf_sha256 || null,
      });
      if (error && error.code !== '23505') {
        throw error;
      }
      return { pdf_path: pdfPath };
    },

    async pullRows(entity, cursor) {
      const sb = await getSupabase();
      let q = sb
        .from(entity)
        .select('*')
        .order('server_updated_at', { ascending: true })
        .limit(PULL_PAGE);
      if (cursor) q = q.gt('server_updated_at', cursor);
      const { data, error } = await q;
      if (error) throw error;
      return {
        rows: data,
        cursor: data.length ? data[data.length - 1].server_updated_at : cursor,
      };
    },
  };
}
