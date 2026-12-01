import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error("PORT must be an integer between 0 and 65535.");
}

const app = createApp();
app.listen(port, () => {
  const address = app.address();
  const boundPort = typeof address === "object" && address ? address.port : port;
  console.log(`Wallet API listening on http://localhost:${boundPort}`);
});
