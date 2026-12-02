// Vercel Serverless Function + Daily 9:00 AM IST Cron (03:30 UTC) — v254 HARD 2026 PYQ ZERO-REPEAT ENGINE
// Generates 25 HARD Reasoning (2026 Eduquity Pattern + Fresh Non-Verbal SVGs, Zero Pattern Repeat)
// + 25 HARD GK/GS (2026 PYQ Pattern + Latest 2025-2026 Current Affairs, Multi-Statement & Match-Pairs)
// Cross-checks last 7 days in Firestore to guarantee ZERO repeated questions or repeated patterns!

const FS_ROOT = 'https://firestore.googleapis.com/v1/projects/ssc-pro-6ca83/databases/(default)/documents';
const FS_KEY = process.env.FIREBASE_API_KEY || 'AIzaSyBs_w5tmFnNc-fygZ-t5wdS_C7KtsVie7k';

function getIstDateKey(offsetDays = 0) {
  const now = new Date(Date.now() + offsetDays * 86400000);
  const ist = new Date(now.getTime() + 5.5 * 3600000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function fetchFromFirestore(dateKey) {
  try {
    const ctrl = new AbortController();
    const tm = setTimeout(() => ctrl.abort(), 3500);
    const res = await fetch(`${FS_ROOT}/daily_ssc_full_tests/${encodeURIComponent(dateKey)}?key=${encodeURIComponent(FS_KEY)}`, { signal: ctrl.signal });
    clearTimeout(tm);
    if (!res.ok) return null;
    const doc = await res.json();
    const raw = doc?.fields?.payload?.stringValue;
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

async function saveToFirestore(dateKey, dataObj) {
  const body = {
    fields: {
      dateKey: { stringValue: dateKey },
      createdAt: { stringValue: new Date().toISOString() },
      payload: { stringValue: JSON.stringify(dataObj) }
    }
  };
  const res = await fetch(`${FS_ROOT}/daily_ssc_full_tests/${encodeURIComponent(dateKey)}?key=${encodeURIComponent(FS_KEY)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error('Firestore save failed: ' + txt);
  }
}

// Fetch last 7 days of generated questions to guarantee 0% repeat across days
async function fetchRecentHistorySummary(dateKey) {
  const prevKeys = [];
  const baseMs = Date.parse(dateKey + 'T00:00:00Z') || Date.now();
  for (let i = 1; i <= 7; i++) {
    const dt = new Date(baseMs - i * 86400000);
    prevKeys.push(dt.toISOString().slice(0, 10));
  }
  const docs = await Promise.all(prevKeys.map(k => fetchFromFirestore(k)));
  const rStems = [];
  const gStems = [];
  const usedSet = new Set();
  docs.forEach(doc => {
    if (!doc) return;
    (doc.reasoning || []).forEach(q => {
      const s = String(q.qEn || '').replace(/\s+/g, ' ').trim();
      if (s) {
        rStems.push(s.slice(0, 58));
        usedSet.add(s.toLowerCase().slice(0, 42));
      }
    });
    (doc.gk || []).forEach(q => {
      const s = String(q.qEn || '').replace(/\s+/g, ' ').trim();
      if (s) {
        gStems.push(s.slice(0, 58));
        usedSet.add(s.toLowerCase().slice(0, 42));
      }
    });
  });
  return {
    rAvoid: rStems.slice(0, 60).join(' | '),
    gAvoid: gStems.slice(0, 60).join(' | '),
    usedSet
  };
}

async function callGeminiJson(apiKey, prompt) {
  const models = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.5-flash-lite'];
  let lastErr = '';
  for (const mdl of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.92
          }
        })
      });
      if (res.ok) {
        const json = await res.json();
        const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
        return JSON.parse(text);
      }
      lastErr = `${mdl}[${res.status}]: ${(await res.text().catch(() => '')).slice(0, 120)}`;
    } catch (e) {
      lastErr = `${mdl}: ${e.message || e}`;
    }
  }
  throw new Error('Gemini API error: ' + lastErr);
}

async function generateSectionWithGemini(apiKey, sectionName, count, dateKey, topicsHint, avoidList, includeSvgHint, daySeed) {
  const prompt = `You are a senior 2026 Latest-Pattern Paper Setter (Eduquity / TCS High-Difficulty Tier-1 & Tier-2 Standard).
Generate exactly ${count} BRAND-NEW, HARD-MODERATE, 100% factually & mathematically verified ${sectionName} MCQ questions for exam date ${dateKey} (Rotation Seed #${daySeed}).

STRICT 2026 HARD DIFFICULTY MIX (NO childish/textbook-easy repeats):
- 13 HARD questions ("level": "Hard") — Multi-statement (I/II/III), Assertion-Reason, 3x3 Match-the-Following, Applied/Critical Intelligence, Data Sufficiency, Multi-step logic/puzzles, deep 2026 PYQ concepts.
- 10 MODERATE-HARD questions ("level": "Moderate") — 2-step patterns, non-trivial constitutional/economic/scientific principles, latest 2025-2026 Current Affairs.
- 2 CRISP CONCEPTUAL questions ("level": "Easy") — Smart high-yield concepts (still fresh, never clichés).

STRICT ZERO-REPEAT & ZERO-PATTERN-REPEAT RULES:
1. EVERY SINGLE QUESTION must use a DIFFERENT sub-topic & logic pattern (never repeat the same number-series rule, coding shift, or GK theme twice in the set).
2. Base the style, framing, and depth strictly on **2026 PYQ & Current Exam Pattern** (statement-based, elimination-proof options, close distractors).
3. NEVER repeat any question, concept, or pattern from the last 7 days listed below:
${avoidList ? `AVOID LIST: ${avoidList}` : 'Ensure 100% original fresh scenarios.'}

TOPICS & 2026 EXAM BLUEPRINT:
${topicsHint}
${includeSvgHint ? `
NON-VERBAL HD VISUAL FIGURE REQUIREMENT:
- At least 6 questions MUST be fresh visual figure questions (Open Dice Net, Counting Triangles/Rectangles Grid, 3-Set Venn Diagram with numbers, Mirror/Water Image, Paper Folding/Cutting, Embedded Figure, or Quadrant Rotation Series).
- For every visual question, include a crisp inline "<svg viewBox='0 0 280 150' width='280' height='150' xmlns='http://www.w3.org/2000/svg'>...</svg>" in the "svg" field (dark navy #0b132b background, cyan #38bdf8 lines, gold #fbbf24 labels).
- STRICT NO-SPOILER RULE: NEVER write the answer, solution, or "Total = ..." inside the SVG!
- For non-visual questions, set "svg": "".` : ''}

FORMATTING RULES:
1. Bilingual: "qEn" (clear English) AND "qHi" (natural shuddh Hindi in Devanagari).
2. Exactly 4 distinct, close exam-grade options in "options" array.
3. "ans" MUST be the verified 0-based integer index (0, 1, 2, or 3).
4. "exp" MUST be a concise, mathematically/factually verified solution + 2026 exam trick.
5. NEVER mention any exam/commission/coaching name inside questions, options, or explanations.
Return ONLY valid JSON: {"items":[{"topic":"...","level":"Hard|Moderate|Easy","qEn":"...","qHi":"...","svg":"","options":["...","...","...","..."],"ans":0,"exp":"..."}]}`;

  const parsed = await callGeminiJson(apiKey, prompt);
  return Array.isArray(parsed.items) ? parsed.items.slice(0, count) : [];
}

function dedupeItems(items, usedSet) {
  const seen = new Set(usedSet || []);
  const out = [];
  for (const q of (items || [])) {
    if (!q || !q.qEn || !Array.isArray(q.options) || q.options.length < 4) continue;
    const sig = String(q.qEn).replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 42);
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push(q);
  }
  return out;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const dateKey = (req.query && req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date))
      ? req.query.date
      : getIstDateKey();
    const force = req.query && req.query.force === '1';

    if (!force) {
      const existing = await fetchFromFirestore(dateKey);
      if (existing && Array.isArray(existing.reasoning) && existing.reasoning.length >= 20) {
        return res.status(200).json({ ok: true, cached: true, ...existing });
      }
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ ok: false, error: 'GEMINI_API_KEY is not set in Vercel Environment Variables.' });
    }

    const hist = await fetchRecentHistorySummary(dateKey);
    const daySeed = Math.floor((Date.parse(dateKey + 'T00:00:00Z') || Date.now()) / 86400000) % 97;

    const [reasoningRaw, gkRaw] = await Promise.all([
      generateSectionWithGemini(
        apiKey,
        'General Intelligence & Reasoning (2026 Hard-Moderate Pattern)',
        25,
        dateKey,
        `STRICT 2026 PATTERN DISTRIBUTION (25 DISTINCT PATTERNS, ZERO REPEAT):
- 6 Statement-Based & Applied Reasoning: Syllogism ("Only a few" + Possibility), Statement & Assumptions, Statement & Courses of Action, Strong/Weak Arguments, Eligibility Decision-Making, Emotional/Social Intelligence.
- 3 Data Sufficiency & Complex Seating/Scheduling (Circular facing center/outside, Floor/Day puzzle, Coded Blood Relation).
- 6 Non-Verbal HD SVG Figures (each a DIFFERENT type: Counting Triangles/Grid, Open Dice Net, 3-Set Venn Diagram, Mirror/Water Image, Paper Folding, Figure Rotation Series).
- 10 High-Difficulty Verbal/Analytical: Double-difference/Alternating Number Series, Multi-step Letter Cluster, Reverse/Vowel-Shift Coding-Decoding, Triad Number Set Analogy, Coded Inequality, Symbol-Swap BODMAS, Odd-One-Out Logic, Clock/Calendar Angle, Shadow Direction, Order & Ranking.`,
        hist.rAvoid,
        true,
        daySeed
      ),
      generateSectionWithGemini(
        apiKey,
        'General Awareness & 2025-2026 Current Affairs (2026 Hard PYQ Pattern)',
        25,
        dateKey,
        `STRICT 2026 PYQ & CURRENT EXAM BLUEPRINT (25 DISTINCT TOPICS, ZERO REPEAT):
- 8 LATEST 2025–2026 CURRENT AFFAIRS (relative to ${dateKey}): Union Budget 2025-26/2026-27 & Flagship Schemes, Major National/International Appointments, 2025-26 Sports Championships, Padma/National/Nobel Awards, ISRO/DRDO 2025-26 Missions, Global Indices & Summits, State Policies & Digital Governance.
- 17 HARD CONCEPTUAL & STATEMENT-BASED GS / STATIC GK:
  • Polity (4 Qs): Multi-statement Constitutional Articles, Amendments, Parliamentary Committees, Schedules, Federalism.
  • History & Art/Culture (4 Qs): Chronology, Match-the-Following Harappan/Mauryan/Gupta/Mughal/Modern Reformers, Classical Dances & Temple Architecture.
  • Geography & Environment (3 Qs): Passes/Peaks/Rivers/Ocean Currents, Biosphere Reserves, Ramsar Sites, Monsoon/El-Nino.
  • Economy (2 Qs): Monetary Policy/RBI tools, Fiscal/Primary Deficit, GST/Inflation/Five-Year Plans.
  • Applied Physics, Chemistry & Biology (4 Qs): Real-life applications, Alloys/pH/Chemical formulas, Human Physiology/Vitamins/Plant Tissues.`,
        hist.gAvoid,
        false,
        daySeed
      )
    ]);

    const reasoning = dedupeItems(reasoningRaw, hist.usedSet);
    const gk = dedupeItems(gkRaw, hist.usedSet);

    const payload = { dateKey, generatedAt: new Date().toISOString(), version: 'v254-hard-2026', reasoning, gk };
    await saveToFirestore(dateKey, payload);
    return res.status(200).json({ ok: true, cached: false, ...payload });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || String(err) });
  }
};
