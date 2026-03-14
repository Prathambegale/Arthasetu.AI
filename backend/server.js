require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { BedrockRuntimeClient, InvokeModelCommand } = require('@aws-sdk/client-bedrock-runtime');
const axios = require('axios');
const cheerio = require('cheerio');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 5000;

// ─── CORS ─────────────────────────────────────────────────────────────────────
app.use(cors({
  origin: (origin, callback) => {
    const allowed = [
      'http://localhost:3000', 'http://localhost:5173',
      'http://127.0.0.1:5500', null // null = file:// origins
    ];
    if (!origin || allowed.includes(origin)) callback(null, true);
    else callback(null, true); // allow all for hackathon demo
  },
  credentials: true
}));
app.use(express.json({ limit: '2mb' }));

// ─── LOAD SUPPLIER DB ─────────────────────────────────────────────────────────
let SUPPLIER_DB = {};
try {
  const raw = fs.readFileSync(path.join(__dirname, 'suppliers.json'), 'utf8');
  SUPPLIER_DB = JSON.parse(raw).suppliers;
  console.log(`✅ Loaded ${Object.keys(SUPPLIER_DB).length} supplier categories`);
} catch (e) {
  console.error('❌ Could not load suppliers.json:', e.message);
}

// ─── BEDROCK CLIENT ────────────────────────────────────────────────────────────
const bedrockClient = (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY)
  ? new BedrockRuntimeClient({
      region: process.env.AWS_REGION || 'us-east-1',
      credentials: {
        accessKeyId:     process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        ...(process.env.AWS_SESSION_TOKEN ? { sessionToken: process.env.AWS_SESSION_TOKEN } : {}),
      }
    })
  : null;

const BEDROCK_MODELS = [
  process.env.BEDROCK_MODEL_ID || 'anthropic.claude-3-sonnet-20240229-v1:0',
  'anthropic.claude-v2',
  'amazon.titan-text-express-v1'
];

const BEDROCK_AVAILABLE = !!bedrockClient;

// ─── PLURAL PAYMENT ────────────────────────────────────────────────────────────
const PLURAL_CONFIGURED = !!(process.env.PLURAL_API_KEY || process.env.PLURAL_ACCESS_TOKEN);
const PLURAL_TOKEN = process.env.PLURAL_ACCESS_TOKEN || process.env.PLURAL_API_KEY;
const PLURAL_BASE = process.env.PLURAL_BASE_URL || 'https://api-staging.pluralpay.in';

// ─── CATEGORY MAP ──────────────────────────────────────────────────────────────
const CATEGORY_MAP = {
  vegetable:'vegetables', tomato:'vegetables', onion:'vegetables',
  potato:'vegetables', carrot:'vegetables', spinach:'vegetables', brinjal:'vegetables',
  milk:'dairy', paneer:'dairy', curd:'dairy', butter:'dairy', cheese:'dairy', ghee:'dairy',
  aluminum:'metals', aluminium:'metals', steel:'metals', iron:'metals',
  copper:'metals', brass:'metals', rod:'metals', sheet:'metals',
  'printer ink':'stationery', ink:'stationery', paper:'stationery',
  cartridge:'stationery', toner:'stationery', pen:'stationery',
  laptop:'stationery', notebook:'stationery',
  coffee:'beverages', tea:'beverages', sugar:'beverages',
  'coffee bean':'beverages', 'green tea':'beverages',
  eggshell:'eggshell_waste', 'egg shell':'eggshell_waste', egg:'eggshell_waste',
  glove:'medical_supplies', gloves:'medical_supplies',
  sanitizer:'medical_supplies', mask:'medical_supplies', syringe:'medical_supplies',
  cement:'cement', concrete:'cement', sand:'cement', brick:'cement', mortar:'cement',
  fertilizer:'fertilizers', urea:'fertilizers', pesticide:'fertilizers', seed:'fertilizers',
};

const INDUSTRY_MAP = {
  vegetables:'Restaurant', dairy:'Restaurant', metals:'Manufacturing',
  stationery:'Office', beverages:'Retail/Cafe', eggshell_waste:'Circular Economy',
  medical_supplies:'Healthcare', cement:'Construction', fertilizers:'Agriculture',
};

// ─── HELPERS ────────────────────────────────────────────────────────────────────
function detectCategory(text) {
  const lower = text.toLowerCase();
  // Try multi-word keys first
  const multiWordKeys = Object.keys(CATEGORY_MAP).filter(k => k.includes(' '));
  for (const k of multiWordKeys) {
    if (lower.includes(k)) return CATEGORY_MAP[k];
  }
  for (const [k, v] of Object.entries(CATEGORY_MAP)) {
    if (lower.includes(k)) return v;
  }
  return 'eggshell_waste';
}

function fallbackParser(userInput) {
  const text = userInput;
  const qtyMatch = text.match(/(\d+)\s*(kg|kilogram|litre|liter|L|unit|units|bag|bags|piece|pieces)/i);
  const budgetMatch = text.match(/(?:under|below|within|₹|rs\.?|inr)\s*([\d,]+)/i);
  const locMatch = text.match(/(?:near|in|at|from)\s+([A-Z][a-zA-Z\s]+?)(?:,|\.|$)/i);

  const category = detectCategory(text);
  const qty = qtyMatch ? parseInt(qtyMatch[1]) : 100;
  const unit = qtyMatch ? qtyMatch[2].toLowerCase().replace(/s$/, '') : 'kg';
  const budget = budgetMatch ? parseInt(budgetMatch[1].replace(/,/g, '')) : 5000;
  const location = locMatch ? locMatch[1].trim() : 'Bangalore';
  const maxPricePerUnit = Math.floor(budget / qty);

  const itemMatch = text.match(/(?:source|procure|buy|order|need|get)\s+(\d+\s*\w+\s*)?([a-zA-Z\s]+?)(?:\s+(?:for|under|below|within|₹|near))/i);
  const item = itemMatch ? itemMatch[2].trim() : category.replace(/_/g, ' ');

  return {
    item, quantity: qty, unit, max_budget_inr: budget,
    max_price_per_unit: maxPricePerUnit, location_preference: location,
    quality_notes: null, category,
    industry: INDUSTRY_MAP[category] || 'General',
    source: 'fallback'
  };
}

async function callBedrock(prompt) {
  if (!bedrockClient) throw new Error('Bedrock not configured');

  for (const modelId of BEDROCK_MODELS) {
    try {
      let body;
      if (modelId.startsWith('anthropic.claude-3')) {
        body = JSON.stringify({
          anthropic_version: 'bedrock-2023-05-31',
          max_tokens: 1024,
          messages: [{ role: 'user', content: prompt }]
        });
      } else if (modelId.startsWith('anthropic.claude')) {
        body = JSON.stringify({
          prompt: `\n\nHuman: ${prompt}\n\nAssistant:`,
          max_tokens_to_sample: 1024,
          temperature: 0.1
        });
      } else {
        // Titan
        body = JSON.stringify({
          inputText: prompt,
          textGenerationConfig: { maxTokenCount: 1024, temperature: 0.1, topP: 0.9 }
        });
      }

      const cmd = new InvokeModelCommand({ modelId, body, contentType: 'application/json', accept: 'application/json' });
      const resp = await bedrockClient.send(cmd);
      const decoded = JSON.parse(new TextDecoder().decode(resp.body));

      let text = '';
      if (decoded.content) text = decoded.content[0]?.text || '';           // Claude 3
      else if (decoded.completion) text = decoded.completion;                // Claude 2
      else if (decoded.results) text = decoded.results[0]?.outputText || ''; // Titan
      else if (decoded.outputText) text = decoded.outputText;

      return text;
    } catch (e) {
      console.warn(`⚠ Model ${modelId} failed: ${e.message}, trying next...`);
    }
  }
  throw new Error('All Bedrock models failed');
}

function normalizeScores(suppliers, qty) {
  if (!suppliers.length) return [];
  const prices  = suppliers.map(s => s.price_per_unit);
  const ratings = suppliers.map(s => s.reliability_rating);
  const avails  = suppliers.map(s => s.available);
  const dists   = suppliers.map(s => s.distance_km);

  const minP = Math.min(...prices),  maxP = Math.max(...prices);
  const minR = Math.min(...ratings), maxR = Math.max(...ratings);
  const minA = Math.min(...avails),  maxA = Math.max(...avails);
  const minD = Math.min(...dists),   maxD = Math.max(...dists);

  return suppliers.map(s => {
    const pScore = maxP === minP ? 100 : ((maxP - s.price_per_unit) / (maxP - minP)) * 100;
    const rScore = maxR === minR ? 100 : ((s.reliability_rating - minR) / (maxR - minR)) * 100;
    const aScore = maxA === minA ? 100 : ((s.available - minA) / (maxA - minA)) * 100;
    const dScore = maxD === minD ? 100 : ((maxD - s.distance_km) / (maxD - minD)) * 100;
    const score  = (pScore * 0.4) + (rScore * 0.3) + (aScore * 0.2) + (dScore * 0.1);
    return { ...s, score: parseFloat(score.toFixed(1)), total_cost: s.price_per_unit * qty };
  }).sort((a, b) => b.score - a.score);
}

// ─── ROUTE 1: HEALTH ────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'ArthaSetu AI',
    version: '1.0.0',
    bedrock: BEDROCK_AVAILABLE,
    plural: PLURAL_CONFIGURED,
    supplier_categories: Object.keys(SUPPLIER_DB).length,
    timestamp: new Date().toISOString()
  });
});

// ─── ROUTE 2: GET SUPPLIERS ─────────────────────────────────────────────────────
app.get('/api/suppliers', (req, res) => {
  const { category, min_qty, max_price } = req.query;
  let results = [];

  if (category && SUPPLIER_DB[category]) {
    results = SUPPLIER_DB[category];
  } else {
    results = Object.values(SUPPLIER_DB).flat();
  }

  if (min_qty)   results = results.filter(s => s.available >= parseInt(min_qty));
  if (max_price) results = results.filter(s => s.price_per_unit <= parseFloat(max_price));

  res.json({ success: true, count: results.length, suppliers: results });
});

// ─── ROUTE 3: PARSE INTENT ──────────────────────────────────────────────────────
app.post('/api/parse-intent', async (req, res) => {
  const { user_input } = req.body;
  if (!user_input) return res.status(400).json({ success: false, error: 'user_input required' });

  const prompt = `You are a procurement assistant for small businesses in India.
Extract structured procurement intent. Return ONLY valid JSON, no markdown:
{
  "item": "product name",
  "quantity": 100,
  "unit": "kg",
  "max_budget_inr": 5000,
  "max_price_per_unit": 50,
  "location_preference": "Whitefield",
  "quality_notes": null,
  "category": "eggshell_waste",
  "industry": "Circular Economy"
}
category must be one of: vegetables, dairy, metals, stationery, beverages,
eggshell_waste, medical_supplies, cement, fertilizers
User message: "${user_input}"`;

  try {
    const text = await callBedrock(prompt);
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON in response');
    const intent = JSON.parse(jsonMatch[0]);
    intent.source = 'bedrock';
    return res.json({ success: true, intent });
  } catch (e) {
    console.warn('Bedrock parse failed, using fallback:', e.message);
    const intent = fallbackParser(user_input);
    return res.json({ success: true, intent });
  }
});

// ─── ROUTE 4: RANK SUPPLIERS ────────────────────────────────────────────────────
app.post('/api/rank-suppliers', async (req, res) => {
  try {
    const { intent } = req.body;
    if (!intent || !intent.item) return res.status(400).json({ error: 'Missing intent data' });

    const category = intent.category || 'vegetables';
    let pool = [];

    // ─── LIVE WEB SCRAPE + BEDROCK EXTRACTION ──────────────────────────────
    try {
      const q = `${intent.item} wholesale suppliers manufacturers in ${intent.location_preference || 'Bangalore'} price`;
      console.log(`🌍 Live Scraping web for: ${q}`);
      const url = `https://lite.duckduckgo.com/lite/`;
      const scrapeRes = await axios.post(url, `q=${encodeURIComponent(q)}`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        timeout: 8000
      });
      
      const $ = cheerio.load(scrapeRes.data);
      const snippets = [];
      $('.result-snippet').each((i, el) => {
        if (i < 8) snippets.push($(el).text().trim());
      });

      if (snippets.length > 0 && BEDROCK_AVAILABLE) {
        console.log(`🤖 Extracted ${snippets.length} snippets. Asking Bedrock to structure into suppliers...`);
        const extractPrompt = `You are a B2B procurement data extraction AI.
I have just performed a live web search for "${intent.item} wholesale suppliers in ${intent.location_preference || 'Bangalore'}".
Here are the live search result snippets:
${JSON.stringify(snippets)}

Based ONLY on these snippets AND your own market knowledge of realistic wholesale pricing, extract/estimate 5 distinct suppliers that match this profile.
Return ONLY a valid JSON array of objects, with NO surrounding markdown formatting or text.
Each object must have these exactly typed fields:
- "id": a unique short string like "LIVE001"
- "name": string (real company name mentioned in snippets, or highly realistic generic name if none)
- "type": string ("manufacturer", "wholesaler", "distributor")
- "price_per_unit": number (estimate a REALISTIC wholesale price in INR, do not output null)
- "unit": string ("${intent.unit || 'kg'}")
- "available": number (estimate realistic stock quantity)
- "reliability_rating": number (between 3.8 and 5.0)
- "location": string (extracted city/area or "${intent.location_preference || 'Bangalore'}")
- "full_address": string (A detailed realistic address string including Area/Street, District, State, and Pincode)
- "contact_number": string (A realistic Indian wholesale contact number starting with +91)
- "distance_km": number (random between 2 and 30)

Ensure the output is strictly valid JSON [ {...}, {...} ].`;

        const command = new InvokeModelCommand({
          modelId: process.env.BEDROCK_MODEL_ID || 'anthropic.claude-3-sonnet-20240229-v1:0',
          contentType: 'application/json',
          accept: 'application/json',
          body: JSON.stringify({
            anthropic_version: "bedrock-2023-05-31",
            max_tokens: 2000,
            messages: [{ role: "user", content: extractPrompt }]
          })
        });
        const response = await bedrockClient.send(command);
        const data = JSON.parse(new TextDecoder().decode(response.body));
        const text = data.content?.[0]?.text || '';
        const jsonMatch = text.match(/\[\s*\{[\s\S]*\}\s*\]/);
        
        if (jsonMatch) {
          pool = JSON.parse(jsonMatch[0]);
          console.log(`✅ Success! Bedrock built live supplier database of ${pool.length} items.`);
        }
      }
    } catch (apiErr) {
      console.warn('⚠️ Live scrape/extraction failed, will fallback to static local DB.', apiErr.message);
    }

    // Fallback to static DB if scraping fails
    if (!pool || pool.length === 0) {
      console.log('🔄 Using static fallback suppliers database.');
      pool = SUPPLIER_DB[category] || Object.values(SUPPLIER_DB).flat();
    }

    if (pool.length === 0) return res.json({ success: false, error: 'No suppliers found for category' });

    // Filter eligible
    const eligible = pool.filter(s =>
      s.available >= (intent.quantity || 100) &&
      s.price_per_unit <= (intent.max_price_per_unit || Infinity) &&
      s.reliability_rating >= 4.0
    );

    if (!eligible.length) {
      return res.json({
        success: true,
        suppliers: [],
        recommended: null,
        ai_result: { reasoning: 'No suppliers match your criteria. Try relaxing budget or quantity constraints.' }
      });
    }

    const scored = normalizeScores(eligible, intent.quantity || 100);
    const top5   = scored.slice(0, 5);

    // Mark statuses
    scored.forEach((s, i) => {
      s.status = i === 0 ? 'BEST' : s.score >= 70 ? 'GOOD' : 'FAIR';
    });

    const prompt = `You are an expert procurement agent for a small business in India.
Procuring: ${intent.item}, ${intent.quantity} ${intent.unit}, budget ≤ ₹${intent.max_budget_inr}.
Suppliers (pre-scored):
${JSON.stringify(top5, null, 2)}
Return ONLY valid JSON:
{
  "recommended_supplier_id": "${top5[0].id}",
  "score": ${top5[0].score},
  "reasoning": "2 sentences explaining why this supplier wins.",
  "total_cost": ${top5[0].total_cost},
  "savings_vs_budget": ${intent.max_budget_inr - top5[0].total_cost}
}
Prioritize cost-effectiveness. Reject reliability below 4.0/5.`;

    let ai_result;
    try {
      const text = await callBedrock(prompt);
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error('No JSON');
      ai_result = JSON.parse(jsonMatch[0]);
      ai_result.source = 'bedrock';
    } catch (e) {
      console.warn('Bedrock ranking failed, local fallback:', e.message);
      const best = top5[0];
      ai_result = {
        recommended_supplier_id: best.id,
        score: best.score,
        reasoning: `${best.name} offers the best combination of price (₹${best.price_per_unit}/${best.unit}) and reliability (${best.reliability_rating}/5). Located only ${best.distance_km}km away, it ensures timely delivery within your ₹${intent.max_budget_inr} budget.`,
        total_cost: best.total_cost,
        savings_vs_budget: intent.max_budget_inr - best.total_cost,
        source: 'local'
      };
    }

    const recommended = scored.find(s => s.id === ai_result.recommended_supplier_id) || top5[0];
    res.json({ success: true, suppliers: scored, recommended, ai_result });
  } catch (globalErr) {
    res.status(500).json({ success: false, error: globalErr.message });
  }
});

// ─── ROUTE 5: PAYMENT ────────────────────────────────────────────────────────────
app.post('/api/pay', async (req, res) => {
  const { supplier_id, amount, procurement_id, intent } = req.body;
  if (!supplier_id || !amount) return res.status(400).json({ success: false, error: 'supplier_id and amount required' });

  const allSuppliers = Object.values(SUPPLIER_DB).flat();
  const supplier = allSuppliers.find(s => s.id === supplier_id);
  const orderId  = `ORD-${Date.now()}-${uuidv4().slice(0,4).toUpperCase()}`;

  if (PLURAL_CONFIGURED) {
    try {
      const response = await axios.post(
        `${PLURAL_BASE}/api/v1/order`,
        {
          merchant_data: {
            merchant_id: process.env.PLURAL_MERCHANT_ID,
            merchant_access_code: process.env.PLURAL_MERCHANT_ACCESS_CODE || process.env.PLURAL_API_KEY,
            merchant_return_url: 'http://localhost:5000/api/payment-return',
            merchant_order_id: orderId
          },
          payment_info_data: {
            amount: Math.round(amount * 100),
            order_desc: `ArthaSetu Procurement — ${intent?.item || 'order'} from ${supplier?.name || supplier_id}`,
            currency_code: 'INR'
          },
          txn_data: {
            navigation_mode: 'API',
            payment_mode: 'NETBANKING',
            transaction_type: 'PURCHASE'
          }
        },
        { headers: { Authorization: `Bearer ${PLURAL_TOKEN}`, 'Content-Type': 'application/json' } }
      );

      const pData = response.data;
      return res.json({
        success: true,
        order_id: orderId,
        plural_txn_id: pData.txn_id || `PLR-${Date.now()}`,
        plural_order_id: pData.order_id || orderId,
        amount, currency: 'INR',
        supplier: supplier?.name || supplier_id,
        status: 'SUCCESS',
        timestamp: new Date().toISOString(),
        mode: 'live'
      });
    } catch (e) {
      console.warn('Plural API failed, simulating:', e.message);
    }
  }

  // Simulation
  await new Promise(r => setTimeout(r, 1200));
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  res.json({
    success: true,
    order_id: orderId,
    plural_txn_id: `PLR-${date}-${rand}`,
    plural_order_id: `PLRORD-${rand}`,
    amount, currency: 'INR',
    supplier: supplier?.name || supplier_id,
    supplier_location: supplier?.location,
    contact: supplier?.contact,
    status: 'SUCCESS',
    timestamp: new Date().toISOString(),
    mode: 'simulation',
    procurement_id: procurement_id || `EC-${Date.now()}`
  });
});

// ─── ROUTE 6: FULL FLOW ────────────────────────────────────────────────────────
app.post('/api/full-flow', async (req, res) => {
  const { user_input } = req.body;
  if (!user_input) return res.status(400).json({ success: false, error: 'user_input required' });
  try {
    // Parse intent
    const parseRes = await axios.post(`http://localhost:${PORT}/api/parse-intent`, { user_input });
    const intent   = parseRes.data.intent;
    // Rank suppliers
    const rankRes  = await axios.post(`http://localhost:${PORT}/api/rank-suppliers`, { intent });
    res.json({ success: true, intent, ...rankRes.data });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// ─── START ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🚀 ArthaSetu AI backend running on http://localhost:${PORT}`);
  console.log(`   ├─ AWS Bedrock: ${BEDROCK_AVAILABLE ? '✅ Connected' : '⚠  Fallback mode (set AWS keys)'}`);
  console.log(`   ├─ Plural Pay:  ${PLURAL_CONFIGURED  ? '✅ Configured' : '⚠  Simulation mode (set PLURAL keys)'}`);
  console.log(`   └─ Suppliers:   ${Object.keys(SUPPLIER_DB).length} categories loaded\n`);
});
