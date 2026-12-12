import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  FlaskConical,
  Image as ImageIcon,
  Loader2,
  Lock,
  Mic,
  Plus,
  Search,
  ShieldAlert,
  Square,
  Syringe,
  X,
} from 'lucide-react';
import {
  formatDictationTime,
  useVoiceDictation,
} from '../hooks/useVoiceDictation';
import {
  ENCOUNTER_FLAGS,
  ENCOUNTER_OUTCOMES,
} from '../data/initialData';
import {
  InvestigationCategoryId,
  LAB_INVESTIGATION_GROUPS,
} from '../data/labInvestigations';
import {
  CareSyncState,
  DiagnosticAttachment,
  Encounter,
  EncounterType,
  MedicationOrder,
  Patient,
} from '../types/caresync';
import {
  evaluateImmunizationPlan,
  formatShortIsoDate,
  todayIsoDate,
} from '../utils/clinicalEligibility';
import {
  mergeEncounterAttachments,
  parseEncounterAttachments,
  setEncounterAttachments,
} from '../utils/diagnosticAttachments';
import { formatMedicationDisplayLabel } from '../utils/patientIdentity';
import { MedicationOrderBuilder } from './MedicationOrderBuilder';
import { ScanAttachmentStrip, ScanCaptureModal } from './ScanAttachmentComponents';

interface EncounterFormViewProps {
  state: CareSyncState;
  patient: Patient;
  draft: Encounter;
  onUpdateDraft: (next: Encounter) => void;
  onSendLabOrder: (tests: string[], updatedDraft: Encounter) => void;
  onSendPharmacyOrder: (
    orders: MedicationOrder[],
    updatedDraft: Encounter,
    target?: 'patient' | 'mother' | 'newborn'
  ) => void;
  onSaveAndWaitForLab: (updatedDraft: Encounter) => void;
  onCompleteEncounter: (finalDraft: Encounter) => void;
  onBackHome: () => void;
  onToast: (msg: string) => void;
}

export const EncounterFormView: React.FC<EncounterFormViewProps> = ({
  state,
  patient,
  draft,
  onUpdateDraft,
  onSendLabOrder,
  onSendPharmacyOrder,
  onSaveAndWaitForLab,
  onCompleteEncounter,
  onBackHome,
  onToast,
}) => {
  const [selectedLabs, setSelectedLabs] = useState<string[]>([]);
  const [labCategoryFilter, setLabCategoryFilter] = useState<'all' | InvestigationCategoryId>('all');
  const [labSearch, setLabSearch] = useState('');
  const [customLabInput, setCustomLabInput] = useState('');
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [stagedMeds, setStagedMeds] = useState<MedicationOrder[]>([]);
  const [stagedNewbornMeds, setStagedNewbornMeds] = useState<MedicationOrder[]>([]);
  const [bypassModal, setBypassModal] = useState<'rx' | 'save' | null>(null);
  const [bypassReasonInput, setBypassReasonInput] = useState('');

  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const dictation = useVoiceDictation({
    context:
      draft.type === 'ANC'
        ? 'Antenatal care gestation and clinical findings'
        : `${draft.type} patient complaint and clinical findings`,
    onTranscript: (spokenText) => {
      const latest = draftRef.current;
      const existing = latest.complaint.trim();
      const nextComplaint = existing ? `${existing} ${spokenText}` : spokenText;
      onUpdateDraft({
        ...latest,
        complaint: nextComplaint,
      });
    },
    onNotice: onToast,
  });

  const flags = ENCOUNTER_FLAGS[draft.type] ?? 'LDR';
  const hasLabSection = flags.includes('L');
  const hasDxSection = flags.includes('D');
  const hasRxSection = flags.includes('R');

  const pendingLabsForDraft = state.labQueue.filter(
    (item) => item.encounterUid === draft.uid
  );
  const isWaitingForLab =
    hasLabSection && draft.labs.length > 0 && pendingLabsForDraft.length > 0 && !draft.bypassReason;

  // Age-aware sequential immunization evaluation
  const immunizationPlan = useMemo(
    () =>
      evaluateImmunizationPlan(
        patient,
        state.encounters.filter((e) => e.patientId === patient.id),
        draft.extra || {},
        { excludeEncounterUid: draft.uid }
      ),
    [draft.extra, draft.uid, patient, state.encounters]
  );

  // Previous visit card
  const latestVisit = useMemo(
    () =>
      state.encounters
        .filter((e) => e.patientId === patient.id && e.uid !== draft.uid)
        .slice(-1)[0],
    [draft.uid, patient.id, state.encounters]
  );

  const extra = draft.extra || {};
  const setExtra = (key: string, value: string) => {
    onUpdateDraft({
      ...draft,
      extra: {
        ...extra,
        [key]: value,
      },
    });
  };

  const toggleExtraMulti = (key: string, option: string) => {
    const current = (extra[key] || '')
      .split(', ')
      .map((s) => s.trim())
      .filter(Boolean);
    let next: string[];
    if (option === 'None') {
      next = current.includes('None') ? [] : ['None'];
    } else if (current.includes(option)) {
      next = current.filter((x) => x !== option);
    } else {
      next = [...current.filter((x) => x !== 'None'), option];
    }
    setExtra(key, next.join(', '));
  };

  const renderSingleChips = (key: string, options: string[], defaultValue?: string) => {
    const val = extra[key] ?? defaultValue ?? '';
    return (
      <div className="flex flex-wrap gap-2">
        {options.map((opt) => {
          const active = val === opt;
          return (
            <button
              key={opt}
              type="button"
              onClick={() => setExtra(key, active ? '' : opt)}
              className={`min-h-[38px] rounded-xl border px-3 text-xs font-semibold transition ${
                active
                  ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                  : 'border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] hover:border-[#0B5D34]'
              }`}
            >
              {opt}
            </button>
          );
        })}
      </div>
    );
  };

  const renderMultiChips = (key: string, options: string[]) => {
    const current = (extra[key] || '')
      .split(', ')
      .map((s) => s.trim())
      .filter(Boolean);
    return (
      <div className="flex flex-wrap gap-2">
        {options.map((opt) => {
          const active = current.includes(opt);
          return (
            <button
              key={opt}
              type="button"
              onClick={() => toggleExtraMulti(key, opt)}
              className={`min-h-[38px] rounded-xl border px-3 text-xs font-semibold transition ${
                active
                  ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                  : 'border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] hover:border-[#0B5D34]'
              }`}
            >
              {opt}
            </button>
          );
        })}
      </div>
    );
  };

  // Waiting Screen for Stage 1 Lab Pending
  if (isWaitingForLab && draft.status === 'open') {
    return (
      <div className="space-y-5 max-w-2xl">
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-white dark:bg-[#15221B] p-5 space-y-2">
          <div className="flex items-center gap-2 font-display text-base font-bold text-[#8A5A00] dark:text-amber-300">
            <Clock className="h-5 w-5" />
            Waiting for lab results
          </div>
          <div className="text-sm text-[#5D6E64] dark:text-[#98AEA1]">
            <strong>Complaint:</strong> {draft.complaint || 'Recorded'}
          </div>
          <div className="text-sm text-[#5D6E64] dark:text-[#98AEA1]">
            <strong>Ordered:</strong> {draft.labs.join(', ')}
          </div>
          <div className="text-sm font-semibold text-[#8A5A00] dark:text-amber-300">
            Awaiting: {pendingLabsForDraft.map((t) => t.tests).join(', ')}
          </div>
        </div>

        <div className="rounded-2xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] p-4 text-sm text-[#0B5D34] dark:text-[#39C27A]">
          You will be notified via the top bell icon as soon as the laboratory submits results. You can attend to another patient while waiting.
        </div>

        <button
          type="button"
          onClick={onBackHome}
          className="w-full sm:w-auto min-h-[46px] rounded-xl bg-[#0B5D34] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#094D2B]"
        >
          Back to home
        </button>
      </div>
    );
  }

  const stage = hasLabSection ? draft.stage || 1 : 2;

  const handleSendWait = () => {
    if (!draft.complaint.trim()) {
      onToast('Enter the complaint or clinical findings first');
      return;
    }
    if (selectedLabs.length === 0 && draft.labs.length === 0) {
      onToast('Select at least one test to send to lab');
      return;
    }
    let nextDraft = draft;
    if (selectedLabs.length > 0) {
      const mergedLabs = Array.from(new Set([...draft.labs, ...selectedLabs]));
      nextDraft = { ...draft, labs: mergedLabs, status: 'open', stage: 1 };
      onSendLabOrder(selectedLabs, nextDraft);
      setSelectedLabs([]);
    }
    onSaveAndWaitForLab(nextDraft);
  };

  const handleProceedWithoutLab = () => {
    if (!draft.complaint.trim()) {
      onToast('Enter the complaint or clinical findings first');
      return;
    }
    if (selectedLabs.length > 0) {
      onToast('Tap Send lab order and wait, or clear the selected tests');
      return;
    }
    onUpdateDraft({
      ...draft,
      stage: 2,
      diagnosisMethod:
        draft.labs.length === 0 ? 'Clinical diagnosis' : draft.diagnosisMethod,
    });
  };

  const toggleCatalogueDrug = (
    drugName: string,
    recipient: 'patient' | 'mother' | 'newborn'
  ) => {
    const setter = recipient === 'newborn' ? setStagedNewbornMeds : setStagedMeds;
    setter((prev) => {
      const existing = prev.find(
        (o) => o.source === 'catalogue' && o.drugName === drugName
      );
      if (existing) {
        return prev.filter((o) => o.id !== existing.id);
      }
      const base = {
        source: 'catalogue' as const,
        drugName,
        recipient,
      };
      return [
        ...prev,
        {
          ...base,
          id: `med-cat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          displayLabel: formatMedicationDisplayLabel(base),
        },
      ];
    });
  };

  const handleTriggerPharmacy = (
    draftWithBypass?: Encounter,
    target: 'patient' | 'mother' | 'newborn' = draft.type === 'Labour/Delivery' ? 'mother' : 'patient'
  ) => {
    const activeDraft = draftWithBypass || draft;
    const queueList = target === 'newborn' ? stagedNewbornMeds : stagedMeds;
    if (queueList.length === 0) {
      onToast('Select or manually enter at least one medication first');
      return;
    }
    if (
      target !== 'newborn' &&
      (activeDraft.type === 'OPD' || activeDraft.type === 'Inpatient') &&
      !activeDraft.diagnosis.trim()
    ) {
      onToast('Enter the diagnosis before sending to pharmacy');
      return;
    }
    if (pendingLabsForDraft.length > 0 && !activeDraft.bypassReason) {
      setBypassModal('rx');
      return;
    }

    const labelsToSend = queueList.map((o) => o.displayLabel);
    const mergedOrders = [...(activeDraft.medicationOrders || []), ...queueList];

    if (target === 'newborn') {
      const mergedNewbornRx = Array.from(
        new Set([...(activeDraft.newbornRx || []), ...labelsToSend])
      );
      const updated: Encounter = {
        ...activeDraft,
        newbornRx: mergedNewbornRx,
        medicationOrders: mergedOrders,
      };
      onSendPharmacyOrder(queueList, updated, 'newborn');
      setStagedNewbornMeds([]);
    } else {
      const mergedRx = Array.from(new Set([...activeDraft.rx, ...labelsToSend]));
      const updated: Encounter = {
        ...activeDraft,
        rx: mergedRx,
        medicationOrders: mergedOrders,
      };
      onSendPharmacyOrder(queueList, updated, target);
      setStagedMeds([]);
    }
  };

  const handleCompleteClick = (draftWithBypass?: Encounter) => {
    const activeDraft = draftWithBypass || draft;
    if (selectedLabs.length > 0) {
      onToast('Tap Send lab order for the selected tests first');
      return;
    }
    if (stagedMeds.length > 0 || stagedNewbornMeds.length > 0) {
      onToast('Send or remove the staged medication orders before completing');
      return;
    }
    if (
      (activeDraft.type === 'OPD' || activeDraft.type === 'Inpatient') &&
      !activeDraft.diagnosis.trim()
    ) {
      onToast('Enter the diagnosis before completing');
      return;
    }
    if (activeDraft.type === 'Immunization') {
      if (!immunizationPlan.eligible) {
        onToast(
          immunizationPlan.ineligibleReason ||
            'Routine childhood immunization applies to children 0–14 years only'
        );
        return;
      }
      if (
        activeDraft.outcome !== 'Deferred' &&
        immunizationPlan.dueNowCount > 0 &&
        immunizationPlan.selectedTodayCount === 0
      ) {
        onToast(
          'Mark at least one due vaccine as Received or Not received (or choose Deferred)'
        );
        return;
      }
      const selectableSet = new Set(
        immunizationPlan.stages
          .flatMap((s) => s.vaccines)
          .filter((v) => v.selectable)
          .map((v) => v.name)
      );
      const sanitizedExtra: Record<string, string> = {};
      for (const [k, v] of Object.entries(activeDraft.extra || {})) {
        if (!v) continue;
        if (k === 'AEFI' || k === 'Next appointment' || k.startsWith('__')) {
          sanitizedExtra[k] = v;
        } else if (selectableSet.has(k) && (v === 'Received' || v === 'Not received')) {
          sanitizedExtra[k] = v;
        }
      }
      sanitizedExtra['__visitDateIso'] = todayIsoDate();
      if (!sanitizedExtra['Next appointment'] && immunizationPlan.suggestedNextAppointmentIso) {
        sanitizedExtra['Next appointment'] = immunizationPlan.suggestedNextAppointmentIso;
      }
      onCompleteEncounter({
        ...activeDraft,
        labs: [],
        results: [],
        diagnosis: '',
        rx: [],
        outcome: activeDraft.outcome || 'Completed',
        extra: sanitizedExtra,
        status: '',
        synced: false,
      });
      return;
    }
    if (pendingLabsForDraft.length > 0 && !activeDraft.bypassReason) {
      setBypassModal('save');
      return;
    }
    onCompleteEncounter({
      ...activeDraft,
      status: '',
      synced: false,
    });
  };

  const confirmBypass = () => {
    if (!bypassReasonInput.trim()) {
      onToast('Give a reason to bypass lab results');
      return;
    }
    const updated: Encounter = {
      ...draft,
      bypassReason: bypassReasonInput.trim(),
    };
    onUpdateDraft(updated);
    const mode = bypassModal;
    setBypassModal(null);
    setBypassReasonInput('');
    if (mode === 'rx') {
      handleTriggerPharmacy(updated);
    } else if (mode === 'save') {
      handleCompleteClick(updated);
    }
  };

  const renderTypeSpecificFields = (t: EncounterType) => {
    if (t === 'ANC') {
      return (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Antenatal Assessment
            </h3>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Visit number
              </div>
              {renderSingleChips('Visit', ['1', '2', '3', '4', '5', '6', '7', '8'])}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Gestation (weeks)
                </label>
                <input
                  type="text"
                  value={extra['Gestation'] || ''}
                  onChange={(e) => setExtra('Gestation', e.target.value)}
                  placeholder="e.g. 24"
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Blood pressure
                </label>
                <input
                  type="text"
                  value={extra['BP'] || ''}
                  onChange={(e) => setExtra('BP', e.target.value)}
                  placeholder="e.g. 110/70"
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Weight (kg)
                </label>
                <input
                  type="text"
                  value={extra['Weight'] || ''}
                  onChange={(e) => setExtra('Weight', e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Fundal height (cm)
                </label>
                <input
                  type="text"
                  value={extra['Fundal height'] || ''}
                  onChange={(e) => setExtra('Fundal height', e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
                />
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Fetal heart
              </div>
              {renderSingleChips('Fetal heart', ['Present', 'Absent'])}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Presentation
              </div>
              {renderSingleChips('Presentation', ['Cephalic', 'Breech', 'Other'])}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Urine protein
              </div>
              {renderSingleChips('Urine protein', ['Negative', 'Positive'])}
            </div>
          </div>

          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              ANC Interventions
            </h3>
            {renderMultiChips('Given', [
              'IPTp-SP',
              'Td vaccine',
              'ITN',
              'Iron and folic acid',
              'Deworming',
              'Birth plan counselling',
            ])}
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Danger signs
              </div>
              {renderMultiChips('Danger signs', [
                'None',
                'Bleeding',
                'Severe headache',
                'Swelling',
                'Fever',
                'Reduced fetal movement',
              ])}
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Next visit
              </label>
              <input
                type="date"
                value={extra['Next visit'] || ''}
                onChange={(e) => setExtra('Next visit', e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
              />
            </div>
          </div>
        </div>
      );
    }

    if (t === 'Family Planning') {
      return (
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
          <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
            Family Planning
          </h3>
          <div>
            <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Client type
            </div>
            {renderSingleChips('Client type', ['New acceptor', 'Revisit', 'Switching method'])}
          </div>
          {(patient.sex || '').trim().toLowerCase() !== 'male' && (
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Pregnancy ruled out
              </div>
              {renderSingleChips('Pregnancy ruled out', ['Yes', 'No'])}
            </div>
          )}
          <div>
            <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Method
            </div>
            {renderSingleChips('Method', [
              'Pills',
              'Injectable (DMPA-SC)',
              'Implant',
              'IUD',
              'Condoms',
              'Natural methods',
              'Emergency contraception',
              'Permanent method (refer)',
            ])}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Blood pressure
              </label>
              <input
                type="text"
                value={extra['BP'] || ''}
                onChange={(e) => setExtra('BP', e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Weight (kg)
              </label>
              <input
                type="text"
                value={extra['Weight'] || ''}
                onChange={(e) => setExtra('Weight', e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
              />
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Counselling done
            </div>
            {renderMultiChips('Counselling', [
              'Method options',
              'Side effects',
              'Return signs',
              'Dual protection',
            ])}
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Next appointment
            </label>
            <input
              type="date"
              value={extra['Next appointment'] || ''}
              onChange={(e) => setExtra('Next appointment', e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
            />
          </div>
        </div>
      );
    }

    if (t === 'Labour/Delivery') {
      return (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Labour &amp; Delivery
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Onset of labour (time)
                </label>
                <input
                  type="text"
                  value={extra['Onset'] || ''}
                  onChange={(e) => setExtra('Onset', e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Cervical dilatation on admission (cm)
                </label>
                <input
                  type="text"
                  value={extra['Dilatation'] || ''}
                  onChange={(e) => setExtra('Dilatation', e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Fetal heart rate (bpm)
                </label>
                <input
                  type="text"
                  value={extra['FHR'] || ''}
                  onChange={(e) => setExtra('FHR', e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Delivery time
                </label>
                <input
                  type="text"
                  value={extra['Delivery time'] || ''}
                  onChange={(e) => setExtra('Delivery time', e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
                />
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Partograph
              </div>
              {renderSingleChips('Partograph', ['Started', 'Not started'])}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Mode of delivery
              </div>
              {renderSingleChips('Mode of delivery', [
                'Spontaneous vaginal',
                'Assisted vaginal',
                'Referred for caesarean',
              ])}
            </div>
          </div>

          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Third Stage &amp; Mother
            </h3>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Active management (oxytocin)
              </div>
              {renderSingleChips('AMTSL', ['Done', 'Not done'])}
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Estimated blood loss (ml)
              </label>
              <input
                type="text"
                value={extra['Blood loss'] || ''}
                onChange={(e) => setExtra('Blood loss', e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Perineal tear
              </div>
              {renderSingleChips('Perineal tear', [
                'None',
                '1st degree',
                '2nd degree',
                '3rd or 4th (refer)',
              ])}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Maternal Complications
              </div>
              {renderMultiChips('Complications', [
                'None',
                'Haemorrhage',
                'Pre-eclampsia or eclampsia',
                'Prolonged labour',
                'Retained placenta',
              ])}
            </div>
            <div className="border-t border-[#E3ECE6] dark:border-[#24352B] pt-4 space-y-3">
              <label className="block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Maternal Clinical Assessment &amp; Diagnosis (separate from newborn observations)
              </label>
              <input
                type="text"
                value={draft.diagnosis}
                onChange={(e) => onUpdateDraft({ ...draft, diagnosis: e.target.value })}
                placeholder="Enter maternal diagnosis or assessment (e.g. Normal spontaneous vaginal delivery)"
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34]"
              />
              <div className="flex flex-wrap gap-2">
                {['Clinical diagnosis', 'Confirmed by laboratory'].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onUpdateDraft({ ...draft, diagnosisMethod: m })}
                    className={`min-h-[36px] rounded-xl border px-3 text-xs font-semibold ${
                      draft.diagnosisMethod === m
                        ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                        : 'border-[#D9E3DD] dark:border-[#26382E]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#C6DED0] dark:border-[#254434] bg-[#F7FAF8] dark:bg-[#152A1F] p-5 space-y-4">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Newborn (Live birth automatically creates a linked newborn patient record)
            </h3>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Outcome
              </div>
              {renderSingleChips('Newborn outcome', ['Live birth', 'Stillbirth'])}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Sex
              </div>
              {renderSingleChips('Newborn sex', ['Female', 'Male'])}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Birth weight (kg)
                </label>
                <input
                  type="text"
                  value={extra['Birth weight'] || ''}
                  onChange={(e) => setExtra('Birth weight', e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Apgar score (1 min / 5 min)
                </label>
                <input
                  type="text"
                  value={extra['Apgar'] || ''}
                  onChange={(e) => setExtra('Apgar', e.target.value)}
                  placeholder="e.g. 8 / 9"
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
                />
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Immediate newborn care
              </div>
              {renderMultiChips('Newborn care', [
                'Dried and warmed',
                'Skin-to-skin',
                'Early breastfeeding',
                'Cord care',
                'BCG, OPV0, Hep B0 given',
              ])}
            </div>

            <div className="border-t border-[#D9E3DD] dark:border-[#254434] pt-4 space-y-3">
              <div>
                <div className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
                  Complications, Abnormalities or Deformities at Birth
                </div>
                <p className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                  Observational assessment immediately after delivery. Does not require a confirmed medical diagnosis or laboratory test.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const current = extra['Newborn complications status'] || '';
                    onUpdateDraft({
                      ...draft,
                      extra: {
                        ...extra,
                        'Newborn complications status':
                          current === 'No obvious complications or abnormalities observed'
                            ? ''
                            : 'No obvious complications or abnormalities observed',
                        'Newborn complications observed': '',
                      },
                    });
                  }}
                  className={`min-h-[38px] rounded-xl border px-3 text-xs font-semibold transition ${
                    extra['Newborn complications status'] ===
                    'No obvious complications or abnormalities observed'
                      ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                      : 'border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] hover:border-[#0B5D34]'
                  }`}
                >
                  No obvious complications or abnormalities observed
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {[
                  'Birth asphyxia / weak cry',
                  'Respiratory distress',
                  'Congenital abnormality / deformity',
                  'Birth trauma / injury',
                  'Preterm / low birth weight',
                  'Meconium-stained liquor',
                  'Hypothermia',
                ].map((obs) => {
                  const selected = (extra['Newborn complications observed'] || '')
                    .split(', ')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  const active = selected.includes(obs);
                  return (
                    <button
                      key={obs}
                      type="button"
                      onClick={() => {
                        const next = active
                          ? selected.filter((x) => x !== obs)
                          : [...selected, obs];
                        onUpdateDraft({
                          ...draft,
                          extra: {
                            ...extra,
                            'Newborn complications observed': next.join(', '),
                            'Newborn complications status':
                              next.length > 0 ? '' : extra['Newborn complications status'] || '',
                          },
                        });
                      }}
                      className={`min-h-[38px] rounded-xl border px-3 text-xs font-semibold transition ${
                        active
                          ? 'border-[#C62828] bg-[#C62828] text-white'
                          : 'border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] hover:border-[#0B5D34]'
                      }`}
                    >
                      {obs}
                    </button>
                  );
                })}
              </div>

              <textarea
                rows={2}
                value={extra['Complications, Abnormalities or Deformities at Birth'] || ''}
                onChange={(e) =>
                  setExtra('Complications, Abnormalities or Deformities at Birth', e.target.value)
                }
                placeholder="Optional observational notes on any complications, abnormalities, or congenital deformities observed at birth"
                className="w-full rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] p-3 text-sm outline-none focus:border-[#0B5D34]"
              />
            </div>

            <div className="pt-1">
              <MedicationOrderBuilder
                title="Newborn Medication / Treatment (Optional)"
                subtitle="Prescribe or record medication provided to the newborn from the catalogue or via manual entry."
                recipient="newborn"
                stagedOrders={stagedNewbornMeds}
                orderedLabels={draft.newbornRx || []}
                sendButtonLabel="Send newborn order to pharmacy"
                onToggleCatalogueDrug={(med) => toggleCatalogueDrug(med, 'newborn')}
                onAddManualOrder={(order) =>
                  setStagedNewbornMeds((prev) => [...prev, order])
                }
                onRemoveStagedOrder={(id) =>
                  setStagedNewbornMeds((prev) => prev.filter((o) => o.id !== id))
                }
                onSendOrder={() => handleTriggerPharmacy(undefined, 'newborn')}
                onToast={onToast}
              />
            </div>
          </div>
        </div>
      );
    }

    if (t === 'PNC') {
      return (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Postnatal Assessment
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Days since delivery
                </label>
                <input
                  type="text"
                  value={extra['Days since delivery'] || ''}
                  onChange={(e) => setExtra('Days since delivery', e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Blood pressure
                </label>
                <input
                  type="text"
                  value={extra['BP'] || ''}
                  onChange={(e) => setExtra('BP', e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Temperature (°C)
                </label>
                <input
                  type="text"
                  value={extra['Temperature'] || ''}
                  onChange={(e) => setExtra('Temperature', e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
                />
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Vaginal bleeding
              </div>
              {renderSingleChips('Bleeding', ['Normal', 'Heavy'])}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Uterus
              </div>
              {renderSingleChips('Uterus', ['Well contracted', 'Not well contracted'])}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Breastfeeding
              </div>
              {renderSingleChips('Breastfeeding', ['Exclusive', 'Difficulty', 'Not breastfeeding'])}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Family planning counselling
              </div>
              {renderSingleChips('FP counselling', ['Done', 'Not done'])}
            </div>
          </div>

          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Newborn Check
            </h3>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Cord
              </div>
              {renderSingleChips('Cord', ['Clean and dry', 'Infected'])}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Jaundice
              </div>
              {renderSingleChips('Jaundice', ['None', 'Present'])}
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Weight (kg)
              </label>
              <input
                type="text"
                value={extra['Newborn weight'] || ''}
                onChange={(e) => setExtra('Newborn weight', e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Danger signs
              </div>
              {renderMultiChips('Newborn danger signs', [
                'None',
                'Fever',
                'Poor feeding',
                'Fast breathing',
                'Convulsions',
              ])}
            </div>
          </div>
        </div>
      );
    }

    if (t === 'Inpatient') {
      return (
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
          <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
            Admission &amp; Ward Care
          </h3>
          <div>
            <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Ward
            </div>
            {renderSingleChips('Ward', ['Male', 'Female', 'Maternity', 'Children'])}
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Reason for admission
            </label>
            <input
              type="text"
              value={extra['Admission reason'] || ''}
              onChange={(e) => setExtra('Admission reason', e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Vital signs
            </label>
            <input
              type="text"
              value={extra['Vitals'] || ''}
              onChange={(e) => setExtra('Vitals', e.target.value)}
              placeholder="Temp, pulse, BP, resp. rate"
              className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Progress note
            </label>
            <textarea
              rows={2}
              value={extra['Progress'] || ''}
              onChange={(e) => setExtra('Progress', e.target.value)}
              className="w-full rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] p-3 text-sm"
            />
          </div>
        </div>
      );
    }

    if (t === 'Growth and Nutrition') {
      return (
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
          <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
            Growth &amp; Nutrition
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Weight (kg)
              </label>
              <input
                type="text"
                value={extra['Weight'] || ''}
                onChange={(e) => setExtra('Weight', e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Height or length (cm)
              </label>
              <input
                type="text"
                value={extra['Height'] || ''}
                onChange={(e) => setExtra('Height', e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                MUAC (cm)
              </label>
              <input
                type="text"
                value={extra['MUAC'] || ''}
                onChange={(e) => setExtra('MUAC', e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
              />
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              MUAC colour
            </div>
            {renderSingleChips('MUAC colour', ['Green', 'Yellow', 'Red'])}
          </div>
          <div>
            <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Oedema
            </div>
            {renderSingleChips('Oedema', ['None', 'Present'])}
          </div>
          <div>
            <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Nutrition status
            </div>
            {renderSingleChips('Nutrition status', [
              'Normal',
              'Moderate acute malnutrition',
              'Severe acute malnutrition',
            ])}
          </div>
          <div>
            <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Intervention
            </div>
            {renderMultiChips('Intervention', [
              'Counselling',
              'RUTF given',
              'Deworming',
              'Referred to stabilisation centre',
            ])}
          </div>
        </div>
      );
    }

    if (t === 'Immunization') {
      if (!immunizationPlan.eligible) {
        return (
          <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-[#FFF8E6] dark:bg-[#2B2210] p-6 space-y-3">
            <div className="flex items-start gap-3">
              <ShieldAlert className="h-5 w-5 text-[#9A5B00] dark:text-amber-300 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="font-display text-base font-bold text-[#7A4B00] dark:text-amber-200">
                  Not eligible for Routine Childhood Immunization
                </h3>
                <p className="text-sm text-[#5D4316] dark:text-amber-100/90">
                  {immunizationPlan.ineligibleReason}
                </p>
                <p className="text-xs text-[#6B542B] dark:text-amber-200/80">
                  Routine childhood immunization (including HPV for girls aged 9–14 years) applies only to patients under 15 years of age.
                </p>
              </div>
            </div>
            <div>
              <button
                type="button"
                onClick={onBackHome}
                className="min-h-[42px] rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B]"
              >
                Return to Home
              </button>
            </div>
          </div>
        );
      }

      const effectiveCompleted =
        immunizationPlan.completedCount + immunizationPlan.receivedTodayCount;

      return (
        <div className="space-y-4">
          {/* Child Age & Journey Summary */}
          <div className="rounded-2xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0B5D34] text-white shrink-0">
                  <Syringe className="h-4 w-4" />
                </div>
                <div>
                  <div className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
                    NPHCDA Immunization Journey · {immunizationPlan.ageInfo.ageLabel}
                  </div>
                  <div className="text-xs text-[#394A40] dark:text-[#C8DAD0]">
                    {patient.sex}
                    {immunizationPlan.ageInfo.dobIso
                      ? ` · DOB ${formatShortIsoDate(immunizationPlan.ageInfo.dobIso)}`
                      : ' · DOB not on file (verify date of birth)'}
                  </div>
                </div>
              </div>
              <div className="text-right font-mono-tabular">
                <div className="text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
                  {effectiveCompleted} / {immunizationPlan.totalApplicableCount} doses
                </div>
                <div className="text-[11px] text-[#394A40] dark:text-[#C8DAD0]">
                  {immunizationPlan.progressPercent}% of schedule
                </div>
              </div>
            </div>

            <div className="h-2 w-full overflow-hidden rounded-full bg-white/70 dark:bg-[#22392C]">
              <div
                className="h-full rounded-full bg-[#0B5D34] dark:bg-[#39C27A] transition-all"
                style={{ width: `${immunizationPlan.progressPercent}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-lg bg-white/80 dark:bg-[#1C3427] px-2.5 py-1 font-semibold text-[#0B5D34] dark:text-[#39C27A]">
                {immunizationPlan.dueNowCount > 0
                  ? `${immunizationPlan.dueNowCount} dose(s) unlocked & due today`
                  : 'No doses due today — child is up to date'}
              </span>
              {immunizationPlan.overdueCount > 0 && (
                <span className="rounded-lg bg-[#FFF3D6] dark:bg-[#382A0E] px-2.5 py-1 font-semibold text-[#8A5A00] dark:text-amber-300">
                  {immunizationPlan.overdueCount} overdue catch-up
                </span>
              )}
              {immunizationPlan.suggestedNextAppointmentIso && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-white/80 dark:bg-[#1C3427] px-2.5 py-1 font-medium text-[#394A40] dark:text-[#C8DAD0]">
                  <Calendar className="h-3.5 w-3.5 text-[#0B5D34] dark:text-[#39C27A]" />
                  Next: {immunizationPlan.nextMilestoneLabel} (
                  {formatShortIsoDate(immunizationPlan.suggestedNextAppointmentIso)})
                </span>
              )}
            </div>

            <p className="text-[11px] text-[#394A40] dark:text-[#B8CFC2]">
              Only doses due for this child&apos;s age and sequential spacing are unlocked. Completed historical doses and future follow-up doses remain locked so multi-dose series cannot be ticked all at once.
            </p>
          </div>

          {!immunizationPlan.ageInfo.hasDob && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-[#FFF8E6] dark:bg-[#2B2210] px-4 py-3 text-xs text-[#7A4B00] dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                This legacy record has no Date of Birth saved. Schedule milestones are estimated from the recorded age ({immunizationPlan.ageInfo.ageLabel}). Confirm child&apos;s age before vaccinating.
              </span>
            </div>
          )}

          {/* Stage Cards */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {immunizationPlan.stages.map((stageItem) => {
              const allDone = stageItem.completedCount === stageItem.totalCount;
              const hasDue = stageItem.dueCount > 0;
              return (
                <div
                  key={stageItem.stageLabel}
                  className={`rounded-2xl border p-4 space-y-3 transition ${
                    hasDue
                      ? 'border-[#0B5D34] dark:border-[#39C27A] bg-white dark:bg-[#15221B]'
                      : allDone
                      ? 'border-[#C6DED0] dark:border-[#244030] bg-[#F7FBF8] dark:bg-[#132119]'
                      : 'border-[#E3ECE6] dark:border-[#202F26] bg-[#FAFDFB] dark:bg-[#121C16] opacity-85'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
                      {stageItem.stageLabel}
                    </h3>
                    {allDone ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#E6F3EC] dark:bg-[#1B3326] px-2.5 py-0.5 text-[11px] font-bold text-[#0B5D34] dark:text-[#39C27A]">
                        <CheckCircle2 className="h-3 w-3" />
                        Completed
                      </span>
                    ) : hasDue ? (
                      <span className="rounded-full bg-[#0B5D34] px-2.5 py-0.5 text-[11px] font-bold text-white">
                        {stageItem.dueCount} due
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF3F0] dark:bg-[#1E2D24] px-2.5 py-0.5 text-[11px] font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                        <Lock className="h-3 w-3" />
                        Locked
                      </span>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    {stageItem.vaccines.map((vax) => {
                      if (vax.status === 'completed') {
                        return (
                          <div
                            key={vax.name}
                            className="flex items-center justify-between gap-2 border-b border-[#EEF3F0] dark:border-[#223229] pb-2 last:border-b-0 last:pb-0"
                          >
                            <div>
                              <div className="text-xs font-bold text-[#13221A] dark:text-[#EAF2ED]">
                                {vax.name}
                              </div>
                              <div className="text-[11px] text-[#0B5D34] dark:text-[#39C27A]">
                                Given {vax.priorDateLabel || 'earlier visit'}
                              </div>
                            </div>
                            <span className="inline-flex items-center gap-1 rounded-lg bg-[#E6F3EC] dark:bg-[#1B3326] px-2.5 py-1.5 text-[11px] font-bold text-[#0B5D34] dark:text-[#39C27A] shrink-0">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Received
                            </span>
                          </div>
                        );
                      }

                      if (!vax.selectable) {
                        return (
                          <div
                            key={vax.name}
                            className="flex items-center justify-between gap-2 border-b border-[#EEF3F0] dark:border-[#223229] pb-2 last:border-b-0 last:pb-0 opacity-75"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#5D6E64] dark:text-[#98AEA1]">
                                {vax.name}
                              </div>
                              <div className="text-[11px] text-[#6B7C72] dark:text-[#84998D]">
                                {vax.lockReason}
                              </div>
                            </div>
                            <span className="inline-flex items-center gap-1 rounded-lg border border-[#D9E3DD] dark:border-[#26382E] px-2 py-1 text-[11px] font-semibold text-[#6B7C72] dark:text-[#84998D] shrink-0">
                              <Lock className="h-3 w-3" />
                              {vax.status === 'upcoming' ? 'Upcoming' : 'Locked'}
                            </span>
                          </div>
                        );
                      }

                      const currentVal = vax.currentSelection || '';
                      return (
                        <div
                          key={vax.name}
                          className="flex items-center justify-between gap-2 border-b border-[#EEF3F0] dark:border-[#223229] pb-2 last:border-b-0 last:pb-0"
                        >
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold text-[#13221A] dark:text-[#EAF2ED]">
                                {vax.name}
                              </span>
                              {vax.status === 'overdue' && (
                                <span className="rounded bg-[#FFF3D6] dark:bg-[#382A0E] px-1.5 py-0.5 text-[10px] font-bold text-[#8A5A00] dark:text-amber-300">
                                  Overdue
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#5D6E64] dark:text-[#98AEA1]">
                              {vax.status === 'overdue' ? 'Catch-up dose due now' : 'Due for current stage'}
                            </div>
                          </div>
                          <div className="flex gap-1.5 shrink-0">
                            {(['Received', 'Not received'] as const).map((status) => (
                              <button
                                key={status}
                                type="button"
                                onClick={() =>
                                  setExtra(vax.name, currentVal === status ? '' : status)
                                }
                                className={`min-h-[34px] rounded-lg border px-2.5 text-[11px] font-semibold transition ${
                                  currentVal === status
                                    ? status === 'Received'
                                      ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                                      : 'border-[#8A5A00] bg-[#8A5A00] text-white'
                                    : 'border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] hover:border-[#0B5D34]'
                                }`}
                              >
                                {status}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              Safety &amp; Follow-up
            </h3>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Adverse event after immunization (AEFI)
              </div>
              {renderSingleChips('AEFI', ['None', 'Mild', 'Serious (report)'])}
            </div>
            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Next appointment
                </label>
                {immunizationPlan.suggestedNextAppointmentIso &&
                  extra['Next appointment'] !== immunizationPlan.suggestedNextAppointmentIso && (
                    <button
                      type="button"
                      onClick={() =>
                        setExtra('Next appointment', immunizationPlan.suggestedNextAppointmentIso!)
                      }
                      className="text-[11px] font-bold text-[#0B5D34] dark:text-[#39C27A] hover:underline"
                    >
                      Use suggested: {formatShortIsoDate(immunizationPlan.suggestedNextAppointmentIso)} (
                      {immunizationPlan.nextMilestoneLabel})
                    </button>
                  )}
              </div>
              <input
                type="date"
                value={extra['Next appointment'] || ''}
                onChange={(e) => setExtra('Next appointment', e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3 text-sm font-mono-tabular"
              />
            </div>
          </div>
        </div>
      );
    }

    return null;
  };

  return (
    <div className="space-y-5 max-w-4xl">
      {/* Lab results & scan attachments card if any labs ordered */}
      {hasLabSection && draft.labs.length > 0 && (() => {
        const draftAttachments = parseEncounterAttachments(draft.extra);
        const labAttachments = draftAttachments.filter((a) => a.source === 'lab');
        return (
          <div
            className={`rounded-2xl border p-4 bg-white dark:bg-[#15221B] space-y-2.5 ${
              pendingLabsForDraft.length > 0
                ? 'border-amber-300 dark:border-amber-800'
                : 'border-[#0B5D34] dark:border-[#39C27A]'
            }`}
          >
            <div className="flex items-center gap-2 font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
              <FlaskConical className="h-4 w-4" />
              Investigation &amp; Scan Results
            </div>
            <div className="space-y-1 text-sm">
              {draft.results.map((r, i) => (
                <div key={i} className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A] shrink-0" />
                  <span
                    className={
                      /Positive|Abnormal|Follow-up|Elevated/i.test(r)
                        ? 'font-bold text-[#C62828] dark:text-rose-400'
                        : ''
                    }
                  >
                    {r}
                  </span>
                </div>
              ))}
              {pendingLabsForDraft.length > 0 ? (
                <div className="text-xs font-semibold text-[#8A5A00] dark:text-amber-300">
                  Awaiting lab/imaging: {pendingLabsForDraft.map((t) => t.tests).join(', ')}
                </div>
              ) : (
                <div className="text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]">
                  All results are back. Enter the diagnosis and treatment below.
                </div>
              )}
              {draft.bypassReason && (
                <div className="text-xs font-bold text-[#C62828] dark:text-rose-400">
                  Lab result bypassed — Reason: {draft.bypassReason}
                </div>
              )}
            </div>
            {labAttachments.length > 0 && (
              <div className="pt-1 border-t border-[#E6EFE9] dark:border-[#24352B]">
                <div className="text-[11px] font-bold uppercase tracking-wide text-[#5D6E64] dark:text-[#98AEA1] mb-1">
                  Attached Scan / Lab Photos ({labAttachments.length}) — tap to enlarge
                </div>
                <ScanAttachmentStrip attachments={labAttachments} />
              </div>
            )}
          </div>
        );
      })()}

      {/* Previous visit & timestamp */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="md:col-span-2 rounded-2xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] p-4">
          <div className="font-display text-xs font-bold uppercase tracking-wide text-[#0B5D34] dark:text-[#39C27A]">
            Previous Visit
          </div>
          {latestVisit ? (
            <div className="mt-1 text-xs text-[#394A40] dark:text-[#C8DAD0]">
              <strong>
                {latestVisit.type} · {latestVisit.time}
              </strong>
              {latestVisit.diagnosis ? ` — ${latestVisit.diagnosis}` : ''}
              {latestVisit.rx.length ? ` · Rx: ${latestVisit.rx.join(', ')}` : ''}
            </div>
          ) : (
            <div className="mt-1 text-xs text-[#394A40] dark:text-[#C8DAD0]">
              First visit. No previous history on record.
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4">
          <div className="font-display text-xs font-bold uppercase tracking-wide text-[#0B5D34] dark:text-[#39C27A]">
            Encounter Time
          </div>
          <div className="mt-1 text-xs font-mono-tabular text-[#5D6E64] dark:text-[#98AEA1]">
            {draft.time} · recorded automatically
          </div>
        </div>
      </div>

      {/* Complaint and findings (all except Immunization) */}
      {draft.type !== 'Immunization' && (
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3">
          <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
            {draft.type === 'ANC' ? 'Gestation & Clinical Findings' : 'Complaint & Findings'}
          </h3>
          <textarea
            rows={3}
            value={draft.complaint}
            onChange={(e) => onUpdateDraft({ ...draft, complaint: e.target.value })}
            placeholder="Enter complaint and clinical findings"
            className="w-full rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] p-3 text-sm outline-none focus:border-[#0B5D34]"
          />
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={dictation.isTranscribing}
              onClick={dictation.toggleDictation}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition disabled:opacity-60 ${
                dictation.isListening
                  ? 'border-[#C62828] bg-[#C62828] text-white hover:bg-[#A61E1E]'
                  : 'border-[#0B5D34] dark:border-[#39C27A] text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC] dark:hover:bg-[#1B3326]'
              }`}
            >
              {dictation.isTranscribing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Transcribing dictation…
                </>
              ) : dictation.isListening ? (
                <>
                  <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
                  <Square className="h-3.5 w-3.5 fill-current" />
                  {dictation.engine === 'recorder'
                    ? `Stop & transcribe (${formatDictationTime(dictation.elapsedSeconds)})`
                    : `Stop dictating (${formatDictationTime(dictation.elapsedSeconds)})`}
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" />
                  Dictate findings
                </>
              )}
            </button>

            {dictation.isListening && (
              <span className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                {dictation.engine === 'recorder'
                  ? 'Recording audio — tap Stop when finished'
                  : 'Listening — speak clearly into your microphone'}
              </span>
            )}
          </div>

          {dictation.interimText && (
            <div className="rounded-xl border border-[#C6DED0] dark:border-[#254434] bg-[#F4FAF6] dark:bg-[#16271E] px-3 py-2 text-xs italic text-[#2F4F3E] dark:text-[#B5D2C1]">
              {dictation.interimText}…
            </div>
          )}

          {dictation.error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-[#FDE4E4] dark:bg-[#381B1B] px-3 py-2 text-xs font-medium text-[#C62828] dark:text-rose-200"
            >
              {dictation.error}
            </div>
          )}
        </div>
      )}

      {/* Specialized fields */}
      {renderTypeSpecificFields(draft.type)}

      {/* Stage 1: Categorized Investigations & Imaging */}
      {hasLabSection && stage === 1 && (() => {
        const searchTerm = labSearch.trim().toLowerCase();
        const visibleGroups = LAB_INVESTIGATION_GROUPS.filter(
          (g) => labCategoryFilter === 'all' || g.id === labCategoryFilter
        )
          .map((g) => ({
            ...g,
            items: g.items.filter(
              (item) =>
                !searchTerm ||
                item.name.toLowerCase().includes(searchTerm) ||
                g.label.toLowerCase().includes(searchTerm)
            ),
          }))
          .filter((g) => g.items.length > 0);

        const handleAddCustomInvestigation = () => {
          const clean = customLabInput.trim();
          if (!clean) return;
          if (!selectedLabs.some((x) => x.toLowerCase() === clean.toLowerCase())) {
            setSelectedLabs((prev) => [...prev, clean]);
          }
          setCustomLabInput('');
        };

        return (
          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
                  Stage 1 — Laboratory &amp; Imaging Investigations
                </h3>
                <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1] mt-0.5">
                  Select lab tests or scans to order, or add a custom investigation below.
                </p>
              </div>
              {selectedLabs.length > 0 && (
                <span className="inline-flex items-center self-start sm:self-auto rounded-lg bg-[#E6F3EC] dark:bg-[#1B3326] px-2.5 py-1 text-xs font-bold text-[#0B5D34] dark:text-[#7CE0AC]">
                  {selectedLabs.length} selected
                </span>
              )}
            </div>

            {/* Category filter tabs + quick search */}
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setLabCategoryFilter('all')}
                  className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold border transition ${
                    labCategoryFilter === 'all'
                      ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                      : 'border-[#D9E3DD] dark:border-[#26382E] text-[#4B5D52] dark:text-[#A5B8AD]'
                  }`}
                >
                  All
                </button>
                {LAB_INVESTIGATION_GROUPS.map((group) => (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => setLabCategoryFilter(group.id)}
                    className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold border transition inline-flex items-center gap-1.5 ${
                      labCategoryFilter === group.id
                        ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                        : 'border-[#D9E3DD] dark:border-[#26382E] text-[#4B5D52] dark:text-[#A5B8AD]'
                    }`}
                  >
                    {group.id === 'imaging' && <Camera className="h-3.5 w-3.5" />}
                    {group.shortLabel}
                  </button>
                ))}
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#6B7C72]" />
                <input
                  type="text"
                  value={labSearch}
                  onChange={(e) => setLabSearch(e.target.value)}
                  placeholder="Filter tests or scans (e.g. Malaria, FBC, Ultrasound, X-Ray, HIV)…"
                  className="w-full min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] pl-9 pr-8 text-xs outline-none focus:border-[#0B5D34]"
                />
                {labSearch && (
                  <button
                    type="button"
                    onClick={() => setLabSearch('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7C72] hover:text-[#13221A]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Selected summary bar (allows removing any item including custom investigations) */}
            {selectedLabs.length > 0 && (
              <div className="rounded-xl border border-[#C6DED0] dark:border-[#264636] bg-[#F4FAF6] dark:bg-[#16271E] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#0B5D34] dark:text-[#39C27A]">
                    Selected to Order ({selectedLabs.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedLabs([])}
                    className="text-[11px] font-semibold text-[#5D6E64] hover:text-[#C62828]"
                  >
                    Clear all
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedLabs.map((test) => (
                    <span
                      key={test}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B5D34] px-2.5 py-1 text-xs font-semibold text-white"
                    >
                      {test}
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedLabs((prev) => prev.filter((x) => x !== test))
                        }
                        aria-label={`Remove ${test}`}
                        className="rounded hover:bg-white/20 p-0.5"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Categorized investigations list */}
            <div className="space-y-4">
              {visibleGroups.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#D9E3DD] dark:border-[#26382E] p-4 text-center text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                  No catalogue investigation matched "{labSearch}". Add it below as a custom investigation.
                </div>
              ) : (
                visibleGroups.map((group) => (
                  <div key={group.id} className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-bold text-[#13221A] dark:text-[#EAF2ED] flex items-center gap-1.5">
                        {group.id === 'imaging' && (
                          <Camera className="h-3.5 w-3.5 text-[#0B5D34] dark:text-[#39C27A]" />
                        )}
                        {group.label}
                      </div>
                      <span className="text-[11px] text-[#6B7C72] dark:text-[#84998D] hidden sm:inline">
                        {group.description}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {group.items.map((item) => {
                        const on = selectedLabs.includes(item.name);
                        return (
                          <button
                            key={item.name}
                            type="button"
                            onClick={() =>
                              setSelectedLabs((prev) =>
                                prev.includes(item.name)
                                  ? prev.filter((x) => x !== item.name)
                                  : [...prev, item.name]
                              )
                            }
                            className={`min-h-[38px] rounded-xl border px-3 text-xs font-semibold transition inline-flex items-center gap-1.5 ${
                              on
                                ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                                : 'border-[#D9E3DD] dark:border-[#26382E] hover:border-[#0B5D34]/50'
                            }`}
                          >
                            {item.isImaging && (
                              <Camera className="h-3.5 w-3.5 opacity-80 shrink-0" />
                            )}
                            {item.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Custom investigation quick add */}
            <div className="pt-2 border-t border-[#EBF1ED] dark:border-[#24352B]">
              <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Need another test or scan not listed above?
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customLabInput}
                  onChange={(e) => setCustomLabInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomInvestigation();
                    }
                  }}
                  placeholder="Type custom investigation (e.g. Pelvic Scan, HbA1c, Thyroid Panel)…"
                  className="flex-1 min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs outline-none focus:border-[#0B5D34]"
                />
                <button
                  type="button"
                  onClick={handleAddCustomInvestigation}
                  disabled={!customLabInput.trim()}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[#0B5D34] dark:border-[#39C27A] px-3.5 text-xs font-bold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC] dark:hover:bg-[#1B3326] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </div>
            </div>

            {draft.labs.length > 0 && (
              <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                Already ordered: {draft.labs.join(', ')}
              </div>
            )}
            <div className="flex flex-col sm:flex-row gap-3 pt-1">
              <button
                type="button"
                onClick={handleSendWait}
                className="min-h-[46px] flex-1 rounded-xl bg-[#0B5D34] px-4 text-sm font-bold text-white hover:bg-[#094D2B]"
              >
                Send lab / scan order and wait for results
              </button>
              <button
                type="button"
                onClick={handleProceedWithoutLab}
                className="min-h-[46px] flex-1 rounded-xl border border-[#0B5D34] dark:border-[#39C27A] px-4 text-sm font-semibold text-[#0B5D34] dark:text-[#39C27A]"
              >
                {hasDxSection
                  ? 'No investigation needed. Continue to diagnosis'
                  : 'No investigation needed. Continue to treatment & outcome'}
              </button>
            </div>
          </div>
        );
      })()}

      {/* External Scan / Lab Report Photos (brought from outside or attached directly by clinician) */}
      {draft.type !== 'Immunization' && (() => {
        const allAttachments = parseEncounterAttachments(draft.extra);
        const clinicalAttachments = allAttachments.filter(
          (a) => a.source === 'clinical' || !hasLabSection || draft.labs.length === 0
        );
        const handleAttachClinicalScan = (att: DiagnosticAttachment) => {
          onUpdateDraft({
            ...draft,
            extra: mergeEncounterAttachments(draft.extra, [att]),
          });
          onToast(`Attached "${att.label}" to encounter.`);
        };
        const handleRemoveAttachment = (attId: string) => {
          const remaining = allAttachments.filter((a) => a.id !== attId);
          onUpdateDraft({
            ...draft,
            extra: setEncounterAttachments(draft.extra, remaining),
          });
          onToast('Attachment removed.');
        };

        return (
          <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A] flex items-center gap-1.5">
                  <ImageIcon className="h-4 w-4" />
                  External Scan / Lab Report Photos
                </h3>
                <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1] mt-0.5">
                  Attach ultrasound scans, X-rays, ECGs, or printed lab reports brought by the patient. Syncs with the encounter.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setScanModalOpen(true)}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#0B5D34] dark:border-[#39C27A] bg-[#E6F3EC]/60 dark:bg-[#1B3326] px-3.5 text-xs font-bold text-[#0B5D34] dark:text-[#7CE0AC] hover:bg-[#E6F3EC] shrink-0"
              >
                <Camera className="h-4 w-4" />
                Attach Scan / Photo
              </button>
            </div>

            {clinicalAttachments.length > 0 && (
              <ScanAttachmentStrip
                attachments={clinicalAttachments}
                editable
                onRemove={handleRemoveAttachment}
              />
            )}

            <ScanCaptureModal
              open={scanModalOpen}
              title="Attach Scan or External Lab Report"
              subtitle="Capture a clear photo of an ultrasound, X-ray, ECG, or external lab printout, or upload from your device."
              defaultLabel="External Scan / Lab Report"
              source="clinical"
              recordedBy={state.staffName}
              onAttach={handleAttachClinicalScan}
              onClose={() => setScanModalOpen(false)}
            />
          </div>
        );
      })()}

      {/* Stage 2: Diagnosis, Medication & Outcome */}
      {stage === 2 && (
        <>
          {hasDxSection && draft.type !== 'Labour/Delivery' && (
            <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
              <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
                Diagnosis
              </h3>
              <input
                type="text"
                value={draft.diagnosis}
                onChange={(e) => onUpdateDraft({ ...draft, diagnosis: e.target.value })}
                placeholder="Enter diagnosis (e.g. Uncomplicated malaria)"
                className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34]"
              />
              <div>
                <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Diagnosis method
                </div>
                <div className="flex flex-wrap gap-2">
                  {['Confirmed by laboratory', 'Clinical diagnosis'].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onUpdateDraft({ ...draft, diagnosisMethod: m })}
                      className={`min-h-[40px] rounded-xl border px-3.5 text-xs font-semibold ${
                        draft.diagnosisMethod === m
                          ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                          : 'border-[#D9E3DD] dark:border-[#26382E]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {hasRxSection && (
            <MedicationOrderBuilder
              title={
                draft.type === 'Labour/Delivery'
                  ? 'Maternal Medication & Treatment'
                  : 'Medication & Treatment'
              }
              subtitle={
                draft.type === 'Labour/Delivery'
                  ? 'Medications prescribed for the mother (kept separate from newborn treatment).'
                  : undefined
              }
              recipient={draft.type === 'Labour/Delivery' ? 'mother' : 'patient'}
              stagedOrders={stagedMeds}
              orderedLabels={draft.rx}
              onToggleCatalogueDrug={(med) =>
                toggleCatalogueDrug(med, draft.type === 'Labour/Delivery' ? 'mother' : 'patient')
              }
              onAddManualOrder={(order) => setStagedMeds((prev) => [...prev, order])}
              onRemoveStagedOrder={(id) =>
                setStagedMeds((prev) => prev.filter((o) => o.id !== id))
              }
              onSendOrder={() =>
                handleTriggerPharmacy(
                  undefined,
                  draft.type === 'Labour/Delivery' ? 'mother' : 'patient'
                )
              }
              onToast={onToast}
            />
          )}

          {!(draft.type === 'Immunization' && !immunizationPlan.eligible) && (
            <>
              <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3">
                <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
                  Outcome
                </h3>
                <div className="flex flex-wrap gap-2">
                  {(ENCOUNTER_OUTCOMES[draft.type] || ENCOUNTER_OUTCOMES.OPD).map((out) => (
                    <button
                      key={out}
                      type="button"
                      onClick={() => onUpdateDraft({ ...draft, outcome: out })}
                      className={`min-h-[40px] rounded-xl border px-3.5 text-xs font-semibold ${
                        draft.outcome === out
                          ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                          : 'border-[#D9E3DD] dark:border-[#26382E]'
                      }`}
                    >
                      {out}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleCompleteClick()}
                className="w-full sm:w-auto min-h-[48px] rounded-xl bg-[#0B5D34] px-8 py-3 text-sm font-bold text-white hover:bg-[#094D2B]"
              >
                Complete {draft.type} encounter
              </button>
            </>
          )}
        </>
      )}

      {/* Lab Bypass Guard Modal */}
      {bypassModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-[#15221B] p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-2 font-display text-lg font-bold text-[#C62828] dark:text-rose-400">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              Lab result still pending
            </div>
            <p className="text-xs leading-relaxed text-[#5D6E64] dark:text-[#98AEA1]">
              Treating before laboratory results return can lead to missed or incorrect treatment. Bypass only when waiting could harm the patient (such as an emergency). Your reason is permanently logged in the patient history.
            </p>
            <input
              type="text"
              value={bypassReasonInput}
              onChange={(e) => setBypassReasonInput(e.target.value)}
              placeholder="Reason for bypass (required)"
              className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm"
            />
            <div className="space-y-2">
              <button
                type="button"
                onClick={confirmBypass}
                className="w-full min-h-[44px] rounded-xl bg-[#C62828] px-4 text-sm font-bold text-white hover:bg-[#A61E1E]"
              >
                Bypass lab result
              </button>
              <button
                type="button"
                onClick={() => {
                  const mode = bypassModal;
                  setBypassModal(null);
                  if (mode === 'save') {
                    onSaveAndWaitForLab({ ...draft, status: 'open', stage: 1 });
                  }
                }}
                className="w-full min-h-[44px] rounded-xl border border-[#0B5D34] text-sm font-semibold text-[#0B5D34] dark:text-[#39C27A]"
              >
                {bypassModal === 'save' ? 'Save and wait for the result' : 'Wait for the result'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
