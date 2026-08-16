require('dotenv').config();
const express = require('express');
const cors = require('cors');
const app = express();

app.use(cors());
app.use(express.json());

// -----------------------------------------------------------------------
// In-memory "database" for the demo. Replace with a real DB in production.
// -----------------------------------------------------------------------
const CUSTOMER_RECORDS = {
  'ACC-88392': {
    name: 'Rahul Sharma',
    validCodes: ['1234', '1995'], // last 4 digits of PAN OR birth year
    overdueAmount: 8499,
    daysPastDue: 12,
  },
};

const callLogs = []; // stores dispositions / PTPs for the demo dashboard

function maskName(name) {
  if (!name) return '';
  const parts = name.split(' ');
  return parts
    .map((p, i) => (i === 0 ? p : p.charAt(0) + '*'.repeat(Math.max(p.length - 1, 1))))
    .join(' ');
}

// -----------------------------------------------------------------------
// Health check
// -----------------------------------------------------------------------
app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'Kapture Collections Mock Webhook Server' });
});

app.get('/logs', (req, res) => {
  res.json({ count: callLogs.length, logs: callLogs });
});

// -----------------------------------------------------------------------
// Main Webhook Endpoint for Vapi
// -----------------------------------------------------------------------
app.post('/webhook', (req, res) => {
  const { message } = req.body || {};

  if (message && message.type === 'tool-calls') {
    const toolCall = message.toolCalls[0];
    const { name, arguments: args } = toolCall.function;
    const callId = toolCall.id;

    console.log(`[Tool Call Received]: ${name}`, args);

    let result = {};

    switch (name) {
      case 'verify_customer': {
        const record = CUSTOMER_RECORDS[args.account_id];
        if (record && record.validCodes.includes(String(args.verification_code).trim())) {
          result = {
            verified: true,
            customer_name: record.name,
            message: 'Identity verified successfully.',
          };
        } else {
          result = { verified: false, message: 'Verification failed. Incorrect code.' };
        }
        console.log(
          `[Auth Result] account=${args.account_id} name=${maskName(
            result.customer_name
          )} verified=${result.verified}`
        );
        break;
      }

      case 'log_promise_to_pay': {
        const ptpId = `PTP-${Math.floor(1000 + Math.random() * 9000)}`;
        result = {
          success: true,
          ptp_id: ptpId,
          confirmed_date: args.ptp_date,
          amount: args.amount,
        };
        callLogs.push({
          type: 'PTP',
          account_id: args.account_id,
          ptp_id: ptpId,
          date: args.ptp_date,
          amount: args.amount,
          timestamp: new Date().toISOString(),
        });
        break;
      }

      case 'send_payment_link': {
        result = {
          success: true,
          message: `Payment link sent successfully via ${args.channel} to registered mobile number.`,
        };
        break;
      }

      case 'escalate_to_agent': {
        result = {
          success: true,
          escalation_id: `ESC-${Math.floor(1000 + Math.random() * 9000)}`,
          reason: args.reason,
          message: 'Case escalated to human agent / grievance desk.',
        };
        callLogs.push({
          type: 'ESCALATION',
          account_id: args.account_id,
          reason: args.reason,
          timestamp: new Date().toISOString(),
        });
        break;
      }

      case 'mark_disposition': {
        result = {
          success: true,
          disposition_logged: args.status,
          timestamp: new Date().toISOString(),
        };
        callLogs.push({
          type: 'DISPOSITION',
          account_id: args.account_id,
          status: args.status,
          notes: args.notes || '',
          timestamp: new Date().toISOString(),
        });
        break;
      }

      default:
        result = { success: false, message: 'Unknown function call' };
    }

    // Return format required by Vapi Tool Call response
    return res.status(200).json({
      results: [
        {
          toolCallId: callId,
          result: JSON.stringify(result),
        },
      ],
    });
  }

  // Fallback response for other Vapi event notifications (status updates, end-of-call reports, etc.)
  return res.status(200).json({ status: 'acknowledged' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Kapture Mock Collections Webhook Server running on port ${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/`);
  console.log(`Webhook endpoint: http://localhost:${PORT}/webhook`);
});
