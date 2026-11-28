import type { Db } from 'mongodb';

export const LUCAS_M_2025_MIGRATION_ID = 'one_time_2025_lucas_m_v1';
export const LUCAS_M_UPDATER_NAME = 'Lucas M.';

// Matches YYYY-MM-DD / YYYY-MM-DD HH:mm / ISO strings with year >= 2025
const YEAR_2025_OR_LATER_REGEX = /^(202[5-9]|20[3-9]\d|[3-9]\d{3})(?:\b|[-\sT])/;
const START_OF_2025_UTC = new Date('2025-01-01T00:00:00.000Z');
const STALE_LOCK_MS = 60_000;

export interface LucasMigrationResult {
  ran: boolean;
  alreadyCompleted: boolean;
  counts?: {
    mortgages: number;
    permits: number;
    carriers: number;
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One-time atomic MongoDB migration that sets LastUpdatedBy = "Lucas M."
 * on existing records dated on or after January 1, 2025 across `mortgages`,
 * `permits`, and `carriers`, while leaving pre-2025 records (e.g., 2020-01-01)
 * completely untouched.
 *
 * Tracked via a lock document in `meta` so it executes exactly once per database
 * and never acts as a permanent runtime display or write override.
 */
export async function runOneTimeLucas2025Migration(
  db: Db,
  options?: { force?: boolean; dryRun?: boolean }
): Promise<LucasMigrationResult> {
  const metaCol = db.collection('meta');
  const force = Boolean(options?.force);
  const dryRun = Boolean(options?.dryRun);

  const dateFilter = {
    $or: [
      { LastUpdated: { $regex: YEAR_2025_OR_LATER_REGEX } },
      { LastUpdated: { $gte: START_OF_2025_UTC } }
    ]
  };

  const filter = force
    ? dateFilter
    : {
        $and: [
          dateFilter,
          {
            $or: [
              { LastUpdatedBy: { $exists: false } },
              { LastUpdatedBy: null },
              { LastUpdatedBy: '' },
              { LastUpdatedBy: { $regex: /^\s*$/ } }
            ]
          }
        ]
      };

  if (dryRun) {
    const [mortgages, permits, carriers] = await Promise.all([
      db.collection('mortgages').countDocuments(filter),
      db.collection('permits').countDocuments(filter),
      db.collection('carriers').countDocuments(filter)
    ]);
    return {
      ran: false,
      alreadyCompleted: false,
      counts: { mortgages, permits, carriers }
    };
  }

  if (!force) {
    const existing = await metaCol.findOne({ _id: LUCAS_M_2025_MIGRATION_ID as unknown as any });
    if (existing && existing.status === 'completed') {
      return { ran: false, alreadyCompleted: true };
    }

    let lockAcquired = false;
    try {
      await metaCol.insertOne({
        _id: LUCAS_M_2025_MIGRATION_ID as unknown as any,
        status: 'running',
        startedAt: new Date().toISOString()
      });
      lockAcquired = true;
    } catch (err: any) {
      if (!(err && (err.code === 11000 || String(err.message || '').includes('E11000')))) {
        throw err;
      }
    }

    if (!lockAcquired) {
      // Another isolate/process holds the lock — check if stale or wait briefly for completion
      for (let attempt = 0; attempt < 10; attempt++) {
        const current = await metaCol.findOne({ _id: LUCAS_M_2025_MIGRATION_ID as unknown as any });
        if (!current) break;
        if (current.status === 'completed') {
          return { ran: false, alreadyCompleted: true };
        }
        const startedMs = current.startedAt ? Date.parse(String(current.startedAt)) : 0;
        if (startedMs && Date.now() - startedMs > STALE_LOCK_MS) {
          const reclaimed = await metaCol.updateOne(
            {
              _id: LUCAS_M_2025_MIGRATION_ID as unknown as any,
              status: 'running',
              startedAt: current.startedAt
            },
            { $set: { startedAt: new Date().toISOString() } }
          );
          if (reclaimed.modifiedCount === 1) {
            lockAcquired = true;
            break;
          }
        }
        await sleep(150);
      }

      if (!lockAcquired) {
        return { ran: false, alreadyCompleted: true };
      }
    }
  }

  try {
    const update = { $set: { LastUpdatedBy: LUCAS_M_UPDATER_NAME } };
    const [mRes, pRes, cRes] = await Promise.all([
      db.collection('mortgages').updateMany(filter, update),
      db.collection('permits').updateMany(filter, update),
      db.collection('carriers').updateMany(filter, update)
    ]);

    const counts = {
      mortgages: mRes.modifiedCount,
      permits: pRes.modifiedCount,
      carriers: cRes.modifiedCount
    };

    await metaCol.updateOne(
      { _id: LUCAS_M_2025_MIGRATION_ID as unknown as any },
      {
        $set: {
          status: 'completed',
          completedAt: new Date().toISOString(),
          targetUpdater: LUCAS_M_UPDATER_NAME,
          counts
        }
      },
      { upsert: true }
    );

    return { ran: true, alreadyCompleted: false, counts };
  } catch (err) {
    if (!force) {
      await metaCol
        .deleteOne({
          _id: LUCAS_M_2025_MIGRATION_ID as unknown as any,
          status: 'running'
        })
        .catch(() => {});
    }
    throw err;
  }
}
