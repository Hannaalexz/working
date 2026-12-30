import type { Branch } from '../types/enterprise.ts';

export type DepartmentId =
  | 'dept_ict'
  | 'dept_business_strategy'
  | 'dept_ai'
  | 'dept_hardware'
  | 'dept_software';

export interface DepartmentDefinition {
  id: string;
  name: string;
  shortName: string;
  code: string;
  description: string;
  leadName: string;
  focusLabel: string;
  active?: boolean;
  userCount?: number;
}

export const DEPARTMENT_GROUPS: readonly DepartmentDefinition[] = [
  {
    id: 'dept_ict',
    name: 'ICT Solutions',
    shortName: 'ICT Solutions',
    code: 'DEPT-ICT',
    description: 'Networking, enterprise servers, storage, structured cabling, and telecom infrastructure.',
    leadName: 'Dawit Bekele',
    focusLabel: 'Networking, Servers & Infrastructure',
    active: true,
  },
  {
    id: 'dept_business_strategy',
    name: 'Business Strategy & Development',
    shortName: 'Business Strategy',
    code: 'DEPT-BSD',
    description: 'Strategic bids, multi-department proposals, partnerships, and enterprise account growth.',
    leadName: 'Selamawit Tadesse',
    focusLabel: 'Proposals, Bids & Partnerships',
    active: true,
  },
  {
    id: 'dept_ai',
    name: 'AI Solutions',
    shortName: 'AI Solutions',
    code: 'DEPT-AI',
    description: 'AI workstations, GPU compute, intelligent automation, analytics, and ML deployments.',
    leadName: 'Mekdes Hailu',
    focusLabel: 'AI Compute, Automation & Analytics',
    active: true,
  },
  {
    id: 'dept_hardware',
    name: 'Hardware Solutions',
    shortName: 'Hardware Solutions',
    code: 'DEPT-HW',
    description: 'Printers, laptops, displays, UPS power protection, scanners, and consumables.',
    leadName: 'Yohannes Alemu',
    focusLabel: 'Endpoints, Print, Power & Supplies',
    active: true,
  },
  {
    id: 'dept_software',
    name: 'Software Solutions',
    shortName: 'Software Solutions',
    code: 'DEPT-SW',
    description: 'Operating systems, enterprise software licensing, cybersecurity, and cloud subscriptions.',
    leadName: 'Hanna Solomon',
    focusLabel: 'Licensing, Security & Cloud',
    active: true,
  },
] as const;

export const DEFAULT_DEPARTMENT_ID: DepartmentId = 'dept_ict';

export const DEPARTMENT_IDS: readonly DepartmentId[] = DEPARTMENT_GROUPS.map((d) => d.id as DepartmentId);

const DEPARTMENT_BY_ID = new Map<string, DepartmentDefinition>(
  DEPARTMENT_GROUPS.map((d) => [d.id, d]),
);

const LEGACY_BRANCH_TO_DEPARTMENT: Record<string, DepartmentId> = {
  branch_addis_hq: 'dept_ict',
  branch_adama: 'dept_hardware',
  branch_hawassa: 'dept_software',
  branch_bahir_dar: 'dept_ai',
  branch_mekelle: 'dept_business_strategy',
  addis: 'dept_ict',
  adama: 'dept_hardware',
  hawassa: 'dept_software',
};

export function isValidDepartmentId(value: unknown): value is DepartmentId {
  return typeof value === 'string' && DEPARTMENT_BY_ID.has(value.trim());
}

/**
 * Generates a safe slug ID matching /^dept_[a-z0-9_]{2,48}$/ from a department name.
 */
export function sanitizeDepartmentSlugId(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const safe = slug.length >= 2 ? slug : `group_${slug || 'x'}`;
  return `dept_${safe}`;
}

export function deriveDepartmentCode(name: string): string {
  const words = name
    .trim()
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
  if (words.length === 0) return 'DEPT-NEW';
  if (words.length === 1) return `DEPT-${words[0].slice(0, 4)}`;
  const initials = words.map((w) => w[0]).join('').slice(0, 5);
  return `DEPT-${initials.length >= 2 ? initials : words[0].slice(0, 4)}`;
}

/**
 * Maps legacy branch IDs (e.g. branch_addis_hq) to their corresponding department ID
 * while passing valid/custom department IDs through unchanged.
 */
export function normalizeDepartmentId(value: string | undefined | null): string {
  const clean = (value || '').trim();
  if (!clean) return DEFAULT_DEPARTMENT_ID;
  if (DEPARTMENT_BY_ID.has(clean)) return clean;
  const legacy = LEGACY_BRANCH_TO_DEPARTMENT[clean.toLowerCase()];
  return legacy ?? clean;
}

export function getDepartmentMeta(id: string | undefined | null): DepartmentDefinition | undefined {
  if (!id) return undefined;
  return DEPARTMENT_BY_ID.get(normalizeDepartmentId(id));
}

export function getDepartmentLabel(id: string | undefined | null, fallback?: string): string {
  const clean = (id || '').trim();
  if (clean.toUpperCase() === 'ALL') return 'All Departments';
  const cleanFallback = (fallback || '').trim();
  // Prefer a live configured display name (e.g. when an admin renames a built-in department)
  if (cleanFallback && cleanFallback !== clean) return cleanFallback;
  const meta = getDepartmentMeta(clean);
  if (meta) return meta.name;
  return cleanFallback || clean || 'Unassigned';
}

export const DEPARTMENT_BRANCHES: Branch[] = DEPARTMENT_GROUPS.map((dept) => ({
  id: dept.id,
  name: dept.name,
  city: dept.shortName,
  warehouseCode: dept.code,
  managerName: dept.leadName,
}));
