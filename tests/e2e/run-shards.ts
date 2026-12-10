// Uso: npm run test:e2e:shards -- [--shards=4] [args de playwright test]
// Ver tests/e2e/shards.ts (GOZS-1287).
import { runShards } from "./shards";

runShards(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
