/**
 * Local PostgreSQL for development and tests.
 *
 * The sandbox has no system PostgreSQL and no root, so this starts the real
 * PostgreSQL server shipped by the `embedded-postgres` package. It is a normal
 * server on 127.0.0.1:55432 with a data directory in `.pgdata/`. Nothing here is
 * used in production: production sets DATABASE_URL to a managed PostgreSQL.
 */
import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";

const port = Number(process.env.PG_PORT ?? 55432);
const databaseDir = process.env.PG_DATA_DIR ?? "./.pgdata";
const database = process.env.PG_DATABASE ?? "workforce";

const pg = new EmbeddedPostgres({
  databaseDir,
  user: "postgres",
  password: "postgres",
  port,
  persistent: true,
});

if (!existsSync(`${databaseDir}/PG_VERSION`)) {
  await pg.initialise();
}

await pg.start();

try {
  await pg.createDatabase(database);
  console.log(`created database ${database}`);
} catch {
  console.log(`database ${database} already exists`);
}

console.log(`postgres ready on 127.0.0.1:${port} (db ${database})`);

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

// Keep the server process alive.
setInterval(() => {}, 60_000);
