
import express from "express";

const app = express();
app.use(express.json());

app.get("/", (req, res) => {
  res.send("Solana Trade Alerts is running!");
});

app.post("/helius", (req, res) => {
  const transactions = req.body;
  console.log("Helius notification received:", transactions);
  res.status(200).send("Received");
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
