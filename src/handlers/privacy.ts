import { getAppContext, privacy } from '@forge/api';
import { redactHistory } from '../services/redactHistory';
import { cleanHistory, privacySweep } from '../services/privacy';

// The hourly scheduler is the retry mechanism. Do not log account IDs, API
// response bodies, Zod issues containing stored values or raw Forge errors.
export async function handler(): Promise<void> {
  try {
    const raw = process.env.BLACKOUT_REDACTION;
    if (raw) {
      const result = await redactHistory(
        JSON.parse(raw),
        getAppContext().installationAri.installationId,
        Date.now(),
      );
      if (result !== 'skip') console.info('Historical redaction', result);
    }
  } catch {
    console.error('Historical redaction requires review');
  }
  try {
    await privacySweep((accounts) => privacy.reportPersonalData(accounts), Date.now);
  } catch {
    console.error('Privacy sweep interrupted; will resume next hour');
  }
  try {
    await cleanHistory(Date.now);
  } catch {
    console.error('Privacy history sweep interrupted; will resume next hour');
  }
}
