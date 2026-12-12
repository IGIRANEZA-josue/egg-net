// TEMPORARY diagnostic. Prints the *shape* of DATABASE_URL into the deployment
// build log so a misconfigured deployment can be diagnosed without ever
// revealing the secret. Runs from the npm `prebuild` hook, so it is active for
// `npm run build` (Vercel and CI) and does nothing else.
//
// Delete this file and the "prebuild" script once the database is confirmed.
const raw = process.env.DATABASE_URL;

function maskUser(user) {
  if (!user) return "(none)";
  // postgres.<project-ref> -> postgres.<ref>; any other name is reported as-is
  // because it is a role name, not a credential.
  if (user.startsWith("postgres.")) return "postgres.<ref>";
  return user;
}

if (!raw) {
  console.log("[db-url-probe] DATABASE_URL is NOT SET");
} else if (raw.trim() === "") {
  console.log("[db-url-probe] DATABASE_URL is set but EMPTY");
} else {
  const placeholders = ["[YOUR-PASSWORD]", "[YOUR_PASSWORD]", "<password>", "YOUR-PASSWORD"];
  const found = placeholders.find((token) => raw.includes(token));
  try {
    const url = new URL(raw);
    console.log(
      "[db-url-probe] " +
        JSON.stringify({
          protocol: url.protocol,
          host: url.hostname,
          port: url.port || "(default)",
          user: maskUser(url.username),
          hasPassword: url.password.length > 0,
          passwordLength: url.password.length,
          placeholderToken: found ?? null,
          database: url.pathname.replace(/^\//, "") || "(none)",
        })
    );
  } catch {
    console.log(
      "[db-url-probe] DATABASE_URL is not a parseable URL " +
        JSON.stringify({ length: raw.length, placeholderToken: found ?? null })
    );
  }
}
