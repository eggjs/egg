import path from 'node:path';

import { YYYYMMDD } from 'utility';

export function getFixtures(name: string): string {
  return path.join(import.meta.dirname, 'fixtures', name);
}

export function daysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return YYYYMMDD(date);
}
