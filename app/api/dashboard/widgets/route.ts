import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAccess } from '@/src/lib/api-guard';
import { verifyLevel2Access, writeDatabaseAuditLog } from '@/src/lib/auth-server';
import { buildApiError } from '@/src/db/validation';
import {
  buildDashboardWidgetsSummary,
  getDashboardWidgetLayoutServer,
  saveDashboardWidgetLayoutServer,
  type DashboardDeviceClass,
} from '@/src/lib/dashboard-widgets';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const DeviceClassSchema = z.enum(['desktop', 'mobile']);

const SaveLayoutSchema = z.object({
  deviceClass: DeviceClassSchema,
  widgets: z
    .array(
      z.object({
        id: z.enum([
          'needs_attention',
          'next_7_days',
          'pinned',
          'recent',
          'net_worth_trend',
          'month_spend',
          'cloud_cost_budget',
          'system_health',
        ]),
        visible: z.boolean(),
        span: z.enum(['half', 'full']).optional(),
      }),
    )
    .min(1)
    .max(20),
});

export async function GET(req: NextRequest) {
  const guard = await requireApiAccess(req, {
    level: 1,
    routeKey: 'dashboard:widgets:read',
    maxPerMinute: 120,
  });
  if (!guard.ok) return guard.response;

  try {
    const rawDevice = req.nextUrl.searchParams.get('deviceClass') ?? 'desktop';
    const parsedDevice = DeviceClassSchema.safeParse(rawDevice);
    const deviceClass: DashboardDeviceClass = parsedDevice.success ? parsedDevice.data : 'desktop';

    const level2 = await verifyLevel2Access(guard.session.sid, { touchActivity: false });
    const [layout, summary] = await Promise.all([
      getDashboardWidgetLayoutServer(deviceClass),
      buildDashboardWidgetsSummary({ level2Unlocked: level2.unlocked }),
    ]);

    return NextResponse.json(
      { ok: true, deviceClass, layout: layout.widgets, updatedAt: layout.updatedAt, summary },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[api/dashboard/widgets] GET error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Unable to load dashboard widgets.'),
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function PUT(req: NextRequest) {
  const guard = await requireApiAccess(req, {
    level: 1,
    requireCsrf: true,
    routeKey: 'dashboard:widgets:write',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  try {
    const raw = await req.json();
    const parsed = SaveLayoutSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        buildApiError(
          'VALIDATION_ERROR',
          'Invalid dashboard widget layout.',
          parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        ),
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const saved = await saveDashboardWidgetLayoutServer(
      parsed.data.deviceClass,
      parsed.data.widgets,
    );

    await writeDatabaseAuditLog({
      actor: guard.session.role,
      action: 'dashboard.widgets.save',
      target: saved.deviceClass,
      ip: guard.ip,
      meta: {
        deviceClass: saved.deviceClass,
        visibleCount: saved.widgets.filter((w) => w.visible).length,
      },
    });

    return NextResponse.json(
      { ok: true, deviceClass: saved.deviceClass, layout: saved.widgets, updatedAt: saved.updatedAt },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[api/dashboard/widgets] PUT error:', err);
    return NextResponse.json(
      buildApiError('INTERNAL_ERROR', 'Unable to save dashboard widget layout.'),
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
