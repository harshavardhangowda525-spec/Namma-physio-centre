import { Router } from "express";
import { z } from "zod";
import { requirePerm } from "../auth";
import type { Ctx } from "../context";
import {
  connectWebsiteSync,
  decideWebsiteInquiry,
  disconnectWebsiteSync,
  getInquirySyncStatus,
  listLocalInquiries,
  maybeSyncInquiriesThrottled,
  receiveInquiryWebhook,
  syncInquiriesNow,
} from "../inquiry-sync";

/** Webhook endpoint authenticated via shared sync Bearer token. */
export function inquiryWebhookRoutes(ctx: Ctx) {
  const r = Router();
  r.post("/inquiries/webhook", async (req, res) => {
    const result = await receiveInquiryWebhook(ctx, req.headers.authorization, req.body);
    res.status(201).json({ ok: true, added: result.added });
  });
  return r;
}

export function inquiryRoutes(ctx: Ctx) {
  const r = Router();

  r.get("/inquiries", requirePerm("inquiries.read"), async (req, res) => {
    await maybeSyncInquiriesThrottled(ctx, 15_000);
    const [{ items, total }, sync] = await Promise.all([
      listLocalInquiries(ctx.db, {
        q: typeof req.query.q === "string" ? req.query.q : undefined,
        visitType: typeof req.query.visitType === "string" ? req.query.visitType : undefined,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        limit: req.query.limit ? Number(req.query.limit) : 200,
      }),
      getInquirySyncStatus(ctx),
    ]);
    res.json({ items, total, sync });
  });

  r.get("/inquiries/status", requirePerm("inquiries.read"), async (_req, res) => {
    res.json(await getInquirySyncStatus(ctx));
  });

  r.post("/inquiries/sync", requirePerm("inquiries.read"), async (_req, res) => {
    const result = await syncInquiriesNow(ctx);
    res.json(result);
  });

  r.post("/inquiries/:reference/decide", requirePerm("appointments.write"), async (req, res) => {
    const reference = String(req.params.reference ?? "").trim();
    const d = z
      .object({
        decision: z.enum(["confirm", "decline", "cancel", "complete"]),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date").optional(),
        time: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM time").optional(),
        durationMinutes: z.number().int().min(10).max(240).optional(),
        message: z.string().trim().max(500).optional().nullable(),
      })
      .parse(req.body);
    const result = await decideWebsiteInquiry(ctx, req.user!, {
      reference,
      ...d,
    });
    res.json(result);
  });

  r.post("/inquiries/connect", requirePerm("settings.write"), async (req, res) => {
    const d = z
      .object({
        websiteUrl: z.string().trim().min(1).max(300),
        password: z.string().max(200).optional(),
        token: z.string().max(500).optional(),
      })
      .parse(req.body);
    const result = await connectWebsiteSync(ctx, d, req.user!);
    res.json(result);
  });

  r.post("/inquiries/disconnect", requirePerm("settings.write"), async (req, res) => {
    res.json({ status: await disconnectWebsiteSync(ctx, req.user!) });
  });

  return r;
}
