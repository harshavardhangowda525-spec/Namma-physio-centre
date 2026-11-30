import type { IncomingMessage, ServerResponse } from "node:http";
import { getOnlineApp } from "../server/app";

/**
 * Vercel serverless entry for the online billing app. All /api/* requests are rewritten here
 * (see vercel.json); the built React app in dist/ is served as static files.
 */
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const app = await getOnlineApp();
    app(req as never, res as never);
  } catch (e) {
    console.error("[billing] startup failed", e);
    res.statusCode = 503;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: "The billing service is starting up or misconfigured. Please try again in a minute." }));
  }
}
