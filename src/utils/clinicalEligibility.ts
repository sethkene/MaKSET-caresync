import type { Encounter, EncounterType, Patient } from '../types/caresync';

export interface PatientAgeInfo {
  ageDays: number | null;
  ageWeeks: number | null;
  ageMonths: number | null;
  ageYears: number | null;
  ageLabel: string;
  hasDob: boolean;
  dobIso: string | null;
}

export interface EncounterEligibility {
  eligible: boolean;
  reason?: string;
  badge?: string;
}

export type VaccineSlotStatus =
  | 'completed'
  | 'due'
  | 'overdue'
  | 'locked'
  | 'upcoming';

export interface VaccineEvaluation {
  name: string;
  stageLabel: string;
  status: VaccineSlotStatus;
  selectable: boolean;
  priorDateIso?: string;
  priorDateLabel?: string;
  currentSelection?: 'Received' | 'Not received' | '';
  lockReason?: string;
  dueDateIso?: string;
}

export interface ImmunizationStageEvaluation {
  stageLabel: string;
  minAgeDays: number;
  femaleOnly?: boolean;
  applicable: boolean;
  vaccines: VaccineEvaluation[];
  completedCount: number;
  dueCount: number;
  totalCount: number;
}

export interface ImmunizationPlanEvaluation {
  eligible: boolean;
  ineligibleReason?: string;
  ageInfo: PatientAgeInfo;
  stages: ImmunizationStageEvaluation[];
  completedCount: number;
  totalApplicableCount: number;
  dueNowCount: number;
  overdueCount: number;
  selectedTodayCount: number;
  receivedTodayCount: number;
  suggestedNextAppointmentIso: string | null;
  nextMilestoneLabel: string | null;
  progressPercent: number;
}

interface VaccineRule {
  name: string;
  minAgeDays: number;
  overdueAfterDays?: number;
  prerequisite?: string;
  minIntervalDays?: number;
}

interface StageRule {
  stageLabel: string;
  minAgeDays: number;
  femaleOnly?: boolean;
  minAgeYears?: number;
  maxAgeYears?: number;
  vaccines: VaccineRule[];
}

export const NPHCDA_STAGE_RULES: StageRule[] = [
  {
    stageLabel: 'At birth',
    minAgeDays: 0,
    vaccines: [
      { name: 'BCG', minAgeDays: 0, overdueAfterDays: 14 },
      { name: 'OPV0', minAgeDays: 0, overdueAfterDays: 14 },
      { name: 'Hep B0', minAgeDays: 0, overdueAfterDays: 14 },
    ],
  },
  {
    stageLabel: '6 weeks',
    minAgeDays: 42,
    vaccines: [
      { name: 'OPV1', minAgeDays: 42, overdueAfterDays: 69 },
      { name: 'Penta1', minAgeDays: 42, overdueAfterDays: 69 },
      { name: 'PCV1', minAgeDays: 42, overdueAfterDays: 69 },
      { name: 'Rota1', minAgeDays: 42, overdueAfterDays: 69 },
    ],
  },
  {
    stageLabel: '10 weeks',
    minAgeDays: 70,
    vaccines: [
      { name: 'OPV2', minAgeDays: 70, overdueAfterDays: 97, prerequisite: 'OPV1', minIntervalDays: 28 },
      { name: 'Penta2', minAgeDays: 70, overdueAfterDays: 97, prerequisite: 'Penta1', minIntervalDays: 28 },
      { name: 'PCV2', minAgeDays: 70, overdueAfterDays: 97, prerequisite: 'PCV1', minIntervalDays: 28 },
      { name: 'Rota2', minAgeDays: 70, overdueAfterDays: 97, prerequisite: 'Rota1', minIntervalDays: 28 },
    ],
  },
  {
    stageLabel: '14 weeks',
    minAgeDays: 98,
    vaccines: [
      { name: 'OPV3', minAgeDays: 98, overdueAfterDays: 140, prerequisite: 'OPV2', minIntervalDays: 28 },
      { name: 'Penta3', minAgeDays: 98, overdueAfterDays: 140, prerequisite: 'Penta2', minIntervalDays: 28 },
      { name: 'PCV3', minAgeDays: 98, overdueAfterDays: 140, prerequisite: 'PCV2', minIntervalDays: 28 },
      { name: 'Rota3', minAgeDays: 98, overdueAfterDays: 140, prerequisite: 'Rota2', minIntervalDays: 28 },
      { name: 'IPV1', minAgeDays: 98, overdueAfterDays: 140 },
    ],
  },
  {
    stageLabel: '5 to 7 months',
    minAgeDays: 150,
    vaccines: [
      { name: 'Malaria vaccine 1', minAgeDays: 150, overdueAfterDays: 210 },
      {
        name: 'Malaria vaccine 2',
        minAgeDays: 180,
        overdueAfterDays: 240,
        prerequisite: 'Malaria vaccine 1',
        minIntervalDays: 28,
      },
      {
        name: 'Malaria vaccine 3',
        minAgeDays: 210,
        overdueAfterDays: 270,
        prerequisite: 'Malaria vaccine 2',
        minIntervalDays: 28,
      },
    ],
  },
  {
    stageLabel: '6 months',
    minAgeDays: 180,
    vaccines: [
      { name: 'Vitamin A (1st dose)', minAgeDays: 180, overdueAfterDays: 269 },
    ],
  },
  {
    stageLabel: '9 months',
    minAgeDays: 270,
    vaccines: [
      { name: 'Measles 1', minAgeDays: 270, overdueAfterDays: 364 },
      { name: 'Yellow fever', minAgeDays: 270, overdueAfterDays: 364 },
      { name: 'Men A', minAgeDays: 270, overdueAfterDays: 364 },
      { name: 'IPV2', minAgeDays: 270, overdueAfterDays: 364, prerequisite: 'IPV1', minIntervalDays: 28 },
    ],
  },
  {
    stageLabel: '12 months',
    minAgeDays: 365,
    vaccines: [
      {
        name: 'Vitamin A (2nd dose)',
        minAgeDays: 365,
        overdueAfterDays: 454,
        prerequisite: 'Vitamin A (1st dose)',
        minIntervalDays: 150,
      },
    ],
  },
  {
    stageLabel: '15 months',
    minAgeDays: 455,
    vaccines: [
      {
        name: 'Measles 2',
        minAgeDays: 455,
        overdueAfterDays: 545,
        prerequisite: 'Measles 1',
        minIntervalDays: 28,
      },
      {
        name: 'Malaria vaccine 4',
        minAgeDays: 455,
        overdueAfterDays: 545,
        prerequisite: 'Malaria vaccine 3',
        minIntervalDays: 180,
      },
    ],
  },
  {
    stageLabel: 'Girls 9 to 14 years',
    minAgeDays: 3285,
    femaleOnly: true,
    minAgeYears: 9,
    maxAgeYears: 14,
    vaccines: [
      { name: 'HPV', minAgeDays: 3285, overdueAfterDays: 5110 },
    ],
  },
];

export function todayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseIsoDateUtc(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt;
}

export function addDaysIso(baseIso: string, days: number): string {
  const dt = parseIsoDateUtc(baseIso) || parseIsoDateUtc(todayIsoDate())!;
  dt.setUTCDate(dt.getUTCDate() + Math.round(days));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function daysBetweenIso(startIso: string, endIso: string): number | null {
  const start = parseIsoDateUtc(startIso);
  const end = parseIsoDateUtc(endIso);
  if (!start || !end) return null;
  return Math.floor((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
}

export function formatShortIsoDate(iso?: string): string {
  if (!iso) return '';
  const dt = parseIsoDateUtc(iso);
  if (!dt) return iso;
  return dt.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatAgeDaysLabel(ageDays: number): string {
  if (ageDays < 0) return '0 days';
  if (ageDays < 28) {
    return `${ageDays} ${ageDays === 1 ? 'day' : 'days'}`;
  }
  if (ageDays < 112) {
    const weeks = Math.floor(ageDays / 7);
    return `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`;
  }
  if (ageDays < 730) {
    const months = Math.floor(ageDays / 30.4375);
    return `${months} ${months === 1 ? 'month' : 'months'}`;
  }
  const years = Math.floor(ageDays / 365.25);
  return `${years} ${years === 1 ? 'year' : 'years'}`;
}

function parseAgeDaysFromText(ageText?: string): number | null {
  if (!ageText) return null;
  const clean = ageText.trim().toLowerCase();
  if (!clean) return null;

  let totalDays = 0;
  let matched = false;

  const yearMatch = clean.match(/(\d+(?:\.\d+)?)\s*(?:years?|yrs?|y\b)/);
  if (yearMatch) {
    totalDays += Math.floor(Number(yearMatch[1]) * 365.25);
    matched = true;
  }

  const monthMatch = clean.match(/(\d+(?:\.\d+)?)\s*(?:months?|mos?|mths?|m\b)/);
  if (monthMatch) {
    totalDays += Math.floor(Number(monthMatch[1]) * 30.4375);
    matched = true;
  }

  const weekMatch = clean.match(/(\d+(?:\.\d+)?)\s*(?:weeks?|wks?|w\b)/);
  if (weekMatch) {
    totalDays += Math.floor(Number(weekMatch[1]) * 7);
    matched = true;
  }

  const dayMatch = clean.match(/(\d+(?:\.\d+)?)\s*(?:days?|d\b)/);
  if (dayMatch) {
    totalDays += Math.floor(Number(dayMatch[1]));
    matched = true;
  }

  if (!matched) {
    const bareNumber = clean.match(/^(\d+)$/);
    if (bareNumber) {
      totalDays = Math.floor(Number(bareNumber[1]) * 365.25);
      matched = true;
    }
  }

  return matched ? Math.max(0, totalDays) : null;
}

export function computePatientAgeInfo(
  patient: Pick<Patient, 'dob' | 'age'>,
  referenceDateIso: string = todayIsoDate()
): PatientAgeInfo {
  const dobIso = patient.dob?.trim() || null;
  if (dobIso) {
    const diff = daysBetweenIso(dobIso, referenceDateIso);
    if (diff !== null && diff >= 0) {
      return {
        ageDays: diff,
        ageWeeks: Math.floor(diff / 7),
        ageMonths: Math.floor(diff / 30.4375),
        ageYears: Math.floor(diff / 365.25),
        ageLabel: formatAgeDaysLabel(diff),
        hasDob: true,
        dobIso,
      };
    }
  }

  const parsedDays = parseAgeDaysFromText(patient.age);
  if (parsedDays !== null) {
    return {
      ageDays: parsedDays,
      ageWeeks: Math.floor(parsedDays / 7),
      ageMonths: Math.floor(parsedDays / 30.4375),
      ageYears: Math.floor(parsedDays / 365.25),
      ageLabel: patient.age?.trim() || formatAgeDaysLabel(parsedDays),
      hasDob: false,
      dobIso: null,
    };
  }

  return {
    ageDays: null,
    ageWeeks: null,
    ageMonths: null,
    ageYears: null,
    ageLabel: patient.age?.trim() || 'Age unknown',
    hasDob: false,
    dobIso: null,
  };
}

export function getEncounterEligibility(
  type: EncounterType,
  patient: Pick<Patient, 'sex' | 'dob' | 'age'>,
  referenceDateIso: string = todayIsoDate()
): EncounterEligibility {
  const age = computePatientAgeInfo(patient, referenceDateIso);
  const sexNorm = (patient.sex || '').trim().toLowerCase();
  const isFemale = sexNorm === 'female' || sexNorm === 'f';
  const isMale = sexNorm === 'male' || sexNorm === 'm';

  if (type === 'ANC' || type === 'Labour/Delivery' || type === 'PNC') {
    if (isMale) {
      return {
        eligible: false,
        reason: `${type} is only available for female patients`,
        badge: 'Female only',
      };
    }
    if (!isFemale) {
      return {
        eligible: false,
        reason: `Confirm patient sex as Female before starting ${type}`,
        badge: 'Female only',
      };
    }
    if (age.ageYears !== null && age.ageYears < 10) {
      return {
        eligible: false,
        reason: `${type} applies to female patients aged 10 years and above (patient is ${age.ageLabel})`,
        badge: '10+ yrs',
      };
    }
    return { eligible: true };
  }

  if (type === 'Family Planning') {
    if (age.ageYears !== null && age.ageYears < 12) {
      return {
        eligible: false,
        reason: `Family Planning applies to patients aged 12 years and above (patient is ${age.ageLabel})`,
        badge: '12+ yrs',
      };
    }
    return { eligible: true };
  }

  if (type === 'Immunization') {
    if (age.ageYears !== null && age.ageYears >= 15) {
      return {
        eligible: false,
        reason: `Routine childhood immunization covers children 0–14 years (patient is ${age.ageLabel})`,
        badge: '0–14 yrs only',
      };
    }
    return { eligible: true };
  }

  if (type === 'Growth and Nutrition') {
    if (age.ageYears !== null && age.ageYears >= 15) {
      return {
        eligible: false,
        reason: `Child Growth & Nutrition covers children 0–14 years (patient is ${age.ageLabel})`,
        badge: '0–14 yrs only',
      };
    }
    return { eligible: true };
  }

  return { eligible: true };
}

function extractEncounterVisitIso(
  encounter: Encounter,
  vaccineName: string,
  referenceDateIso: string
): string {
  const perVaccine = encounter.extra?.[`__date_${vaccineName}`];
  if (perVaccine && parseIsoDateUtc(perVaccine)) {
    return perVaccine;
  }
  const visitIso = encounter.extra?.['__visitDateIso'];
  if (visitIso && parseIsoDateUtc(visitIso)) {
    return visitIso;
  }

  const timeText = (encounter.time || '').trim();
  if (/^today/i.test(timeText)) {
    return referenceDateIso;
  }
  if (/^yesterday/i.test(timeText)) {
    return addDaysIso(referenceDateIso, -1);
  }

  const isoMatch = timeText.match(/(\d{4}-\d{2}-\d{2})/);
  if (isoMatch && parseIsoDateUtc(isoMatch[1])) {
    return isoMatch[1];
  }

  // Try parsing human date like "10 Dec 2026"
  const parsed = Date.parse(timeText);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  // Legacy encounters without an explicit date are assumed from an earlier visit (>= 30 days ago)
  return addDaysIso(referenceDateIso, -35);
}

export function extractPriorVaccineHistory(
  priorEncounters: Encounter[],
  excludeEncounterUid?: string,
  referenceDateIso: string = todayIsoDate()
): Record<string, { dateIso: string; encounterUid: string }> {
  const history: Record<string, { dateIso: string; encounterUid: string }> = {};

  for (const enc of priorEncounters) {
    if (enc.uid === excludeEncounterUid) continue;
    if (enc.status === 'open') continue;
    if (enc.type !== 'Immunization') continue;
    if (!enc.extra) continue;

    for (const stage of NPHCDA_STAGE_RULES) {
      for (const rule of stage.vaccines) {
        if (enc.extra[rule.name] === 'Received') {
          const dateIso = extractEncounterVisitIso(enc, rule.name, referenceDateIso);
          const existing = history[rule.name];
          if (!existing || dateIso < existing.dateIso) {
            history[rule.name] = { dateIso, encounterUid: enc.uid };
          }
        }
      }
    }
  }

  return history;
}

export function evaluateImmunizationPlan(
  patient: Pick<Patient, 'sex' | 'dob' | 'age'>,
  priorEncounters: Encounter[],
  currentDraftExtra: Record<string, string> = {},
  options?: {
    excludeEncounterUid?: string;
    referenceDateIso?: string;
  }
): ImmunizationPlanEvaluation {
  const referenceDateIso = options?.referenceDateIso || todayIsoDate();
  const ageInfo = computePatientAgeInfo(patient, referenceDateIso);
  const eligibility = getEncounterEligibility('Immunization', patient, referenceDateIso);

  if (!eligibility.eligible) {
    return {
      eligible: false,
      ineligibleReason: eligibility.reason,
      ageInfo,
      stages: [],
      completedCount: 0,
      totalApplicableCount: 0,
      dueNowCount: 0,
      overdueCount: 0,
      selectedTodayCount: 0,
      receivedTodayCount: 0,
      suggestedNextAppointmentIso: null,
      nextMilestoneLabel: null,
      progressPercent: 0,
    };
  }

  const priorHistory = extractPriorVaccineHistory(
    priorEncounters,
    options?.excludeEncounterUid,
    referenceDateIso
  );

  const sexNorm = (patient.sex || '').trim().toLowerCase();
  const isFemale = sexNorm === 'female' || sexNorm === 'f';

  // Effective age in days: if age unknown, default to 0 days so only At birth / unlocked follow-ups are opened
  const effectiveAgeDays = ageInfo.ageDays;
  const effectiveDobIso =
    ageInfo.dobIso ||
    (effectiveAgeDays !== null ? addDaysIso(referenceDateIso, -effectiveAgeDays) : null);

  let completedCount = 0;
  let totalApplicableCount = 0;
  let dueNowCount = 0;
  let overdueCount = 0;
  let selectedTodayCount = 0;
  let receivedTodayCount = 0;

  let earliestNextDateIso: string | null = null;
  let nextMilestoneLabel: string | null = null;

  const considerNextAppointment = (candidateIso: string | null, stageLabel: string) => {
    if (!candidateIso) return;
    if (candidateIso <= referenceDateIso) return;
    if (!earliestNextDateIso || candidateIso < earliestNextDateIso) {
      earliestNextDateIso = candidateIso;
      nextMilestoneLabel = stageLabel;
    }
  };

  const stages: ImmunizationStageEvaluation[] = [];

  for (const stageRule of NPHCDA_STAGE_RULES) {
    // Filter Girls 9–14 years (HPV): strictly female patients
    if (stageRule.femaleOnly && !isFemale) {
      continue;
    }

    const vaccines: VaccineEvaluation[] = [];
    let stageCompleted = 0;
    let stageDue = 0;

    for (const rule of stageRule.vaccines) {
      totalApplicableCount += 1;

      const priorRecord = priorHistory[rule.name];
      if (priorRecord) {
        completedCount += 1;
        stageCompleted += 1;
        vaccines.push({
          name: rule.name,
          stageLabel: stageRule.stageLabel,
          status: 'completed',
          selectable: false,
          priorDateIso: priorRecord.dateIso,
          priorDateLabel: formatShortIsoDate(priorRecord.dateIso),
          currentSelection: 'Received',
        });
        continue;
      }

      const currentVal = currentDraftExtra[rule.name];
      const currentSelection: 'Received' | 'Not received' | '' =
        currentVal === 'Received' || currentVal === 'Not received' ? currentVal : '';

      // 1) Check age eligibility for this specific vaccine
      const ageDueDateIso = effectiveDobIso
        ? addDaysIso(effectiveDobIso, rule.minAgeDays)
        : null;

      if (effectiveAgeDays === null) {
        // Unknown age: only allow At birth if no prerequisite, or subsequent dose if prerequisite met on prior visit
        if (rule.minAgeDays > 0 && !rule.prerequisite) {
          vaccines.push({
            name: rule.name,
            stageLabel: stageRule.stageLabel,
            status: 'upcoming',
            selectable: false,
            lockReason: `Record patient’s Date of Birth to unlock ${stageRule.stageLabel} schedule`,
          });
          continue;
        }
      } else if (effectiveAgeDays < rule.minAgeDays) {
        const remainingDays = rule.minAgeDays - effectiveAgeDays;
        const remainLabel =
          remainingDays >= 60
            ? `in ${Math.ceil(remainingDays / 30)} mos`
            : remainingDays >= 14
            ? `in ${Math.ceil(remainingDays / 7)} wks`
            : `in ${remainingDays} ${remainingDays === 1 ? 'day' : 'days'}`;

        considerNextAppointment(ageDueDateIso, stageRule.stageLabel);

        vaccines.push({
          name: rule.name,
          stageLabel: stageRule.stageLabel,
          status: 'upcoming',
          selectable: false,
          dueDateIso: ageDueDateIso || undefined,
          lockReason: `Due at ${stageRule.stageLabel} (${remainLabel}${ageDueDateIso ? ` · ${formatShortIsoDate(ageDueDateIso)}` : ''})`,
        });
        continue;
      }

      // 2) Check prerequisite dose & minimum spacing interval
      if (rule.prerequisite) {
        const minGap = rule.minIntervalDays ?? 28;
        const prereqPrior = priorHistory[rule.prerequisite];
        const prereqGivenToday = currentDraftExtra[rule.prerequisite] === 'Received';

        if (!prereqPrior) {
          if (prereqGivenToday) {
            const nextEligibleIso = addDaysIso(referenceDateIso, minGap);
            considerNextAppointment(nextEligibleIso, stageRule.stageLabel);
            vaccines.push({
              name: rule.name,
              stageLabel: stageRule.stageLabel,
              status: 'locked',
              selectable: false,
              dueDateIso: nextEligibleIso,
              lockReason: `${rule.prerequisite} given today — next dose due ${formatShortIsoDate(nextEligibleIso)} (min ${Math.round(minGap / 7)} wks)`,
            });
          } else {
            vaccines.push({
              name: rule.name,
              stageLabel: stageRule.stageLabel,
              status: 'locked',
              selectable: false,
              lockReason: `Requires ${rule.prerequisite} on an earlier visit first`,
            });
          }
          continue;
        }

        const daysSincePrereq = daysBetweenIso(prereqPrior.dateIso, referenceDateIso);
        if (daysSincePrereq !== null && daysSincePrereq < minGap) {
          const nextEligibleIso = addDaysIso(prereqPrior.dateIso, minGap);
          const waitDays = minGap - daysSincePrereq;
          considerNextAppointment(nextEligibleIso, stageRule.stageLabel);
          vaccines.push({
            name: rule.name,
            stageLabel: stageRule.stageLabel,
            status: 'locked',
            selectable: false,
            dueDateIso: nextEligibleIso,
            lockReason: `Wait ${waitDays} more ${waitDays === 1 ? 'day' : 'days'} after ${rule.prerequisite} (due ${formatShortIsoDate(nextEligibleIso)})`,
          });
          continue;
        }
      }

      // 3) Vaccine is unlocked (due or overdue)!
      const isOverdue =
        effectiveAgeDays !== null &&
        rule.overdueAfterDays !== undefined &&
        effectiveAgeDays > rule.overdueAfterDays;

      stageDue += 1;
      dueNowCount += 1;
      if (isOverdue) {
        overdueCount += 1;
      }
      if (currentSelection) {
        selectedTodayCount += 1;
        if (currentSelection === 'Received') {
          receivedTodayCount += 1;
        }
      }

      vaccines.push({
        name: rule.name,
        stageLabel: stageRule.stageLabel,
        status: isOverdue ? 'overdue' : 'due',
        selectable: true,
        currentSelection,
      });
    }

    stages.push({
      stageLabel: stageRule.stageLabel,
      minAgeDays: stageRule.minAgeDays,
      femaleOnly: stageRule.femaleOnly,
      applicable: true,
      vaccines,
      completedCount: stageCompleted,
      dueCount: stageDue,
      totalCount: stageRule.vaccines.length,
    });
  }

  const effectiveDone = completedCount + receivedTodayCount;
  const progressPercent =
    totalApplicableCount > 0
      ? Math.min(100, Math.round((effectiveDone / totalApplicableCount) * 100))
      : 0;

  return {
    eligible: true,
    ageInfo,
    stages,
    completedCount,
    totalApplicableCount,
    dueNowCount,
    overdueCount,
    selectedTodayCount,
    receivedTodayCount,
    suggestedNextAppointmentIso: earliestNextDateIso,
    nextMilestoneLabel,
    progressPercent,
  };
}
