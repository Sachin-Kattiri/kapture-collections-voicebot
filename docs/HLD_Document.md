# High-Level Design Document
## Maya — Outbound Voice AI Collections Agent for Kapture Finance

**Version:** 1.0
**Author:** [Your Name]
**Date:** [Fill in]

---

## 1. Overview

Maya is an outbound, voice-based AI collections agent built on Vapi.ai. She calls customers with overdue EMIs, authenticates their identity, discloses the overdue amount only after successful verification, negotiates a Promise-to-Pay (PTP) or routes the customer to the correct resolution path (already paid, hardship, dispute, wrong number, do-not-call), and logs a final call disposition.

This document covers architecture, latency budget, state machine, intents/entities, tool specifications, compliance protocols, edge cases, and observability.

---

## 2. Pipeline & Latency Budget

### 2.1 Architecture Flow

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    participant Telephony as Telephony / SIP
    participant Vapi as Vapi Engine
    participant STT as Deepgram STT (Nova-2)
    participant LLM as GPT-4o (Orchestrator)
    participant Server as Mock Webhook API
    participant TTS as ElevenLabs / Cartesia TTS

    Customer->>Telephony: Answers Call
    Telephony->>Vapi: Stream Audio
    Vapi->>STT: Real-time Audio Stream
    STT-->>Vapi: Transcribed Text Stream

    rect rgb(240, 240, 240)
        note over Vapi, LLM: Auth Phase (No Debt Disclosed)
        Vapi->>LLM: Send Conversation State + Transcript
        LLM-->>Vapi: Request Verification
        Vapi->>TTS: Synthesize Speech
        TTS-->>Customer: Play Audio
        Customer->>Vapi: Speaks Verification Code
        Vapi->>LLM: Transcript
        LLM->>Server: Tool Call: verify_customer(account_id, code)
        Server-->>LLM: { verified: true, customer_name }
    end

    rect rgb(220, 245, 220)
        note over Vapi, LLM: Collections & Negotiation Phase
        LLM-->>Vapi: Disclose Debt & Ask PTP
        Vapi->>TTS: Audio Output
        TTS-->>Customer: Play Audio
        Customer->>Vapi: Commits to Pay
        LLM->>Server: Tool Call: log_promise_to_pay(date, amount)
        Server-->>LLM: { status: SUCCESS, ptp_id }
        LLM->>Server: Tool Call: send_payment_link(channel)
        Server-->>LLM: { link_sent: true }
    end

    LLM-->>Vapi: Final Polite Goodbye
    Vapi->>Customer: End Call
```

### 2.2 Latency Budget (Target: < 1.2s round trip)

| Hop | Component | Target Latency | Notes |
|---|---|---|---|
| 1 | Audio capture → STT | ~200ms | Deepgram Nova-2 streaming, telephony-optimized model |
| 2 | STT → LLM first byte | ~400ms | GPT-4o, temperature 0.1, streaming response |
| 3 | LLM → TTS synthesis start | ~300ms | ElevenLabs/Cartesia streaming synthesis |
| 4 | Network/orchestration overhead | ~200ms | Vapi internal routing, SIP/PSTN jitter |
| **Total** | **End-to-end** | **~1.1s** | Buffer of 100ms under 1.2s cap |

**Mitigations if budget is exceeded:**
- Use `gpt-4o-mini` for lower first-token latency on non-critical turns.
- Enable Vapi's "interim transcript" mode so the LLM can begin reasoning before STT finalizes.
- Use TTS streaming (chunked synthesis) rather than waiting for full sentence generation.
- Cache canned responses (greeting, goodbye) as pre-rendered audio to skip TTS round-trip.

---

## 3. Conversation State Machine

### 3.1 States

| State | Description | Entry Condition |
|---|---|---|
| `INIT` | Call connects, greeting plays | Call answered |
| `AUTH_PENDING` | Awaiting verification code | Customer confirms they are the target |
| `AUTHENTICATED` | Identity confirmed | `verify_customer` returns `verified: true` |
| `NEGOTIATION` | Debt disclosed, discussing resolution | Immediately after `AUTHENTICATED` |
| `PTP_COLLECTED` | Payment commitment logged | `log_promise_to_pay` succeeds |
| `ESCALATED` | Routed to human/grievance desk | Hardship or dispute branch triggered |
| `CALL_ENDED` | Disposition logged, call terminated | `mark_disposition` called |

### 3.2 State Diagram

```mermaid
stateDiagram-v2
    [*] --> INIT
    INIT --> AUTH_PENDING: Customer confirms identity
    INIT --> CALL_ENDED: Wrong person / unavailable
    AUTH_PENDING --> AUTHENTICATED: verify_customer(success)
    AUTH_PENDING --> CALL_ENDED: Verification fails 3x
    AUTHENTICATED --> NEGOTIATION: Debt disclosed
    NEGOTIATION --> PTP_COLLECTED: Customer commits to pay
    NEGOTIATION --> ESCALATED: Hardship / Dispute
    NEGOTIATION --> CALL_ENDED: Already paid / DNC
    PTP_COLLECTED --> CALL_ENDED: mark_disposition
    ESCALATED --> CALL_ENDED: mark_disposition
```

### 3.3 Hard Lock Rule

> **Transitions out of `AUTH_PENDING` into `AUTHENTICATED` are strictly locked behind a successful, tool-verified return of `verify_customer(status: success)`.** The LLM must not infer or assume verification from conversational cues alone — it must wait for the tool result. This is enforced both in the system prompt and, ideally, in a post-call QA transcript scan for debt-related keywords appearing before the tool call timestamp.

---

## 4. Intents & Entities

### 4.1 Intents

| Intent | Trigger Example | Resulting Branch |
|---|---|---|
| `Confirm_Identity` | "Yes, this is Rahul" | → `AUTH_PENDING` |
| `Promise_To_Pay` | "I'll pay by Friday" | → Branch A |
| `Already_Paid` | "I paid yesterday" | → Branch B |
| `Hardship_Claim` | "I lost my job" | → Branch C |
| `Dispute_Debt` | "This isn't my loan" | → Branch D |
| `Request_DNC` | "Stop calling me" | → Branch E |
| `Wrong_Person` | "No, wrong number" | → `CALL_ENDED` |

### 4.2 Entities

| Entity | Type | Format | Example |
|---|---|---|---|
| `PTP_Date` | Date | ISO-8601 | `2026-08-21` |
| `PTP_Amount` | Number | Decimal, INR | `8499` |
| `Hardship_Reason` | String | Free text | "Lost job, medical expense" |
| `Verification_Code` | String | 4 digits or birth year | `1234` |

---

## 5. Tool / API Specifications

All tools are registered in Vapi and routed to the mock webhook server. See `vapi/tool_definitions.json` for full JSON schemas.

| Tool | Purpose | Required Params |
|---|---|---|
| `verify_customer` | Authenticates caller before any debt disclosure | `account_id`, `verification_code` |
| `log_promise_to_pay` | Records PTP date & amount | `account_id`, `ptp_date`, `amount` |
| `send_payment_link` | Sends SMS/WhatsApp payment link | `account_id`, `channel` |
| `escalate_to_agent` | Routes hardship/dispute cases to human agent | `account_id`, `reason` |
| `mark_disposition` | Final call outcome logging | `account_id`, `status`, `notes` |

---

## 6. Auth & Data Safety Protocols

- **PII Masking:** Names are masked in logs (e.g., `Rahul S****`). Verification codes are never logged in plaintext — only a boolean match result.
- **Zero Pre-Auth Disclosure:** The words "overdue", "loan", "EMI", "amount", "Kapture Finance debt" are strictly forbidden in any agent utterance until `verify_customer` returns `verified: true`. This is enforced in the system prompt (see `vapi/system_prompt.txt`) and should be validated via automated transcript scanning post-call (see `tests/test_cases.json`, TC-001).
- **Data Retention:** Call recordings and transcripts should be retained per local financial data retention regulations and encrypted at rest.
- **No Third-Party Disclosure:** If verification fails or the person confirms they are not the target customer, no debt information is disclosed under any circumstance — the call is ended or the agent asks when the target customer will be available.

---

## 7. Compliance & Guardrails

- **RBI Fair Practices Code adherence:**
  - Calls only placed within the 08:00–19:00 local time window (enforced at the dialer/campaign level, not by the LLM).
  - No threatening, abusive, or coercive language — enforced via system prompt tone instructions and temperature 0.1 for consistency.
  - Instant DNC compliance — any opt-out request is logged and the call ends immediately (Branch E).
- **Hallucination Prevention:**
  - The agent cannot offer discounts, waivers, or settlements greater than a pre-configured threshold (e.g., 10%) — any such request is escalated to `escalate_to_agent`, never resolved autonomously.
  - The agent never invents account details, payment references, or dates not present in tool responses.
- **Grievance Redressal:** Disputes are always escalated to a human/grievance officer — the LLM never adjudicates a dispute.

---

## 8. Edge Cases Matrix

| Edge Case | Detection | Handling |
|---|---|---|
| Abusive user | Profanity/hostile language detected | 1 calm warning → soft hangup if repeated, disposition `NO_RESPONSE`/abuse flag |
| Silent user / voicemail | No speech input detected | 2 re-prompts, then hangup with `NO_RESPONSE` disposition |
| Mid-call language switch (English ↔ Hindi) | Transcript language shift detected by STT | Agent switches response language to match, retains state/entities |
| Verification fails repeatedly | 3 failed `verify_customer` attempts | End call politely, log `NO_RESPONSE`/failed-auth disposition, no debt ever disclosed |
| Wrong number | User denies being the target customer | Ask if target is reachable another time; log `WRONG_PERSON`; end call |
| Ambiguous PTP date | Entity extraction returns null/invalid date | Agent re-asks for clarification before calling `log_promise_to_pay` |
| User requests immediate settlement below threshold | Discount request > allowed % | Escalate via `escalate_to_agent(reason="SETTLEMENT_REQUEST")` |

---

## 9. Observability Metrics

| Metric | Definition | Target |
|---|---|---|
| **Containment Rate** | % of calls resolved without human escalation | > 70% |
| **PTP Rate** | % of calls ending in a valid, logged promise-to-pay | Track as KPI, no fixed target initially |
| **First Call Resolution (FCR)** | % of calls ending in a valid, non-ambiguous disposition | > 90% |
| **Average Latency** | Mean end-to-end round-trip per turn | < 1.2s |
| **Pre-Auth Leak Rate** | % of calls where a debt-related term appears before verification succeeds | 0% (hard compliance metric) |
| **Escalation Rate** | % of calls routed to `escalate_to_agent` | Track by reason (hardship vs dispute) |

Metrics should be captured per-call via Vapi's call analytics/webhook events and post-call transcript analysis, then aggregated in a dashboard (e.g., a simple spreadsheet or BI tool for the demo).

---

## 10. Future Enhancements

- Multi-language support beyond English/Hindi (regional languages).
- Sentiment analysis to dynamically adjust tone and trigger earlier escalation.
- Integration with a real CRM/loan management system instead of mock endpoints.
- A/B testing different negotiation strategies to optimize PTP rate.
- Real-time compliance monitoring dashboard flagging pre-auth disclosure risk in production.
