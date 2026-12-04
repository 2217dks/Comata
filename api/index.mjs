// Replaced by the Vercel build step, which bundles the API from src/vercel.ts.
export default function handler(_req, res) {
  res.statusCode = 503;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ error: "API build missing." }));
}
