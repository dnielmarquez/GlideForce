import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { sendClassReminderEmail, sendStarsExpiringEmail } from '@/lib/email';

export const dynamic = 'force-dynamic';

const EXPIRY_NOTICE_DAYS = 7;

/**
 * 1. Expires due star lots (idempotent; pg_cron normally does this hourly).
 * 2. Emails members whose stars expire within EXPIRY_NOTICE_DAYS, once per lot.
 * Errors are logged and never break the class-reminder cron.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function processStarExpirations(adminSupabase: any) {
  let lotsExpired = 0;
  let expiryEmailsSent = 0;

  try {
    const { data: expiredCount, error: expErr } = await adminSupabase.rpc('expire_star_lots');
    if (expErr) console.error('[CronReminders] expire_star_lots failed:', expErr);
    else lotsExpired = expiredCount ?? 0;

    const now = new Date();
    const limit = new Date(now.getTime() + EXPIRY_NOTICE_DAYS * 86_400_000);

    const { data: lots, error: lotsErr } = await adminSupabase
      .from('star_lots')
      .select('id, member_id, remaining, expires_at')
      .gt('remaining', 0)
      .is('expiry_notified_at', null)
      .not('expires_at', 'is', null)
      .gt('expires_at', now.toISOString())
      .lte('expires_at', limit.toISOString())
      .order('expires_at', { ascending: true });

    if (lotsErr) throw lotsErr;

    // Group by member: one email with the total and the earliest expiry date
    const byMember = new Map<string, { ids: string[]; amount: number; expiresAt: string }>();
    for (const lot of lots ?? []) {
      const entry = byMember.get(lot.member_id);
      if (entry) {
        entry.ids.push(lot.id);
        entry.amount += lot.remaining;
      } else {
        byMember.set(lot.member_id, { ids: [lot.id], amount: lot.remaining, expiresAt: lot.expires_at });
      }
    }

    for (const [memberId, info] of byMember) {
      const sent = await sendStarsExpiringEmail(memberId, info.amount, info.expiresAt);
      if (!sent) continue;

      const { error: markErr } = await adminSupabase
        .from('star_lots')
        .update({ expiry_notified_at: new Date().toISOString() })
        .in('id', info.ids);
      if (markErr) console.error(`[CronReminders] Failed to mark lots notified for ${memberId}:`, markErr);
      expiryEmailsSent++;
    }
  } catch (err) {
    console.error('[CronReminders] Star expiration processing failed:', err);
  }

  return { lots_expired: lotsExpired, expiry_emails_sent: expiryEmailsSent };
}

export async function GET(request: NextRequest) {
  // 1. Security Check
  const authHeader = request.headers.get('Authorization');
  const cronSecret = process.env.CRON_SECRET;

  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const adminSupabase = createAdminClient() as any;

  try {
    // 2. Query bookings that are confirmed and reminder has not been sent yet
    const { data: bookings, error: bErr } = await adminSupabase
      .from('bookings')
      .select(`
        id,
        member_id,
        machine_id,
        machines ( label ),
        class_sessions (
          id,
          title,
          date,
          start_time,
          duration_minutes,
          instructors ( name )
        )
      `)
      .eq('status', 'confirmed')
      .eq('reminder_sent', false);

    if (bErr) throw bErr;

    // Colombia America/Bogota is UTC-5 all year round
    // Calculate current Colombia date string YYYY-MM-DD
    const bogotaDateStr = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString().split('T')[0];
    const remindersToSend = [];

    // 3. Filter bookings scheduled for today in Colombia Time (UTC-5)
    if (bookings && bookings.length > 0) {
      for (const b of bookings) {
        const session = b.class_sessions;
        if (!session) continue;

        if (session.date === bogotaDateStr) {
          remindersToSend.push(b);
        }
      }
    }

    let successCount = 0;

    // 4. Send emails and update status
    for (const b of remindersToSend) {
      const session = b.class_sessions;
      const machineLabel = b.machines?.label || null;

      try {
        await sendClassReminderEmail(b.member_id, session, machineLabel);

        // Update database to mark reminder as sent
        const { error: updErr } = await adminSupabase
          .from('bookings')
          .update({ reminder_sent: true })
          .eq('id', b.id);

        if (updErr) {
          console.error(`[CronReminders] Failed to update booking ${b.id} reminder_sent state:`, updErr);
        } else {
          successCount++;
        }
      } catch (sendErr) {
        console.error(`[CronReminders] Failed to process reminder for booking ${b.id}:`, sendErr);
      }
    }

    // 5. Star expiration (backup for pg_cron) + "expiring in 7 days" emails
    const starStats = await processStarExpirations(adminSupabase);

    return NextResponse.json({
      success: true,
      processed: remindersToSend.length,
      sent_successfully: successCount,
      ...starStats,
    });

  } catch (error: any) {
    console.error('[CronReminders] Error running reminders cron:', error);
    return NextResponse.json({ error: error?.message || 'Internal Server Error' }, { status: 500 });
  }
}
