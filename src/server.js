import { openDatabase } from './db.js';
import { createApp } from './app.js';
import { createWallet } from './wallet.js';

const db = openDatabase();
const app = createApp(createWallet(db));
const port = Number(process.env.PORT || 3000);
app.listen(port, '0.0.0.0', () => console.log(`SafeAI Wallet listening on http://localhost:${port}`));

function shutdown() {
  app.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
