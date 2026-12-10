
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
const SOL_MINT = "So11111111111111111111111111111111111111112";

app.get("/", (req, res) => {
  res.send("Solana Trade Alerts is running!");
});

app.post("/helius", async (req, res) => {
  try {
    const transactions = Array.isArray(req.body)
      ? req.body
      : [req.body];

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

        // Save the token only if its mint address is new.
        const { error: insertError } = await supabase
          .from("detected_tokens")
          .insert({
            mint_address: mint,
            token_name: null,
            symbol: null,
            first_trade_at: tradeTime
          });

        // A duplicate mint address means this token was already detected.
        if (insertError) {
          if (insertError.code === "23505") {
            console.log("Duplicate token ignored:", mint);
            continue;
          }

          console.error("Supabase insert error:", insertError);
          continue;
        }

        console.log("New token detected:", mint);

        try {
          const result = await resend.emails.send({
            from: "Solana Alerts <onboarding@resend.dev>",
            to: [EMAIL_TO],
            subject: "New Pump.fun Token Detected",
            html: `
              <h2>New Solana Token Detected</h2>
              <p><strong>Mint address:</strong> ${mint}</p>
              <p><strong>First detected trade:</strong> ${tradeTime}</p>
              <p>
                <a href="https://pump.fun/coin/${mint}">
                  View token on Pump.fun
                </a>
              </p>
            `
          });

          console.log("Email result:", result);
        } catch (emailError) {
          console.error("Email sending failed:", emailError);
        }
      }
    }

    res.status(200).send("Webhook processed");
  } catch (error) {
    console.error("Webhook processing error:", error);
    res.status(500).send("Error processing webhook");
  }
});

const PORT = process.env.PORT || 3000;


app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);

  // Test Supabase database connection
  (async () => {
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
  })();
});

