export interface ApprovedAuthority {
  organization: string;
  domain: string;
  baseUrl: string;
  jurisdiction: 'India' | 'International';
}

export const APPROVED_AUTHORITIES: ApprovedAuthority[] = [
  {
    organization: 'Ministry of Health and Family Welfare (MoHFW), Government of India',
    domain: 'mohfw.gov.in',
    baseUrl: 'https://mohfw.gov.in/',
    jurisdiction: 'India',
  },
  {
    organization: 'National Health Mission (NHM), India',
    domain: 'nhm.gov.in',
    baseUrl: 'https://nhm.gov.in/',
    jurisdiction: 'India',
  },
  {
    organization: 'National Centre for Disease Control (NCDC), India',
    domain: 'ncdc.mohfw.gov.in',
    baseUrl: 'https://ncdc.mohfw.gov.in/',
    jurisdiction: 'India',
  },
  {
    organization: 'Indian Council of Medical Research (ICMR)',
    domain: 'icmr.gov.in',
    baseUrl: 'https://www.icmr.gov.in/',
    jurisdiction: 'India',
  },
  {
    organization: 'National Disaster Management Authority (NDMA), India',
    domain: 'ndma.gov.in',
    baseUrl: 'https://ndma.gov.in/',
    jurisdiction: 'India',
  },
  {
    organization: 'India Meteorological Department (IMD)',
    domain: 'mausam.imd.gov.in',
    baseUrl: 'https://mausam.imd.gov.in/',
    jurisdiction: 'India',
  },
  {
    organization: 'Central Water Commission (CWC), India',
    domain: 'cwc.gov.in',
    baseUrl: 'https://cwc.gov.in/',
    jurisdiction: 'India',
  },
  {
    organization: 'National Disaster Response Force (NDRF), India',
    domain: 'ndrf.gov.in',
    baseUrl: 'https://ndrf.gov.in/',
    jurisdiction: 'India',
  },
  {
    organization: 'Government of India National Portal',
    domain: 'india.gov.in',
    baseUrl: 'https://www.india.gov.in/',
    jurisdiction: 'India',
  },
  {
    organization: 'World Health Organization (WHO)',
    domain: 'who.int',
    baseUrl: 'https://www.who.int/',
    jurisdiction: 'International',
  },
  {
    organization: 'United Nations Children’s Fund (UNICEF)',
    domain: 'unicef.org',
    baseUrl: 'https://www.unicef.org/',
    jurisdiction: 'International',
  },
  {
    organization: 'International Federation of Red Cross and Red Crescent Societies (IFRC)',
    domain: 'ifrc.org',
    baseUrl: 'https://www.ifrc.org/',
    jurisdiction: 'International',
  },
];

export interface SourceUrlValidationResult {
  valid: boolean;
  normalizedHost: string | null;
  matchedAuthority: ApprovedAuthority | null;
  reason: string;
}

export function validateAuthoritativeSourceUrl(rawUrl: string): SourceUrlValidationResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      valid: false,
      normalizedHost: null,
      matchedAuthority: null,
      reason: 'Invalid URL format. Only valid HTTPS authoritative URLs are permitted.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      normalizedHost: null,
      matchedAuthority: null,
      reason: 'Unsupported URL protocol. Only https:// authoritative links are permitted.',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

  const matched = APPROVED_AUTHORITIES.find(
    (auth) => host === auth.domain || host.endsWith(`.${auth.domain}`),
  );

  if (!matched) {
    return {
      valid: false,
      normalizedHost: host,
      matchedAuthority: null,
      reason: `Domain "${host}" is not on the approved primary government or international health authority list.`,
    };
  }

  return {
    valid: true,
    normalizedHost: host,
    matchedAuthority: matched,
    reason: `Verified primary authority domain (${matched.organization}).`,
  };
}

export function computeFreshnessStatus(
  lastCheckedAt: Date | string,
  now: Date = new Date(),
): 'fresh' | 'review_due' | 'outdated' {
  const checked = typeof lastCheckedAt === 'string' ? new Date(lastCheckedAt) : lastCheckedAt;
  if (Number.isNaN(checked.getTime())) return 'outdated';
  const ageDays = (now.getTime() - checked.getTime()) / (1000 * 60 * 60 * 24);
  if (ageDays <= 90) return 'fresh';
  if (ageDays <= 180) return 'review_due';
  return 'outdated';
}

export function canPublishGuidance(params: {
  sourceUrl: string;
  verificationStatus: string;
}): { allowed: boolean; reason: string } {
  const urlCheck = validateAuthoritativeSourceUrl(params.sourceUrl);
  if (!urlCheck.valid) {
    return { allowed: false, reason: urlCheck.reason };
  }
  if (params.verificationStatus !== 'verified') {
    return {
      allowed: false,
      reason: 'Unverified or outdated guidance cannot be published as official guidance.',
    };
  }
  return { allowed: true, reason: 'Verified authoritative guidance.' };
}

export function maskContactInfo(contact: string): string {
  const trimmed = contact.trim();
  if (!trimmed) return 'Not provided';
  if (trimmed.includes('@')) {
    const [local, domain] = trimmed.split('@');
    if (!domain) return '***';
    const prefix = local.slice(0, 2);
    return `${prefix}***@${domain}`;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 6) {
    return `${'*'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
  }
  return 'Provided (protected)';
}

export function generateReferenceCode(isDemo: boolean = false, date: Date = new Date()): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `${isDemo ? 'AR-DEMO' : 'AR'}-${yyyy}${mm}${dd}-${suffix}`;
}
