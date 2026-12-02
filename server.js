
import express from "express";
import { Resend } from "resend";

const app = express();
app.use(express.json());

const resend = new Resend(process.env.RESEND_API_KEY);

app.get("/", (req, res) => {
  res.send("Solana Trade Alerts is running!");
});

app.post("/helius", async (req, res) => {
  try {
    const data = req.body;

    console.log("Helius notification received:", data);

    const result = await resend.emails.send({
      from: "Solana Alerts <onboarding@resend.dev>",
      to: ["santababa.project@gmail.com"],
      subject: "Solana Trade Alert - New Activity",
      html: `
        <h2>Solana Trade Alert</h2>
        <p>A new Solana notification was received.</p>
        <pre>${JSON.stringify(data, null, 2)}</pre>
      `
    });

    console.log("Email result:", result);

    res.status(200).send("Notification received");
  } catch (error) {
    console.error("Notification error:", error);
    res.status(500).send("Error processing notification");
  }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
