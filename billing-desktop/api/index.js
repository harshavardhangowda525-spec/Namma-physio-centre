// Vercel serverless entry for the online billing app. The server is bundled to
// dist-api/app.mjs during the build (scripts/build-api.mjs); /api/* is rewritten here.
import { getOnlineApp } from "../dist-api/app.mjs";

export default async function handler(req, res) {
  try {
    const app = await getOnlineApp();
    app(req, res);
  } catch (e) {
    console.error("[billing] startup failed", e);
    res.statusCode = 503;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: "The billing service is starting up or misconfigured. Please try again in a minute." }));
  }
}
