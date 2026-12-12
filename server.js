
import express from "express";
import { Resend } from "resend";
import { createClient } from "@supabase/supabase-js";

const app = express();
app.use(express.json());

const resend = new Resend(process.env.RESEND_API_KEY);

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const EMAIL_TO = "santababa.project@gmail.com";
const EMAIL_FROM = "Solana Alerts <onboarding@resend.dev>";
const SOL_MINT = "So11111111111111111111111111111111111111112";

const EMAIL_INTERVAL = 15 * 60 * 1000;
const EMAIL_BATCH_SIZE = 100;

let emailSending = false;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

// Homepage
app.get("/", (req, res) => {
  res.send("Solana Trade Alerts is running!");
});


async function inspectPumpFunTransaction() {
  const signature =
    "2a9aKajmWvZSczskcScQXYD1gdT435f1LfALtNDq2HUSe96ydBYD4TEXxqcPkwUKXypqBwdcqkumwqRJDurnjFgz";

  try {
    const rpcUrl = process.env.HELIUS_WSS_URL.replace(
      /^wss:/,
      "https:"
    );

    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getTransaction",
        params: [
          signature,
          {
            encoding: "jsonParsed",
            maxSupportedTransactionVersion: 1
          }
        ]
      })
    });

    const result = await response.json();

    if (result.error || !result.result) {
      console.error("Transaction lookup failed:", result.error || "No result");
      return;
    }

    const message = result.result.transaction.message;

    console.log("PUMPFUN TRANSACTION INSPECTED:", signature);
    console.log("ACCOUNT KEYS:", JSON.stringify(message.accountKeys));
    console.log("TOP-LEVEL INSTRUCTIONS:", JSON.stringify(message.instructions));
    console.log("INNER INSTRUCTIONS:", JSON.stringify(result.result.meta?.innerInstructions));
  } catch (error) {
    console.error("Transaction inspection error:", error.message);
  }
}

// Helius webhook
app.post("/helius", async (req, res) => {
  try {
    console.log("HELIUS WEBHOOK RECEIVED:", new Date().toISOString());
    const transactions = Array.isArray(req.body)
      ? req.body
      : [req.body];
console.log("TRANSACTIONS RECEIVED:", transactions.length);

for (const tx of transactions) {
  console.log("TRANSACTION FIELDS:", Object.keys(tx));
  console.log("SIGNATURE:", tx.signature);
  console.log("TYPE:", tx.type);
  console.log("SIGNATURE:", tx.signature);
  console.log("SOURCE:", tx.source);
  console.log("TRANSACTION ERROR:", tx.transactionError);

  console.log(
    "INSTRUCTIONS:",
    JSON.stringify(tx.instructions ?? [], null, 2)
  );

  console.log(
    "EVENTS:",
    JSON.stringify(tx.events ?? {}, null, 2)
  );

  console.log(
    "ACCOUNT DATA:",
    JSON.stringify(tx.accountData ?? [], null, 2)
  );
}

    for (const tx of transactions) {
      if (tx.type !== "SWAP" || tx.transactionError) {
        continue;
      }

      if (tx.source && tx.source !== "PUMP_FUN") {
        continue;
      }

      const transfers = tx.tokenTransfers || [];

      const mints = [
        ...new Set(
          transfers
            .map((transfer) => transfer.mint)
            .filter(
              (mint) =>
                typeof mint === "string" &&
                mint.length >= 32 &&
                mint.length <= 44 &&
                mint !== SOL_MINT
            )
        )
      ];

      for (const mint of mints) {
        const tradeTime = tx.timestamp
          ? new Date(tx.timestamp * 1000).toISOString()
          : new Date().toISOString();

        // Save only genuinely new token addresses.
        const { error: insertError } = await supabase
          .from("detected_tokens")
          .insert({
            mint_address: mint,
            token_name: null,
            symbol: null,
            first_trade_at: tradeTime
          });

       if (insertError && insertError.code !== "23505") {
  console.error("Supabase insert error:", insertError);
  continue;
}

if (insertError && insertError.code === "23505") {
  console.log("Token already exists in detected_tokens:", mint);
} else {
  console.log("New token detected:", mint);
}

        console.log("New token detected:", mint);

        // Add the new token to the persistent email queue.
        const { error: queueError } = await supabase
          .from("token_email_queue")
          .insert({
            mint_address: mint,
            token_name: null,
            symbol: null,
            first_trade_at: tradeTime
          });

        if (queueError) {
          console.error("Email queue insert error:", queueError);
        } else {
          console.log("Token added to email queue:", mint);
        }
      }
    }

    res.status(200).send("Webhook processed");
  } catch (error) {
    console.error("Webhook processing error:", error);
    res.status(500).send("Error processing webhook");
  }
});

// Send one summary email containing up to 100 pending tokens.
async function sendSummaryEmail() {
  if (emailSending) {
    console.log("Previous email batch is still processing.");
    return;
  }

  emailSending = true;

  try {
    const { data: tokens, error: fetchError } = await supabase
      .from("token_email_queue")
      .select(
        "id,mint_address,token_name,symbol,first_trade_at,queued_at"
      )
      .is("sent_at", null)
      .order("queued_at", { ascending: true })
      .limit(EMAIL_BATCH_SIZE);

    if (fetchError) {
      console.error("Email queue read error:", fetchError);
      return;
    }

    if (!tokens || tokens.length === 0) {
      console.log("No pending token notifications.");
      return;
    }

    const rows = tokens.map((token) => {
      const name = escapeHtml(token.token_name || "Unknown");
      const symbol = escapeHtml(token.symbol || "N/A");
      const mint = escapeHtml(token.mint_address);
      const time = escapeHtml(token.first_trade_at || "N/A");

      return `
        <tr>
          <td>${name}</td>
          <td>${symbol}</td>
          <td>${mint}</td>
          <td>${time}</td>
          <td>
            <a href="https://pump.fun/coin/${encodeURIComponent(token.mint_address)}">
              View on Pump.fun
            </a>
          </td>
        </tr>
      `;
    }).join("");

    const html = `
      <h2>Solana Token Detection Summary</h2>
      <p>New unique tokens detected: <strong>${tokens.length}</strong></p>
      <p>These tokens were collected during the notification period.</p>
      <table border="1" cellpadding="7" cellspacing="0">
        <thead>
          <tr>
            <th>Token</th>
            <th>Symbol</th>
            <th>Mint Address</th>
            <th>First Trade</th>
            <th>Link</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p>Solana Trade Alerts</p>
    `;

    const { data, error: emailError } = await resend.emails.send({
      from: EMAIL_FROM,
      to: [EMAIL_TO],
      subject: `${tokens.length} New Solana Tokens Detected`,
      html
    });

    if (emailError) {
      console.error("Summary email failed:", emailError);
      return;
    }

    if (!data?.id) {
      console.error("Email response did not include a message ID.");
      return;
    }

    console.log("Summary email accepted by Resend:", data.id);

    // Mark tokens as sent only after Resend accepts the email.
    const tokenIds = tokens.map((token) => token.id);

    const { error: updateError } = await supabase
      .from("token_email_queue")
      .update({ sent_at: new Date().toISOString() })
      .in("id", tokenIds)
      .is("sent_at", null);

    if (updateError) {
      console.error("Could not mark email queue records as sent:", updateError);
    } else {
      console.log(
        "Summary email processed. Tokens marked as sent:",
        tokens.length
      );
    }
  } catch (error) {
    console.error("Summary email processing error:", error);
  } finally {
    emailSending = false;
  }
}



 
function decodeBase58(value) {
  const alphabet =
    "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

  let number = 0n;

  for (const char of value) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) return null;
    number = number * 58n + BigInt(digit);
  }

  let hex = number.toString(16);
  if (hex.length % 2) hex = "0" + hex;

  const leadingZeros = value.match(/^1*/)?.[0].length || 0;
  const decoded = number === 0n
    ? Buffer.alloc(0)
    : Buffer.from(hex, "hex");

  return Buffer.concat([
    Buffer.alloc(leadingZeros),
    decoded
  ]);
}

// Raw Helius webhook: Pump.fun creation detection (logging only)
app.post("/helius-raw", async (req, res) => {
  const transactions = Array.isArray(req.body)
    ? req.body
    : [req.body];

  const PUMP_PROGRAM =
    "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";

  const CREATE_DISCRIMINATOR = [
    24, 30, 200, 40, 5, 28, 7, 119
  ];

  const CREATE_V2_DISCRIMINATOR = [
    214, 144, 76, 236, 95, 139, 49, 180
  ];

  console.log("RAW HELIUS WEBHOOK RECEIVED");
console.log("REQUEST BODY TYPE:", typeof req.body);
console.log("REQUEST BODY IS ARRAY:", Array.isArray(req.body));
console.log("REQUEST BODY:", JSON.stringify(req.body).slice(0, 3000));
  for (const tx of transactions) {
    if (tx?.meta?.err) {
      console.log("Failed transaction ignored.");
      continue;
    }

    const message = tx?.transaction?.message;
    const staticAccountKeys = message?.accountKeys || [];
const loadedAddresses = tx?.meta?.loadedAddresses || {};

const accountKeys = [
  ...staticAccountKeys,
  ...(loadedAddresses.writable || []),
  ...(loadedAddresses.readonly || [])
];
    const instructions = message?.instructions || [];

    const getAddress = (index) => {
      const key = accountKeys[index];

      if (typeof key === "string") return key;
      return key?.pubkey || key?.toBase58?.() || null;
    };

    for (const instruction of instructions) {
      const programId = getAddress(instruction.programIdIndex);

      if (programId !== PUMP_PROGRAM) continue;

      if (typeof instruction.data !== "string") continue;

      const data = decodeBase58(instruction.data);

      if (!data || data.length < 8) continue;

      const discriminator = [...data.subarray(0, 8)];

      let instructionName = null;

      if (
        discriminator.every(
          (byte, i) => byte === CREATE_DISCRIMINATOR[i]
        )
      ) {
        instructionName = "create";
      } else if (
        discriminator.every(
          (byte, i) => byte === CREATE_V2_DISCRIMINATOR[i]
        )
      ) {
        instructionName = "create_v2";
      }

      if (!instructionName) continue;

      const mintIndex = instruction.accounts?.[0];
      const mint = getAddress(mintIndex);

      if (!mint) {
        console.log("Creation instruction found, but mint is missing.");
        continue;
      }

    
const tokenTime = tx.blockTime
  ? new Date(tx.blockTime * 1000).toISOString()
  : new Date().toISOString();

const { error: detectedError } = await supabase
  .from("detected_tokens")
  .upsert(
    {
      mint_address: mint,
      token_name: null,
      symbol: null,
      first_trade_at: tokenTime
    },
    {
      onConflict: "mint_address",
      ignoreDuplicates: true
    }
  );

if (detectedError) {
  console.error("Detected token database error:", detectedError);
  continue;
}

const { error: queueError } = await supabase
  .from("token_email_queue")
  .upsert(
    {
      mint_address: mint,
      token_name: null,
      symbol: null,
      first_trade_at: tokenTime
    },
    {
      onConflict: "mint_address",
      ignoreDuplicates: true
    }
  );

if (queueError) {
  console.error("Pump.fun email queue error:", queueError);
  continue;
}

console.log("PUMPFUN TOKEN CREATION SAVED!");
console.log("INSTRUCTION:", instructionName);
console.log("MINT ADDRESS:", mint);
console.log("TRANSACTION SIGNATURE:", tx.transaction?.signatures?.[0]);
console.log("BLOCK TIME:", tx.blockTime);

    }
  }

  res.status(200).send("Raw webhook processed");
});



const PORT = process.env.PORT || 3000;
app.listen(PORT, async () => {

  console.log(`Server running on port ${PORT}`);

  // Verify database access.
  const { count, error } = await supabase
    .from("detected_tokens")
    .select("mint_address", {
      count: "exact",
      head: true
    });

  if (error) {
    console.error("Supabase connection check failed:", error.message);
  } else {
    console.log(
      "Supabase connection successful. Token records:",
      count
    );
  }

  console.log("Email summary interval: 15 minutes.");
  console.log("Maximum tokens per summary email:", EMAIL_BATCH_SIZE);

  // Check for pending email notifications every 15 minutes.
  setInterval(() => {
    sendSummaryEmail();
  }, EMAIL_INTERVAL);
});
