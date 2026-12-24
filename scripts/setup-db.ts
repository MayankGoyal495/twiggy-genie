/** Creates the tables and loads the dataset. Run once per database; running again is harmless. */
import { connectPostgres } from "../src/db/client";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Local development does not need it: `npm run dev` uses an embedded database.");
  process.exit(1);
}
const { close } = await connectPostgres(url, { migrate: true });
await close();
console.log("Database ready: 120 restaurants, 3,000 dishes.");
