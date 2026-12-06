import { google } from 'googleapis';
import path from 'path';
import fs from 'fs';

const SPREADSHEET_ID = process.env.SPREADSHEET_ID || '13IhVAiVcsjZAMVXZP5x95b96cM_ggD1qIlr0pD7Po-M';
const SYNC_RECORDS_TAB = '_Sync_Records';
const SYNC_META_TAB = '_Sync_Meta';

async function getSheets() {
  let credentials;
  if (process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    try {
      const raw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY.trim();
      credentials = raw.startsWith('{') ? JSON.parse(raw) : JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
    } catch (_) {}
  }

  if (!credentials && process.env.GOOGLE_CLIENT_EMAIL && process.env.GOOGLE_PRIVATE_KEY) {
    credentials = {
      client_email: process.env.GOOGLE_CLIENT_EMAIL,
      private_key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n')
    };
  }

  const localKeyPath = path.join(process.cwd(), 'business-512417-60e93e3837ee.json');
  if (!credentials && fs.existsSync(localKeyPath)) {
    const auth = new google.auth.GoogleAuth({
      keyFile: localKeyPath,
      scopes: ['https://www.googleapis.com/auth/spreadsheets']
    });
    return google.sheets({ version: 'v4', auth });
  }

  if (!credentials) {
    throw new Error('Google Service Account credentials not found.');
  }

  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/spreadsheets']
  });
  return google.sheets({ version: 'v4', auth });
}

async function ensureSyncTabs(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID, includeGridData: false });
  const existing = new Set((meta.data.sheets || []).map(s => s.properties.title));
  const requests = [];

  if (!existing.has(SYNC_RECORDS_TAB)) {
    requests.push({ addSheet: { properties: { title: SYNC_RECORDS_TAB, hidden: true } } });
  }
  if (!existing.has(SYNC_META_TAB)) {
    requests.push({ addSheet: { properties: { title: SYNC_META_TAB, hidden: true } } });
  }

  if (requests.length > 0) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      requestBody: { requests }
    });
    if (!existing.has(SYNC_RECORDS_TAB)) {
      await sheets.spreadsheets.values.update({
        spreadsheetId: SPREADSHEET_ID,
        range: `'${SYNC_RECORDS_TAB}'!A1:C1`,
        valueInputOption: 'RAW',
        requestBody: { values: [['recordId', 'updatedAt', 'jsonPayload']] }
      });
    }
    if (!existing.has(SYNC_META_TAB)) {
      await sheets.spreadsheets.values.update({
        spreadsheetId: SPREADSHEET_ID,
        range: `'${SYNC_META_TAB}'!A1:C1`,
        valueInputOption: 'RAW',
        requestBody: { values: [['key', 'updatedAt', 'jsonPayload']] }
      });
    }
  }
}

async function readAllSyncData(sheets) {
  await ensureSyncTabs(sheets);

  const [recRes, metaRes] = await Promise.all([
    sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: `'${SYNC_RECORDS_TAB}'!A2:C` }),
    sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: `'${SYNC_META_TAB}'!A2:C` })
  ]);

  const records = [];
  const deletedIds = [];
  (recRes.data.values || []).forEach(row => {
    try {
      const payload = JSON.parse(row[2] || '{}');
      if (payload.deleted) {
        deletedIds.push({ recordId: row[0], updatedAt: Number(row[1]) || 0 });
      } else if (payload.recordId) {
        records.push({ ...payload, updatedAt: Number(row[1]) || payload.updatedAt || 0 });
      }
    } catch (_) {}
  });

  const meta = {};
  (metaRes.data.values || []).forEach(row => {
    const key = row[0];
    if (!key) return;
    try {
      meta[key] = {
        updatedAt: Number(row[1]) || 0,
        value: JSON.parse(row[2] || 'null')
      };
    } catch (_) {}
  });

  return {
    records,
    deletedIds,
    catalog: meta.catalog || null,
    fruitCatalog: meta.fruitCatalog || null,
    customCustomers: meta.customCustomers || null
  };
}

async function upsertRecordRow(sheets, rec) {
  await ensureSyncTabs(sheets);
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `'${SYNC_RECORDS_TAB}'!A:A`
  });
  const rows = res.data.values || [];
  let rowIndex = -1;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i] && rows[i][0] === rec.recordId) {
      rowIndex = i + 1;
      break;
    }
  }

  const ts = rec.updatedAt || Date.now();
  const values = [[rec.recordId, String(ts), JSON.stringify({ ...rec, updatedAt: ts })]];

  if (rowIndex > 0) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${SYNC_RECORDS_TAB}'!A${rowIndex}:C${rowIndex}`,
      valueInputOption: 'RAW',
      requestBody: { values }
    });
  } else {
    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${SYNC_RECORDS_TAB}'!A2`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values }
    });
  }
}

async function upsertMetaKey(sheets, key, value, updatedAt = Date.now()) {
  await ensureSyncTabs(sheets);
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `'${SYNC_META_TAB}'!A:A`
  });
  const rows = res.data.values || [];
  let rowIndex = -1;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i] && rows[i][0] === key) {
      rowIndex = i + 1;
      break;
    }
  }

  const values = [[key, String(updatedAt), JSON.stringify(value)]];
  if (rowIndex > 0) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${SYNC_META_TAB}'!A${rowIndex}:C${rowIndex}`,
      valueInputOption: 'RAW',
      requestBody: { values }
    });
  } else {
    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${SYNC_META_TAB}'!A2`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values }
    });
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const sheets = await getSheets();

    if (req.method === 'GET') {
      const state = await readAllSyncData(sheets);
      return res.status(200).json({ ok: true, ...state, syncedAt: Date.now() });
    }

    if (req.method === 'POST') {
      const { action, record, recordId, catalog, fruitCatalog, customCustomers, records } = req.body || {};

      if (action === 'UPSERT_RECORD' && record && record.recordId) {
        await upsertRecordRow(sheets, record);
        return res.status(200).json({ ok: true });
      }

      if (action === 'DELETE_RECORD' && recordId) {
        await upsertRecordRow(sheets, { recordId, deleted: true, updatedAt: Date.now() });
        return res.status(200).json({ ok: true });
      }

      if (action === 'SAVE_CATALOG') {
        const ts = Date.now();
        if (Array.isArray(catalog)) await upsertMetaKey(sheets, 'catalog', catalog, ts);
        if (Array.isArray(fruitCatalog)) await upsertMetaKey(sheets, 'fruitCatalog', fruitCatalog, ts);
        if (Array.isArray(customCustomers)) await upsertMetaKey(sheets, 'customCustomers', customCustomers, ts);
        return res.status(200).json({ ok: true });
      }

      if (action === 'PUSH_ALL') {
        const ts = Date.now();
        if (Array.isArray(records)) {
          for (const rec of records) {
            if (rec && rec.recordId) await upsertRecordRow(sheets, rec);
          }
        }
        if (Array.isArray(catalog)) await upsertMetaKey(sheets, 'catalog', catalog, ts);
        if (Array.isArray(fruitCatalog)) await upsertMetaKey(sheets, 'fruitCatalog', fruitCatalog, ts);
        if (Array.isArray(customCustomers)) await upsertMetaKey(sheets, 'customCustomers', customCustomers, ts);
        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ ok: false, error: 'Invalid sync action' });
    }

    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  } catch (err) {
    console.error('[/api/sync-state] Error:', err.message);
    return res.status(500).json({ ok: false, error: err.message });
  }
}
