import { privacy } from '@forge/api';
import { cleanHistory, privacySweep } from '../services/privacy';

// The hourly scheduler is the retry mechanism. Do not log account IDs, API
// response bodies, Zod issues containing stored values or raw Forge errors.
export async function handler(): Promise<void> {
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
