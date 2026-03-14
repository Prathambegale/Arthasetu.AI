# ArthaSetu AI 🚀
**Autonomous Procurement & Agentic Payments Platform**

> AI-powered procurement using AWS Bedrock (Claude 3) + Plural API for end-to-end autonomous purchasing

---

## Quick Start (3 steps)

```bash
# Terminal 1 — Backend
cd backend
npm install
cp .env.example .env    # Fill in your AWS + Plural keys
node server.js

# Terminal 2 — Frontend (just open the file)
open frontend/index.html
```

The app works **fully offline** without any API keys — it uses built-in supplier data and simulated payments.

---

## Getting AWS Bedrock Keys

1. Go to **AWS Console → IAM → Users → Create User**
2. Attach policy: `AmazonBedrockFullAccess`
3. Create **Access Key** → copy to `.env`
4. Go to **AWS Console → Bedrock → Model Access**
5. Enable **Claude 3 Sonnet** (region: `us-east-1` or `ap-south-1`)

```env
AWS_ACCESS_KEY_ID=AKIA...
AWS_SECRET_ACCESS_KEY=...
AWS_REGION=us-east-1
BEDROCK_MODEL_ID=anthropic.claude-3-sonnet-20240229-v1:0
```

---

## Getting Plural Sandbox Keys

1. Register at [developer.pluralpay.in](https://developer.pluralpay.in)
2. Create a sandbox merchant account
3. Copy your **API Key** and **Merchant ID** to `.env`

```env
PLURAL_API_KEY=your_key
PLURAL_MERCHANT_ID=your_merchant_id
PLURAL_BASE_URL=https://api-staging.pluralpay.in
```

---

## API Endpoints

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/health` | Check status of Bedrock + Plural |
| GET | `/api/suppliers` | List suppliers (filter by category, qty, price) |
| POST | `/api/parse-intent` | NLP → structured procurement JSON |
| POST | `/api/rank-suppliers` | Score + rank supplier pool via Bedrock |
| POST | `/api/pay` | Execute payment via Plural API |
| POST | `/api/full-flow` | Single-call: parse + rank combined |

### Test with curl

```bash
# Health check
curl http://localhost:5000/api/health

# Parse intent
curl -X POST http://localhost:5000/api/parse-intent \
  -H "Content-Type: application/json" \
  -d '{"user_input":"Source 100kg eggshell waste under ₹5000 near Whitefield"}'

# Rank suppliers
curl -X POST http://localhost:5000/api/rank-suppliers \
  -H "Content-Type: application/json" \
  -d '{"intent":{"item":"eggshell waste","quantity":100,"unit":"kg","max_budget_inr":5000,"max_price_per_unit":50,"category":"eggshell_waste"}}'

# Execute payment
curl -X POST http://localhost:5000/api/pay \
  -H "Content-Type: application/json" \
  -d '{"supplier_id":"EGG001","amount":4200,"procurement_id":"EC-001"}'

# Get all eggshell suppliers
curl "http://localhost:5000/api/suppliers?category=eggshell_waste&min_qty=100&max_price=50"
```

---

## Demo Flow for Judges (90 seconds)

| Step | Action | Talking Point |
|------|--------|---------------|
| 1 | App loads with EcoCal demo pre-filled | "Zero setup — AI knows the context" |
| 2 | Click **Analyze & Find Suppliers** | "One click triggers Claude 3 Sonnet via Bedrock" |
| 3 | Terminal log runs in real time | "Watch the agent reason — parse, score, recommend" |
| 4 | Supplier table appears | "5 suppliers AI-ranked by price, rating, distance" |
| 5 | AI reasoning panel types out | "Bedrock explains the decision in plain English" |
| 6 | Click **Execute Autonomous Payment** | "Full payment in one click — zero manual steps" |
| 7 | Confetti + Transaction ID shown | "Audit trail created — 10× faster than traditional procurement" |

### Switch Industries Demo
Click industry cards to instantly switch context:
- 🔩 **Manufacturing** → aluminum sheets from Peenya
- 🍅 **Restaurant** → fresh vegetables from Yeshwanthpur  
- ☕ **Retail/Cafe** → coffee beans from Coorg Estate

---

## Supplier Database

| Category | Count | Example Suppliers |
|----------|-------|------------------|
| Eggshell Waste | 5 | Green Garden Bakery, Egg Hub Cloud Kitchen |
| Vegetables | 5 | FreshFarm, APMC Market, OrganicRoots |
| Metals | 5 | Peenya Steel Traders, Bangalore Metal Works |
| Stationery | 4 | OfficeZone, Staples Business India |
| Beverages | 4 | Coorg Coffee Estate, South India Brew Co. |
| Dairy | 3 | Nandini Dairy Co-op, Heritage Fresh |
| Medical | 3 | MedLine Distributors, Apollo Wholesale |
| Cement | 3 | UltraTech, ACC, Local Building |
| Fertilizers | 3 | IFFCO Cooperative, Krishak Agro |

---

## Scoring Algorithm

```
Score = (Price×0.4) + (Reliability×0.3) + (Availability×0.2) + (Distance×0.1)
```
Each metric normalized 0–100 within the eligible pool. Suppliers with rating < 4.0 are excluded.

---

## Troubleshooting

| Issue | Fix |
|-------|-----|
| `npm install` fails | Ensure Node.js ≥ 18 installed |
| Bedrock returns 403 | Enable Claude 3 model access in AWS Console |
| No suppliers found | Relax budget or increase max price per unit |
| CORS error | Backend must run on port 5000; open `index.html` as file:// |
| Payment fails | Check Plural sandbox keys or app uses simulation fallback |

---

## Tech Stack

- **Backend**: Node.js + Express, AWS SDK v3, Axios, UUID
- **AI**: AWS Bedrock — Claude 3 Sonnet (fallback: Claude v2 → Titan)
- **Payments**: Plural API (simulation fallback built-in)
- **Frontend**: Vanilla JS, Canvas API (StarField + Confetti), CSS animations
- **No framework required** — opens directly in any browser

---

*Built for hackathon demo — works end-to-end in under 5 minutes.*
