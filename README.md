# Maya — Kapture Finance Collections Voicebot

An outbound Voice AI collections agent built on [Vapi.ai](https://vapi.ai), using Deepgram (STT), GPT-4.1 (LLM), and ElevenLabs (TTS). Maya authenticates a customer before disclosing any debt information, negotiates a Promise-to-Pay, and logs a call disposition — enforced through a strict state machine and a mock webhook backend.

---

## Demo

**Video:** _[add your Loom/OBS link here]_

---

## Live Configuration (as built)

| Component | Provider / Model | Notes |
|---|---|---|
| Orchestration | Vapi.ai | Assistant: "Maya - Kapture Collections" |
| Transcriber (STT) | Deepgram Nova 2 (English) | ~290ms latency, 3.3% WER |
| LLM | OpenAI GPT-4.1 | ~690ms latency |
| Voice (TTS) | ElevenLabs — Eleven Flash v2 ("Sarah", mature/reassuring/confident) | ~380ms latency |
| Blended cost | ~$0.12/min | ~$0.01 STT + $0.02 LLM + $0.036 TTS + platform fee |
| Measured round-trip latency | ~1,360ms | Slightly above the 1.2s design target — see HLD §2 for mitigation notes |

---

## Project Structure

```
kapture-collections-voicebot/
├── README.md
├── docs/
│   ├── HLD_Document.md                 # Full design doc (markdown)
│   ├── Kapture_Maya_HLD_Document.docx  # Full design doc (Word, with diagrams)
│   └── DETAILED_WALKTHROUGH.md         # Granular setup + demo recording guide
├── vapi/
│   ├── system_prompt.txt               # Production Vapi system prompt
│   └── tool_definitions.json           # Tool schemas registered in Vapi
├── mock-server/
│   ├── package.json
│   ├── server.js                       # Express webhook server (tested & working)
│   └── .env.example
└── tests/
    └── test_cases.json                 # Evaluation matrix / edge cases
```

---

## Prerequisites

| Tool | Purpose |
|---|---|
| Node.js v18+ / npm | Runs the mock webhook server |
| ngrok | Public HTTPS tunnel to your local server |
| VS Code | Editor + Git integration |
| Git | Version control |
| Vapi.ai account (free tier) | Voice orchestration — $10 free trial credit |
| ElevenLabs account (free tier) | TTS voice |

---

## Setup

```bash
cd mock-server
npm install
cp .env.example .env
npm start
```
Server runs at `http://localhost:3000`.

In a second terminal:
```bash
ngrok http 3000
```
Copy the forwarding HTTPS URL — this is your webhook base, e.g.:
```
https://your-subdomain.ngrok-free.dev/webhook
```

Then, in the Vapi dashboard:
1. Create a Blank Assistant.
2. Set Model → OpenAI `GPT-4.1`, Transcriber → Deepgram `Nova 2`, Voice → ElevenLabs (`Eleven Flash v2`).
3. Paste `vapi/system_prompt.txt` as the system prompt.
4. Register all 5 tools from `vapi/tool_definitions.json`, pointing each Server URL at your ngrok webhook.
5. Test with Vapi's **Web Call**.

Full step-by-step instructions (exact clicks, fields, and test scripts) are in [`docs/DETAILED_WALKTHROUGH.md`](docs/DETAILED_WALKTHROUGH.md).

---

## Testing

Run through the scenarios in [`tests/test_cases.json`](tests/test_cases.json):

- **Happy path** — verify identity → disclose debt → capture PTP → send payment link.
- **Already paid** — logs `ALREADY_PAID` disposition.
- **Wrong number / DNC / hardship / dispute / failed verification** — edge cases confirming the compliance gate holds.

Check `http://localhost:3000/logs` (or your ngrok URL + `/logs`) at any time to see recorded tool calls.

---

## Design Choices

- **Strict auth lock:** the LLM never discloses debt terms until `verify_customer` returns `verified: true` — the single most important compliance rule in the system, and it is *state-enforced* (gated on a tool result), not left to model discretion.
- **Low temperature (0.1):** keeps phrasing consistent, reduces risk of improvised promises or discounts.
- **Escalation over autonomy:** hardship and disputes are always routed to a human agent; the bot never approves discounts beyond 10%.

## Known Issues

- ngrok free-tier URLs are ephemeral — restart requires updating all 5 tool URLs in Vapi.
- Mock server data is in-memory only (resets on restart) — fine for a demo, not production.
- Measured latency (~1,360ms) currently runs slightly over the 1.2s target — see HLD §2 for planned mitigations (gpt-4o-mini fallback, streamed TTS, cached greetings).

## Future Enhancements

See the HLD document for the full list (multi-language expansion, sentiment analysis, real CRM integration, live compliance dashboard).

---

## Documentation

- [Full HLD Document (Word)](docs/Kapture_Maya_HLD_Document.docx) — architecture diagrams, state machine, compliance rules, observability metrics.
- [Full HLD Document (Markdown)](docs/HLD_Document.md)
- [Detailed setup & demo walkthrough](docs/DETAILED_WALKTHROUGH.md)
