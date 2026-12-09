import { NextResponse } from "next/server";
import { z } from "zod";
import {
  approveAppointmentWorkflow,
  declineOrCancelWorkflow,
  inferDefaultTimeSlot,
  markCompletedWorkflow,
} from "@/lib/appointment-workflow";
import { getRequestByReference, StorageUnavailableError, toSyncedInquiry } from "@/lib/db";
import { verifySyncBearer } from "@/lib/inquiry-sync";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

const decideSchema = z.object({
  reference: z.string().trim().min(3).max(64),
  decision: z.enum(["confirm", "decline", "cancel", "complete"]),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  time: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  durationMinutes: z.number().int().min(15).max(180).optional(),
  message: z.string().max(500).nullable().optional(),
  actor: z.string().trim().max(80).optional(),
});

export async function POST(req: Request) {
  if (!rateLimit(`sync-decide:${clientIp(req.headers)}`, 60, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429, headers: NO_STORE });
  }

  const authorized = await verifySyncBearer(req.headers.get("authorization"));
  if (!authorized) {
    return NextResponse.json({ error: "Unauthorized sync token" }, { status: 401, headers: NO_STORE });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  const parsed = decideSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid decision payload" },
      { status: 400, headers: NO_STORE },
    );
  }

  const d = parsed.data;
  try {
    const appt = await getRequestByReference(d.reference);
    if (!appt) {
      return NextResponse.json({ error: "Website appointment not found" }, { status: 404, headers: NO_STORE });
    }

    const actor = d.actor ? `billing:${d.actor}` : "billing_software";

    if (d.decision === "confirm") {
      const targetDate = d.date || appt.confirmed_date || appt.proposed_date || appt.preferred_date;
      const targetTime =
        d.time || appt.confirmed_time || appt.proposed_time || inferDefaultTimeSlot(appt.preferred_time);
      const res = await approveAppointmentWorkflow({
        appointmentId: appt.id,
        date: targetDate,
        time: targetTime,
        durationMinutes: d.durationMinutes ?? appt.duration_minutes ?? 45,
        message: d.message ?? null,
        actor,
      });
      if (!res.ok) {
        return NextResponse.json({ error: res.error }, { status: 409, headers: NO_STORE });
      }
      return NextResponse.json(
        {
          ok: true,
          inquiry: toSyncedInquiry(res.updated),
          emailSent: res.emailSent,
          emailNote: res.emailNote ?? null,
          alreadyConfirmed: Boolean(res.alreadyConfirmed),
        },
        { status: 200, headers: NO_STORE },
      );
    }

    if (d.decision === "complete") {
      const res = await markCompletedWorkflow({ appointmentId: appt.id, actor });
      if (!res.ok) {
        return NextResponse.json({ error: res.error }, { status: 409, headers: NO_STORE });
      }
      return NextResponse.json(
        { ok: true, inquiry: toSyncedInquiry(res.updated), emailSent: false, emailNote: null },
        { status: 200, headers: NO_STORE },
      );
    }

    const res = await declineOrCancelWorkflow({
      appointmentId: appt.id,
      kind: d.decision === "decline" ? "decline" : "cancel",
      reason: d.message ?? null,
      actor,
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 409, headers: NO_STORE });
    }
    return NextResponse.json(
      {
        ok: true,
        inquiry: toSyncedInquiry(res.updated),
        emailSent: res.emailSent,
        emailNote: res.emailNote ?? null,
      },
      { status: 200, headers: NO_STORE },
    );
  } catch (e) {
    console.error("[inquiry-decide] failed", e instanceof StorageUnavailableError ? e.message : e);
    return NextResponse.json(
      { error: "Website appointment storage is temporarily unavailable" },
      { status: 503, headers: NO_STORE },
    );
  }
}
