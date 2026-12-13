import React from 'react';
import type { CareTruthAvailabilityStatus } from '../types';

export function CareTruthStatusBadge({
  status,
  compact = false,
}: {
  status: CareTruthAvailabilityStatus | string;
  compact?: boolean;
}) {
  const norm = status.toUpperCase();
  const styles: Record<string, string> = {
    AVAILABLE: 'bg-teal-100 text-teal-900 border-teal-300',
    LIMITED: 'bg-amber-100 text-amber-900 border-amber-300',
    UNAVAILABLE: 'bg-red-100 text-red-900 border-red-300',
    DISPUTED: 'bg-orange-100 text-orange-950 border-orange-400',
    UNVERIFIED: 'bg-slate-100 text-slate-700 border-slate-300',
  };

  return (
    <span
      className={`inline-flex items-center font-bold border rounded ${
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
      } ${styles[norm] ?? styles.UNVERIFIED}`}
    >
      {norm}
    </span>
  );
}

export function formatCareTruthAge(
  minutes: number | null,
  lastVerifiedAt: string | null,
  isExpired: boolean,
): string {
  if (!lastVerifiedAt || minutes === null) {
    return 'Never confirmed';
  }
  const timeText =
    minutes < 60
      ? `${minutes}m ago`
      : minutes < 1440
        ? `${Math.floor(minutes / 60)}h ${minutes % 60}m ago`
        : `${Math.floor(minutes / 1440)}d ago`;
  return isExpired ? `Expired (${timeText})` : `Confirmed ${timeText}`;
}
