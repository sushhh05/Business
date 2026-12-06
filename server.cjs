/**
 * Biroba Vegetable Suppliers — Google Sheets Sync Server
 * Runs locally on port 3001. Vite proxies /api/* here.
 */
const express = require('express');
const { google } = require('googleapis');
const path = require('path');

const app = express();
app.use(express.json({ limit: '5mb' }));

const SPREADSHEET_ID = process.env.SPREADSHEET_ID || '13IhVAiVcsjZAMVXZP5x95b96cM_ggD1qIlr0pD7Po-M';
const fs = require('fs');

const HEADER_BG  = { red: 0.22745098, green: 0.4117647,  blue: 0.22352941 };
const HEADER_FG  = { red: 1,          green: 1,          blue: 1          };
const DATA_FG    = { red: 0.09411765, green: 0.11372549, blue: 0.08627451 };
const DATA_BG    = { red: 1,          green: 1,          blue: 1          };
const ALT_ROW_BG = { red: 0.93,       green: 0.96,       blue: 0.93       };
const TITLE_BG   = { red: 0.1451,     green: 0.2784,     blue: 0.1451     };

const RESTAURANT_HEADERS = [
  'Invoice No.', 'Date',
  'Total (Rs.)', 'Tempo Hire (Rs.)', 'Grand Total (Rs.)',
  'Payment Status', 'Notes'
];
const LEDGER_SHEET = 'Daily Invoice Ledger';

async function getSheets() {
  let credentials;
  if (process.env.GOOGLE_SERVICE_ACCOUNT_KEY) {
    try {
      const raw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY.trim();
      credentials = raw.startsWith('{') ? JSON.parse(raw) : JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
    } catch (_) {}
  }

  const localKeyPath = path.join(__dirname, 'business-512417-60e93e3837ee.json');
  if (!credentials && fs.existsSync(localKeyPath)) {
    const auth = new google.auth.GoogleAuth({ keyFile: localKeyPath, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
    return google.sheets({ version: 'v4', auth });
  }

  if (credentials) {
    const auth = new google.auth.GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
    return google.sheets({ version: 'v4', auth });
  }

  throw new Error('Google Service Account key not found.');
}

function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}
function fmtMoney(n) {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.00$/, '');
}
function buildItemsSummary(rec, catalog) {
  if (!catalog || !rec.items) return '';
  return catalog.filter(v => {
    const it = rec.items[v.id];
    if (!it) return false;
    return (parseFloat(it.weight) > 0) || (parseFloat(it.amount) > 0);
  }).map(v => {
    const it = rec.items[v.id];
    let s = v.name;
    if (parseFloat(it.weight) > 0) s += `:${it.weight}${it.unit || (it.mode === 'per_100' ? 'pcs' : 'kg')}`;
    if (it.rate && it.mode !== 'lump_sum' && it.mode !== 'free') s += `@Rs.${it.rate}`;
    if (parseFloat(it.amount) > 0 && it.mode !== 'free') s += `=Rs.${fmtMoney(it.amount)}`;
    if (it.mode === 'free') s += '(FREE)';
    return s;
  }).join(' | ');
}
function computeSubtotal(rec, catalog) {
  let sub = 0;
  if (!rec.items || !catalog) return 0;
  catalog.forEach(v => { const a = parseFloat((rec.items[v.id] || {}).amount); if (!isNaN(a) && a > 0) sub += a; });
  return Math.round(sub * 100) / 100;
}

async function getSheetMeta(sheets) {
  const res = await sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID, includeGridData: false });
  const map = {};
  res.data.sheets.forEach(s => { map[s.properties.title] = s.properties.sheetId; });
  return map;
}

async function createRestaurantTab(sheets, name) {
  const addRes = await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SPREADSHEET_ID,
    requestBody: { requests: [{ addSheet: { properties: { title: name, tabColor: HEADER_BG, gridProperties: { rowCount: 500, columnCount: RESTAURANT_HEADERS.length } } } }] }
  });
  const sheetId = addRes.data.replies[0].addSheet.properties.sheetId;
  const fmtReqs = [
    { updateCells: { range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: RESTAURANT_HEADERS.length }, rows: [{ values: [{ userEnteredFormat: { backgroundColor: TITLE_BG, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE', textFormat: { foregroundColor: HEADER_FG, fontFamily: 'Montserrat', fontSize: 14, bold: true } }, userEnteredValue: { stringValue: 'BIROBA VEGETABLE SUPPLIERS — ' + name } }, ...Array(RESTAURANT_HEADERS.length - 1).fill({ userEnteredFormat: { backgroundColor: TITLE_BG } })] }], fields: 'userEnteredValue,userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,textFormat)' } },
    { mergeCells: { range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: RESTAURANT_HEADERS.length }, mergeType: 'MERGE_ALL' } },
    { updateCells: { range: { sheetId, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: RESTAURANT_HEADERS.length }, rows: [{ values: RESTAURANT_HEADERS.map(h => ({ userEnteredFormat: { backgroundColor: HEADER_BG, horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE', textFormat: { foregroundColor: HEADER_FG, fontFamily: 'Montserrat', fontSize: 11, bold: true } }, userEnteredValue: { stringValue: h } })) }], fields: 'userEnteredValue,userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,textFormat)' } },
    { updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: 2 } }, fields: 'gridProperties.frozenRowCount' } },
    ...[100, 110, 120, 120, 130, 140, 180].map((px, ci) => ({ updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: ci, endIndex: ci+1 }, properties: { pixelSize: px }, fields: 'pixelSize' } }))
  ];
  await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: fmtReqs } });
  console.log('  Created tab:', name);
  return sheetId;
}

async function findRowByInvoiceNo(sheets, sheetTitle, invoiceNo) {
  try {
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: `'${sheetTitle}'!A:A` });
    const vals = res.data.values || [];
    for (let i = 2; i < vals.length; i++) {
      if (vals[i] && vals[i][0] && String(vals[i][0]).trim() === String(invoiceNo).trim()) return i + 1;
    }
  } catch (_) {}
  return null;
}

async function writeInvoiceToRestaurantTab(sheets, tabName, rec, catalog) {
  const subtotal = computeSubtotal(rec, catalog);
  const tempo = parseFloat(rec.tempoHire) || 0;
  const grand = Math.round((subtotal + tempo) * 100) / 100;
  const notes = rec.billCategory === 'FRUITS' ? 'Fruits' : '';
  const rowValues = [String(rec.invoiceNo || ''), fmtDate(rec.date), fmtMoney(subtotal), tempo > 0 ? fmtMoney(tempo) : '', fmtMoney(grand), rec.paymentStatus || '', notes];

  const existingRow = await findRowByInvoiceNo(sheets, tabName, rec.invoiceNo);
  if (existingRow) {
    await sheets.spreadsheets.values.update({ spreadsheetId: SPREADSHEET_ID, range: `'${tabName}'!A${existingRow}`, valueInputOption: 'USER_ENTERED', requestBody: { values: [rowValues] } });
    console.log(`  Updated row ${existingRow} in "${tabName}" #${rec.invoiceNo}`);
    return { action: 'updated', row: existingRow };
  } else {
    const appendRes = await sheets.spreadsheets.values.append({ spreadsheetId: SPREADSHEET_ID, range: `'${tabName}'!A3`, valueInputOption: 'USER_ENTERED', insertDataOption: 'INSERT_ROWS', requestBody: { values: [rowValues] } });
    try {
      const match = (appendRes.data.updates.updatedRange || '').match(/!A(\d+)/);
      if (match) {
        const ri = parseInt(match[1], 10) - 1;
        const meta = await getSheetMeta(sheets);
        const sid = meta[tabName];
        if (sid !== undefined) {
          const bg = (ri % 2 === 0) ? DATA_BG : ALT_ROW_BG;
          await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: [{ repeatCell: { range: { sheetId: sid, startRowIndex: ri, endRowIndex: ri+1, startColumnIndex: 0, endColumnIndex: RESTAURANT_HEADERS.length }, cell: { userEnteredFormat: { backgroundColor: bg, verticalAlignment: 'MIDDLE', textFormat: { foregroundColor: DATA_FG, fontFamily: 'Roboto', fontSize: 10 } } }, fields: 'userEnteredFormat(backgroundColor,verticalAlignment,textFormat)' } }] } });
        }
      }
    } catch (e) { console.warn('Row fmt warn:', e.message); }
    console.log(`  Appended to "${tabName}" #${rec.invoiceNo}`);
    return { action: 'appended' };
  }
}

async function writeToLedger(sheets, rec, catalog) {
  const subtotal = computeSubtotal(rec, catalog);
  const tempo = parseFloat(rec.tempoHire) || 0;
  const grand = Math.round((subtotal + tempo) * 100) / 100;
  const itemCount = catalog.filter(v => { const it = rec.items && rec.items[v.id]; return it && (parseFloat(it.weight) > 0 || parseFloat(it.amount) > 0); }).length;
  const row = [String(rec.invoiceNo || ''), fmtDate(rec.date), rec.customerName || '', itemCount, fmtMoney(grand), rec.paymentStatus || ''];
  const existingRow = await findRowByInvoiceNo(sheets, LEDGER_SHEET, rec.invoiceNo);
  if (existingRow) {
    await sheets.spreadsheets.values.update({ spreadsheetId: SPREADSHEET_ID, range: `'${LEDGER_SHEET}'!A${existingRow}`, valueInputOption: 'USER_ENTERED', requestBody: { values: [row] } });
    console.log(`  Updated ledger row ${existingRow}`);
  } else {
    await sheets.spreadsheets.values.append({ spreadsheetId: SPREADSHEET_ID, range: `'${LEDGER_SHEET}'!A4`, valueInputOption: 'USER_ENTERED', insertDataOption: 'INSERT_ROWS', requestBody: { values: [row] } });
    console.log(`  Appended to ledger`);
  }
}

app.post('/api/save-invoice', async (req, res) => {
  const { rec, catalog } = req.body;
  if (!rec || !rec.customerName) return res.status(400).json({ ok: false, error: 'Missing rec or customerName' });
  console.log(`\nSyncing invoice #${rec.invoiceNo} for "${rec.customerName}"...`);
  try {
    const sheets = await getSheets();
    const meta = await getSheetMeta(sheets);
    const tabName = rec.customerName.trim().toUpperCase();
    if (meta[tabName] === undefined) { console.log('  Creating tab:', tabName); await createRestaurantTab(sheets, tabName); }
    const tabResult = await writeInvoiceToRestaurantTab(sheets, tabName, rec, catalog);
    await writeToLedger(sheets, rec, catalog);
    console.log('  Sync done!');
    res.json({ ok: true, tabResult });
  } catch (err) {
    console.error('  Sheets error:', err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/scan-chit', async (req, res) => {
  const { base64Data, mimeType = 'image/jpeg' } = req.body;
  if (!base64Data) {
    return res.status(400).json({ ok: false, error: 'Missing base64Data' });
  }

  let apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey && fs.existsSync('.env')) {
    const envContent = fs.readFileSync('.env', 'utf8');
    const match = envContent.match(/GEMINI_API_KEY=([^\r\n]+)/);
    if (match) apiKey = match[1].trim();
  }

  if (!apiKey) {
    return res.status(500).json({ ok: false, error: 'GEMINI_API_KEY not configured on server' });
  }

  const prompt = `You are an expert Indian wholesale vegetable and fruit market assistant at Byculla / Dadar Market, Mumbai.
Inspect this image of an order chit / handwritten paper note.
1. Detect any customer / hotel name mentioned.
2. Extract all vegetable/fruit items ordered with numeric quantity and unit (kg, bundle, pkt, 100 pcs, pcs).
Return strictly valid JSON:
{
  "customer": "HOTEL NAME IF FOUND",
  "rawText": "exact lines of text read from note separated by newlines",
  "items": [
    { "rawName": "kobi", "quantity": 4, "unit": "kg" }
  ]
}`;

  const models = ['gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash', 'gemini-3.8-flash'];
  for (const m of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType, data: base64Data } }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
        })
      });

      if (resp.status === 200) {
        const data = await resp.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        const clean = text.replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/i, '').trim();
        const parsed = JSON.parse(clean);
        return res.json({ ok: true, data: parsed, modelUsed: m });
      }
    } catch (e) {
      console.warn(`[server /api/scan-chit] Model ${m} error:`, e.message);
    }
  }

  res.status(500).json({ ok: false, error: 'Failed to extract items from image using Gemini Vision.' });
});

app.post('/api/parse-voice', async (req, res) => {
  const { base64Audio, mimeType, transcript, customerNames = [] } = req.body || {};
  if (!base64Audio && !transcript) {
    return res.status(400).json({ ok: false, error: 'Missing base64Audio or transcript' });
  }

  function readEnvVar(name) {
    let val = process.env[name];
    if (!val && fs.existsSync('.env')) {
      const envContent = fs.readFileSync('.env', 'utf8');
      const m = envContent.match(new RegExp(`${name}=([^\\r\\n]+)`));
      if (m) val = m[1].trim();
    }
    return val;
  }

  const groqKey = readEnvVar('GROQ_API_KEY');
  const geminiKey = readEnvVar('GEMINI_API_KEY');

  const prompt = `You are an expert Indian wholesale vegetable & fruit market billing assistant in Mumbai (Byculla / Dadar Market).
Extract the restaurant/customer name, tempo hire/delivery charge, and all ordered items (with quantity, unit, and rate if spoken) from the user's spoken order.
Known customers include: ${(customerNames || []).slice(0, 25).join(', ')}.
Rules:
- Support English, Hindi, Marathi, and Hinglish (e.g., kobi, bhendi, kanda, batata, tamatar, kotmir, palak, juddi, bundle, pkt, aadha=0.5, dedh=1.5, dhai=2.5).
- If quantity is spoken in grams (e.g. "500 gram", "500", "250gm"), keep quantity as 0.5 or 0.25 with unit "kg" (except Lemon/pieces).
- Only include "rate" if a rate/price per unit was explicitly spoken; otherwise leave rate as "".
Return strictly valid JSON:
{
  "transcript": "clean transcription of what was spoken",
  "customer": "MATCHED CUSTOMER NAME OR EMPTY STRING",
  "tempoHire": "",
  "items": [
    { "rawName": "kobi", "quantity": 4, "unit": "kg", "rate": "24" }
  ]
}`;

  if (groqKey) {
    try {
      let spokenText = transcript || '';
      if (base64Audio && !spokenText) {
        const ext = (mimeType || '').includes('mp4') ? 'm4a' : (mimeType || '').includes('ogg') ? 'ogg' : 'webm';
        const audioBuffer = Buffer.from(base64Audio, 'base64');
        const form = new FormData();
        form.append('file', new Blob([audioBuffer], { type: mimeType || 'audio/webm' }), `voice.${ext}`);
        form.append('model', 'whisper-large-v3-turbo');
        form.append('prompt', 'Mumbai vegetable and fruit market order: Kobi, Bhendi, Tomato, Palak, Kothimbir, Sai Darshan, Bhagat Tarachand, Surya, Tempo.');

        const whisperRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${groqKey}` },
          body: form
        });
        if (!whisperRes.ok) throw new Error(`Groq Whisper ${whisperRes.status}`);
        const wData = await whisperRes.json();
        spokenText = (wData.text || '').trim();
      }

      if (!spokenText) throw new Error('No speech detected');

      const groqModels = ['llama-3.1-8b-instant', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile'];
      for (const gm of groqModels) {
        const chatRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${groqKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: gm,
            temperature: 0.1,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: prompt },
              { role: 'user', content: `Spoken order: "${spokenText}"` }
            ]
          })
        });

        if (chatRes.ok) {
          const cData = await chatRes.json();
          const parsed = JSON.parse(cData.choices?.[0]?.message?.content || '{}');
          if (!parsed.transcript) parsed.transcript = spokenText;
          return res.json({ ok: true, data: parsed, provider: `groq (whisper-large-v3-turbo + ${gm})` });
        }
      }
      throw new Error('All Groq LLM models failed');
    } catch (e) {
      console.warn('[server /api/parse-voice] Groq failed, falling back to Gemini:', e.message);
    }
  }

  if (geminiKey) {
    const parts = [{ text: prompt }];
    if (base64Audio) {
      parts.push({ inlineData: { mimeType: mimeType || 'audio/webm', data: base64Audio } });
    } else {
      parts.push({ text: `Spoken order: "${transcript}"` });
    }

    const models = ['gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash'];
    for (const m of models) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
          })
        });
        if (resp.status === 200) {
          const data = await resp.json();
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
          const clean = text.replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/i, '').trim();
          const parsed = JSON.parse(clean);
          if (!parsed.transcript && transcript) parsed.transcript = transcript;
          return res.json({ ok: true, data: parsed, provider: `gemini (${m})` });
        }
      } catch (e) {
        console.warn(`[server /api/parse-voice] Model ${m} error:`, e.message);
      }
    }
  }

  res.status(500).json({ ok: false, error: 'Failed to parse voice order. Add GROQ_API_KEY or GEMINI_API_KEY to .env.' });
});

const SYNC_RECORDS_TAB = '_Sync_Records';
const SYNC_META_TAB = '_Sync_Meta';

async function ensureSyncTabs(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID, includeGridData: false });
  const existing = new Set((meta.data.sheets || []).map(s => s.properties.title));
  const requests = [];
  if (!existing.has(SYNC_RECORDS_TAB)) requests.push({ addSheet: { properties: { title: SYNC_RECORDS_TAB, hidden: true } } });
  if (!existing.has(SYNC_META_TAB)) requests.push({ addSheet: { properties: { title: SYNC_META_TAB, hidden: true } } });

  if (requests.length > 0) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests } });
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

async function upsertSyncRecord(sheets, rec) {
  await ensureSyncTabs(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: `'${SYNC_RECORDS_TAB}'!A:A` });
  const rows = res.data.values || [];
  let rowIndex = -1;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i] && rows[i][0] === rec.recordId) { rowIndex = i + 1; break; }
  }
  const ts = rec.updatedAt || Date.now();
  const values = [[rec.recordId, String(ts), JSON.stringify({ ...rec, updatedAt: ts })]];
  if (rowIndex > 0) {
    await sheets.spreadsheets.values.update({ spreadsheetId: SPREADSHEET_ID, range: `'${SYNC_RECORDS_TAB}'!A${rowIndex}:C${rowIndex}`, valueInputOption: 'RAW', requestBody: { values } });
  } else {
    await sheets.spreadsheets.values.append({ spreadsheetId: SPREADSHEET_ID, range: `'${SYNC_RECORDS_TAB}'!A2`, valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS', requestBody: { values } });
  }
}

async function upsertSyncMeta(sheets, key, value, updatedAt = Date.now()) {
  await ensureSyncTabs(sheets);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: `'${SYNC_META_TAB}'!A:A` });
  const rows = res.data.values || [];
  let rowIndex = -1;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i] && rows[i][0] === key) { rowIndex = i + 1; break; }
  }
  const values = [[key, String(updatedAt), JSON.stringify(value)]];
  if (rowIndex > 0) {
    await sheets.spreadsheets.values.update({ spreadsheetId: SPREADSHEET_ID, range: `'${SYNC_META_TAB}'!A${rowIndex}:C${rowIndex}`, valueInputOption: 'RAW', requestBody: { values } });
  } else {
    await sheets.spreadsheets.values.append({ spreadsheetId: SPREADSHEET_ID, range: `'${SYNC_META_TAB}'!A2`, valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS', requestBody: { values } });
  }
}

app.get('/api/sync-state', async (_, res) => {
  try {
    const sheets = await getSheets();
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
        if (payload.deleted) deletedIds.push({ recordId: row[0], updatedAt: Number(row[1]) || 0 });
        else if (payload.recordId) records.push({ ...payload, updatedAt: Number(row[1]) || payload.updatedAt || 0 });
      } catch (_) {}
    });
    const meta = {};
    (metaRes.data.values || []).forEach(row => {
      if (!row[0]) return;
      try { meta[row[0]] = { updatedAt: Number(row[1]) || 0, value: JSON.parse(row[2] || 'null') }; } catch (_) {}
    });
    res.json({ ok: true, records, deletedIds, catalog: meta.catalog || null, fruitCatalog: meta.fruitCatalog || null, customCustomers: meta.customCustomers || null, syncedAt: Date.now() });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/sync-state', async (req, res) => {
  try {
    const sheets = await getSheets();
    const { action, record, recordId, catalog, fruitCatalog, customCustomers, records } = req.body || {};
    if (action === 'UPSERT_RECORD' && record && record.recordId) {
      await upsertSyncRecord(sheets, record);
      return res.json({ ok: true });
    }
    if (action === 'DELETE_RECORD' && recordId) {
      await upsertSyncRecord(sheets, { recordId, deleted: true, updatedAt: Date.now() });
      return res.json({ ok: true });
    }
    if (action === 'SAVE_CATALOG') {
      const ts = Date.now();
      if (Array.isArray(catalog)) await upsertSyncMeta(sheets, 'catalog', catalog, ts);
      if (Array.isArray(fruitCatalog)) await upsertSyncMeta(sheets, 'fruitCatalog', fruitCatalog, ts);
      if (Array.isArray(customCustomers)) await upsertSyncMeta(sheets, 'customCustomers', customCustomers, ts);
      return res.json({ ok: true });
    }
    if (action === 'PUSH_ALL') {
      const ts = Date.now();
      if (Array.isArray(records)) {
        for (const rec of records) { if (rec && rec.recordId) await upsertSyncRecord(sheets, rec); }
      }
      if (Array.isArray(catalog)) await upsertSyncMeta(sheets, 'catalog', catalog, ts);
      if (Array.isArray(fruitCatalog)) await upsertSyncMeta(sheets, 'fruitCatalog', fruitCatalog, ts);
      if (Array.isArray(customCustomers)) await upsertSyncMeta(sheets, 'customCustomers', customCustomers, ts);
      return res.json({ ok: true });
    }
    res.status(400).json({ ok: false, error: 'Invalid sync action' });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/health', (_, res) => res.json({ ok: true, service: 'Biroba Sheets Sync' }));

app.listen(3001, () => {
  console.log('\nBiroba Sheets Sync Server running on http://localhost:3001\n');
});
