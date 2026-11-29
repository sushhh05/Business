/**
 * Biroba Vegetable Suppliers — Live Voice Billing Parser
 *
 * Parses spoken English / Hindi / Marathi / Hinglish order phrases directly into
 * restaurant selection, tempo hire, quantities, units, and rates.
 */
import {
  matchItemToCatalog,
  matchCustomerToPredefined,
  resolveItemUnit,
  normalizeQtyAndUnit,
  normalizeString
} from './fuzzyMatcher';

const SPOKEN_NUMBER_WORDS = {
  aadha: '0.5',
  adha: '0.5',
  half: '0.5',
  paav: '0.25',
  pav: '0.25',
  quarter: '0.25',
  dedh: '1.5',
  dhai: '2.5',
  sava: '1.25',
  ek: '1',
  one: '1',
  do: '2',
  two: '2',
  teen: '3',
  three: '3',
  char: '4',
  chaar: '4',
  four: '4',
  paanch: '5',
  panch: '5',
  five: '5',
  chhe: '6',
  chhah: '6',
  six: '6',
  saat: '7',
  seven: '7',
  aath: '8',
  eight: '8',
  nau: '9',
  nine: '9',
  das: '10',
  ten: '10',
  pandrah: '15',
  bees: '20',
  pachis: '25',
  tees: '30',
  chalis: '40',
  pachas: '50'
};

function replaceSpokenNumbers(text) {
  let out = text;
  Object.entries(SPOKEN_NUMBER_WORDS).forEach(([word, num]) => {
    const re = new RegExp(`\\b${word}\\b`, 'gi');
    out = out.replace(re, num);
  });
  return out;
}

/**
 * Parse a spoken transcript locally (0 tokens) into:
 * { customer, tempoHire, command, items: [{ matchedItem, quantity, unit, rate }] }
 */
export function parseVoiceTranscript(transcript, catalog = [], customers = []) {
  if (!transcript || typeof transcript !== 'string') {
    return { customer: null, tempoHire: null, command: null, items: [] };
  }

  const lowerFull = normalizeString(transcript);

  // Check quick voice commands
  if (/^(clear all|new bill|naya bill|reset bill)$/i.test(lowerFull)) {
    return { customer: null, tempoHire: null, command: 'CLEAR_ALL', items: [] };
  }
  if (/^(preview|show preview|invoice preview|show invoice)$/i.test(lowerFull)) {
    return { customer: null, tempoHire: null, command: 'PREVIEW', items: [] };
  }

  // Split by commas, newlines, semicolons, or spoken separators ("and", "aur", "ani", "next")
  const rawClauses = transcript
    .split(/[\r\n,;]+|\b(?:and|aur|ani|next|phir)\b/i)
    .map(c => c.trim())
    .filter(Boolean);

  let detectedCustomer = null;
  let detectedTempo = null;
  const items = [];

  for (const rawClause of rawClauses) {
    const clause = replaceSpokenNumbers(rawClause).trim();
    if (!clause) continue;

    // 1. Check Tempo Hire / Delivery
    const tempoMatch = clause.match(/(?:tempo|tempo hire|delivery|bhada|gaadi)\s*(?:rs\.?|rupees|rupaye)?\s*(\d+(?:\.\d+)?)/i);
    if (tempoMatch) {
      detectedTempo = tempoMatch[1];
      continue;
    }

    // 2. Check if clause is a customer/hotel name (only if no quantity number or explicitly prefixed)
    const custPrefixMatch = clause.match(/^(?:hotel|restaurant|customer|party|bill to|for)\s+(.+)$/i);
    if (custPrefixMatch) {
      const matchedCust = matchCustomerToPredefined(custPrefixMatch[1], customers);
      if (matchedCust) {
        detectedCustomer = matchedCust;
        continue;
      }
    }

    const hasDigits = /\d/.test(clause);
    if (!hasDigits) {
      const matchedCust = matchCustomerToPredefined(clause, customers);
      if (matchedCust) {
        detectedCustomer = matchedCust;
        continue;
      }
    }

    // 3. Extract rate if explicitly spoken ("24 rate", "rate 24", "@ 24", "24 rs", "24 rupaye", "bhav 24")
    let extractedRate = '';
    let workLine = clause;

    const ratePattern1 = workLine.match(/(?:rate|bhav|@|at)\s*(?:rs\.?|rupees|rupaye)?\s*(\d+(?:\.\d+)?)/i);
    const ratePattern2 = workLine.match(/(\d+(?:\.\d+)?)\s*(?:rate|rupaye|rupees|rs\.?|ka bhav)\b/i);

    if (ratePattern1) {
      extractedRate = ratePattern1[1];
      workLine = workLine.replace(ratePattern1[0], ' ').trim();
    } else if (ratePattern2) {
      extractedRate = ratePattern2[1];
      workLine = workLine.replace(ratePattern2[0], ' ').trim();
    }

    // 4. Parse "<Name> <Qty> <Unit> [<TrailingRate>]" or "<Qty> <Unit> <Name>"
    let rawName = '';
    let rawQty = '1';
    let rawUnit = '';

    const matchNameFirst = workLine.match(/^([a-zA-Z\u0900-\u097F\s\/\(\)]+?)\s+(\d+(?:\.\d+)?)\s*([a-zA-Z\u0900-\u097F]+)?(?:\s+(\d+(?:\.\d+)?))?$/);
    const matchQtyFirst = workLine.match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z\u0900-\u097F]+)?\s+([a-zA-Z\u0900-\u097F\s\/\(\)]+?)(?:\s+(\d+(?:\.\d+)?))?$/);

    if (matchNameFirst) {
      rawName = matchNameFirst[1].trim();
      rawQty = matchNameFirst[2].trim();
      rawUnit = (matchNameFirst[3] || '').trim();
      if (!extractedRate && matchNameFirst[4]) {
        extractedRate = matchNameFirst[4].trim();
      }
    } else if (matchQtyFirst) {
      rawQty = matchQtyFirst[1].trim();
      rawUnit = (matchQtyFirst[2] || '').trim();
      rawName = matchQtyFirst[3].trim();
      if (!extractedRate && matchQtyFirst[4]) {
        extractedRate = matchQtyFirst[4].trim();
      }
    } else {
      const numMatch = workLine.match(/\b(\d+(?:\.\d+)?)\b/);
      if (numMatch) {
        rawQty = numMatch[1];
        rawName = workLine.replace(numMatch[0], ' ').trim();
      } else {
        rawName = workLine.trim();
      }
    }

    if (rawName) {
      const { matchedItem, score, confidence } = matchItemToCatalog(rawName, catalog);
      if (matchedItem && score >= 45) {
        const resolvedUnit = resolveItemUnit(matchedItem, rawUnit);
        const normalized = normalizeQtyAndUnit(rawQty, rawUnit, resolvedUnit, matchedItem);
        items.push({
          matchedItem,
          rawName,
          quantity: normalized.quantity,
          unit: normalized.unit,
          rate: extractedRate,
          score,
          confidence
        });
      }
    }
  }

  return {
    customer: detectedCustomer,
    tempoHire: detectedTempo,
    command: null,
    items
  };
}

/**
 * Send recorded audio or transcript to /api/parse-voice (Groq Whisper + Llama 3.3 / Gemini fallback)
 */
export async function parseVoiceWithAI({ base64Audio, mimeType, transcript, catalog = [], customers = [] }) {
  const response = await fetch('/api/parse-voice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      base64Audio,
      mimeType,
      transcript,
      catalogNames: catalog.map(c => ({ id: c.id, name: c.name, unit: c.unit, category: c.category })),
      customerNames: customers
    })
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(err.error || 'Voice AI parsing failed');
  }

  const result = await response.json();
  if (!result.ok || !result.data) {
    throw new Error(result.error || 'Empty voice response');
  }

  const data = result.data;
  const matchedCustomer = data.customer ? matchCustomerToPredefined(data.customer, customers) : null;

  const mappedItems = (data.items || []).map(it => {
    const { matchedItem, score, confidence } = matchItemToCatalog(it.rawName || it.name || '', catalog);
    if (!matchedItem) return null;
    const resolvedUnit = resolveItemUnit(matchedItem, it.unit || '');
    const normalized = normalizeQtyAndUnit(it.quantity || '1', it.unit || '', resolvedUnit, matchedItem);
    return {
      matchedItem,
      rawName: it.rawName || it.name || '',
      quantity: normalized.quantity,
      unit: normalized.unit,
      rate: it.rate !== undefined && it.rate !== null && String(it.rate).trim() !== '' ? String(it.rate) : '',
      score,
      confidence
    };
  }).filter(Boolean);

  return {
    transcript: data.transcript || transcript || '',
    customer: matchedCustomer,
    tempoHire: data.tempoHire !== undefined && data.tempoHire !== null && String(data.tempoHire).trim() !== '' ? String(data.tempoHire) : null,
    items: mappedItems,
    provider: result.provider || 'ai'
  };
}
