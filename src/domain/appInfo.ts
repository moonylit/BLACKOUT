import { z } from 'zod';

export const AppInfoSchema = z.object({ evaluatorVersion: z.string() });

export type AppInfo = z.infer<typeof AppInfoSchema>;
