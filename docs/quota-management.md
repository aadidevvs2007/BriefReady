# Gemini Free-Tier Quota Protection & Token Controls

BriefReady is designed to protect the project owner's Google Gemini API Free Tier quota from accidental exhaustion or public abuse.

---

## 1. Application-Level Safety Defaults

All limits are configurable via environment variables in `backend/.env` (or Render environment variables):

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `GEMINI_DAILY_CALL_LIMIT` | `10` | Global UTC daily cap across all visitors |
| `GEMINI_CALLS_PER_MINUTE` | `2` | Global per-minute cap across all visitors |
| `GEMINI_MAX_CONCURRENT_CALLS` | `1` | Distributed simultaneous Gemini call slots |
| `GEMINI_MAX_OUTPUT_TOKENS` | `4096` | Upper bound on generated JSON output tokens per request |
| `GEMINI_MAX_RETRIES` | `0` | Controlled retries (`0` default; hard-capped at `1` max) |
| `GEMINI_TIMEOUT_SECONDS` | `180.0` | SDK client & `X-Server-Timeout` upstream deadline in seconds (lease TTL scales to `210`s) |
| `CLIENT_ANALYSES_PER_MINUTE` | `3` | Per-IP per-minute limit on `/api/analyze` |
| `CLIENT_ANALYSES_PER_DAY` | `10` | Per-IP UTC daily limit on `/api/analyze` |
| `MAX_REQUEST_CHARS` | `12000` | Maximum client request character length |
| `MAX_REQUEST_BODY_BYTES` | `65536` | Maximum HTTP request body size |

> **Important:** These defaults are conservative application-level guardrails—not claims about Google's published quota. Application limits do not replace Google's provider-side enforcement.

---

## 2. Inspecting Your Actual Gemini Model Quotas

1. Sign in to Google AI Studio: https://aistudio.google.com/
2. Select your API project and open the rate limits / quota view for your configured `GEMINI_MODEL` (for example, `gemini-3.5-flash-lite`).
3. Note the model-specific limits:
   - **Requests per minute (RPM)**
   - **Tokens per minute (TPM)**
   - **Requests per day (RPD)**
4. Keep BriefReady's `GEMINI_CALLS_PER_MINUTE` and `GEMINI_DAILY_CALL_LIMIT` **strictly below** your model's actual RPM and RPD in Google AI Studio. Different Gemini models have different Free Tier limits.

---

## 3. Atomic Quota Reservation & SDK Retry Suppression

- **One Call per Analysis:** Normal analysis performs a single structured `generate_content` call with `response_schema=LLMExtractionOutput`, `thinking_config=ThinkingConfig(thinking_level=ThinkingLevel.LOW)`, `max_output_tokens=GEMINI_MAX_OUTPUT_TOKENS`, `temperature=0.1` (preserved in config even if a selected model ignores custom temperature), and `tools=None` (no Google Search or Maps grounding).
- **Hidden SDK Retries Disabled:** `GeminiRequirementExtractor` configures `types.HttpOptions(retry_options=types.HttpRetryOptions(attempts=1))` because `google-genai` defaults to 5 attempts internally.
- **Atomic Lua Dual-Window Check:** `UpstashRedisStore.reserve_dual_window` executes a server-side Redis Lua script checking both minute and UTC-daily limits before incrementing either counter.
- **Retry & Error Rules:**
  - HTTP `429` / `RESOURCE_EXHAUSTED`, auth errors (`401`/`403`), and validation errors are **never retried**.
  - If `GEMINI_MAX_RETRIES=1` and a transient `5xx`/network timeout occurs, the retry reserves a **second** quota slot before calling Gemini.
- **Distributed Concurrency Leases:** Acquired via Redis `SET briefready:conc:gemini:slot:{i} <token> NX EX <ttl>` and released via token-verified Lua `DEL`, preventing crashed workers from holding slots permanently.
- **UTC Daily Reset:** Application daily keys use UTC (`YYYY-MM-DD`). Note that Google AI Studio provider quotas may reset on Pacific Time or rolling windows—independent of BriefReady's UTC midnight reset.

---

## 4. Actual Token Tracking

When Gemini returns `usage_metadata`, BriefReady records `prompt_token_count`, `candidates_token_count`, and `total_token_count` into aggregated daily metrics (`GET /api/admin/usage`) and returns `TokenUsageMetadata` on `AnalysisResponse`. If provider metadata is omitted, BriefReady records `usage_metadata_available: false` and increments `token_metadata_unavailable` without inventing token counts.
