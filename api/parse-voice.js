import fs from 'fs';
import path from 'path';

function getEnvVar(name) {
  let val = process.env[name];
  if (!val) {
    try {
      const envPath = path.join(process.cwd(), '.env');
      if (fs.existsSync(envPath)) {
        const content = fs.readFileSync(envPath, 'utf8');
        const match = content.match(new RegExp(`${name}=([^\\r\\n]+)`));
        if (match) val = match[1].trim();
      }
    } catch (_) {}
  }
  return val;
}

function buildVoicePrompt(customerNames = []) {
  return `You are an expert Indian wholesale vegetable & fruit market billing assistant in Mumbai (Byculla / Dadar Market).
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
}

async function parseWithGroq({ base64Audio, mimeType, transcript, customerNames, groqKey }) {
  let spokenText = transcript || '';

  // 1. Transcribe audio with Groq Whisper if audio is provided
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

    if (!whisperRes.ok) {
      const errTxt = await whisperRes.text();
      throw new Error(`Groq Whisper error ${whisperRes.status}: ${errTxt}`);
    }
    const whisperData = await whisperRes.json();
    spokenText = (whisperData.text || '').trim();
  }

  if (!spokenText) {
    throw new Error('No speech detected in audio');
  }

  // 2. Structure transcript with Groq LLM (try active free-tier models in order)
  const groqModels = ['llama-3.1-8b-instant', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile'];
  for (const gm of groqModels) {
    try {
      const chatRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: gm,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: buildVoicePrompt(customerNames) },
            { role: 'user', content: `Spoken order: "${spokenText}"` }
          ]
        })
      });

      if (chatRes.ok) {
        const chatData = await chatRes.json();
        const content = chatData.choices?.[0]?.message?.content || '{}';
        const parsed = JSON.parse(content);
        if (!parsed.transcript) parsed.transcript = spokenText;
        return { data: parsed, provider: `groq (whisper-large-v3-turbo + ${gm})` };
      }
    } catch (_) {}
  }

  throw new Error('All Groq LLM models failed');
}

async function parseWithGemini({ base64Audio, mimeType, transcript, customerNames, geminiKey }) {
  const prompt = buildVoicePrompt(customerNames);
  const parts = [{ text: prompt }];
  if (base64Audio) {
    parts.push({ inlineData: { mimeType: mimeType || 'audio/webm', data: base64Audio } });
  } else if (transcript) {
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
        return { data: parsed, provider: `gemini (${m})` };
      }
    } catch (_) {}
  }

  throw new Error('Gemini voice parsing failed');
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });

  const { base64Audio, mimeType, transcript, customerNames = [] } = req.body || {};
  if (!base64Audio && !transcript) {
    return res.status(400).json({ ok: false, error: 'Missing base64Audio or transcript' });
  }

  const groqKey = getEnvVar('GROQ_API_KEY');
  const geminiKey = getEnvVar('GEMINI_API_KEY');

  if (groqKey) {
    try {
      const out = await parseWithGroq({ base64Audio, mimeType, transcript, customerNames, groqKey });
      return res.status(200).json({ ok: true, ...out });
    } catch (err) {
      console.warn('[/api/parse-voice] Groq failed, trying Gemini fallback:', err.message);
    }
  }

  if (geminiKey) {
    try {
      const out = await parseWithGemini({ base64Audio, mimeType, transcript, customerNames, geminiKey });
      return res.status(200).json({ ok: true, ...out });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  }

  return res.status(500).json({ ok: false, error: 'Neither GROQ_API_KEY nor GEMINI_API_KEY is configured on server.' });
}
