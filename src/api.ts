import express from 'express';
import { claimCode, confirmCode, releaseCode, listAvailableCodes, extractCode, pool } from './db';

const app = express();
app.use(express.json());

const API_PORT = parseInt(process.env.API_PORT || '3002');

// GET /api/code/claim — забрать код (блокирует на 30 сек)
// Query: ?category=code_bind&worker=thread-1
// Код блокируется за потоком. Если не confirm/release за 30 сек — автоосвобождается.
app.get('/api/code/claim', async (req, res) => {
  try {
    const category = (req.query.category as string) || 'code_bind';
    const worker = (req.query.worker as string) || undefined;
    const phone = (req.query.phone as string) || undefined;
    const row = await claimCode(category, worker, phone);

    if (!row) {
      return res.json({ ok: false, message: 'No available codes' });
    }

    res.json({
      ok: true,
      id: row.id,
      code: extractCode(row.content),
      phone: row.phone,
      content: row.content,
      card_last_four: row.card_last_four,
      amount: row.amount,
      sms_date: row.sms_date,
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/code/confirm/:id — код подошёл, использован навсегда
app.post('/api/code/confirm/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    await confirmCode(id);
    res.json({ ok: true, message: `Code #${id} confirmed as used` });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// POST /api/code/release/:id — код не подошёл, вернуть в пул
// Обязательно передать phone (body или query) — чтобы записать в who_tried
app.post('/api/code/release/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const phone = req.body?.phone || (req.query.phone as string);
    if (!phone) {
      return res.status(400).json({ ok: false, error: 'phone is required' });
    }
    await releaseCode(id, phone);
    res.json({ ok: true, message: `Code #${id} released back to pool` });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/code/wait — ждать код (long polling)
// Query: ?category=code_bind&timeout=60&worker=thread-1
// Если кода сейчас нет — ждёт до timeout секунд пока придёт новый.
app.get('/api/code/wait', async (req, res) => {
  try {
    const category = (req.query.category as string) || 'code_bind';
    const worker = (req.query.worker as string) || undefined;
    const phone = (req.query.phone as string) || undefined;
    const timeout = Math.min(parseInt(req.query.timeout as string) || 60, 120);
    const started = Date.now();

    while (Date.now() - started < timeout * 1000) {
      const row = await claimCode(category, worker, phone);
      if (row) {
        return res.json({
          ok: true,
          id: row.id,
          code: extractCode(row.content),
          phone: row.phone,
          content: row.content,
          card_last_four: row.card_last_four,
          amount: row.amount,
          sms_date: row.sms_date,
        });
      }
      await new Promise(r => setTimeout(r, 2000));
    }

    res.json({ ok: false, message: 'Timeout: no code received' });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/code/list — список доступных кодов (не claim-ит)
app.get('/api/code/list', async (req, res) => {
  try {
    const category = (req.query.category as string) || 'code_bind';
    const rows = await listAvailableCodes(category);

    res.json({
      ok: true,
      count: rows.length,
      codes: rows.map(r => ({
        id: r.id,
        code: extractCode(r.content),
        phone: r.phone,
        content: r.content,
        card_last_four: r.card_last_four,
        amount: r.amount,
        sms_date: r.sms_date,
        claimed: !!r.claimed_at,
        claimed_by: r.claimed_by,
      })),
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// GET /api/stats
app.get('/api/stats', async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT
        category,
        count(*) as total,
        count(*) FILTER (WHERE used = true) as used,
        count(*) FILTER (WHERE used = false AND claimed_at IS NOT NULL) as claimed,
        count(*) FILTER (WHERE used = false AND claimed_at IS NULL) as free
      FROM sms_messages
      GROUP BY category
      ORDER BY total DESC
    `);
    res.json({ ok: true, stats: r.rows });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

export function startApi() {
  app.listen(API_PORT, () => {
    console.log(`[API] Listening on port ${API_PORT}`);
  });
}
