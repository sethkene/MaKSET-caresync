import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Fingerprint,
  Loader2,
  QrCode,
  Search,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import {
  getWardsForLga,
  NIGERIA_LGAS,
  NIGERIA_STATES,
} from '../data/nigeriaGeoData';
import type { NinConflictMatch } from '../services/cloudSyncService';
import {
  CareSyncState,
  FacilityConfig,
  LgaRecord,
  Patient,
  StateRecord,
} from '../types/caresync';
import {
  getDisplayPatientId,
  isValidNin,
  maskNin,
  normalizeNin,
} from '../utils/patientIdentity';

const CUSTOM_WARD_OPTION = '__custom__';

function getInitials(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

interface PatientSearchViewProps {
  state: CareSyncState;
  query: string;
  onQueryChange: (q: string) => void;
  onSelectPatient: (patientId: string) => void;
  onRegisterNew: () => void;
}

export const PatientSearchView: React.FC<PatientSearchViewProps> = ({
  state,
  query,
  onQueryChange,
  onSelectPatient,
  onRegisterNew,
}) => {
  const [qrModalOpen, setQrModalOpen] = useState(false);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return state.patients;
    return state.patients.filter((p) =>
      `${p.name} ${p.shortId || ''} ${p.id} ${p.nin || ''} ${p.phone || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [query, state.patients]);

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7C72]" />
            <input
              type="text"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="Search by name, Patient ID, phone, or NIN"
              className="w-full min-h-[46px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#F7FAF8] dark:bg-[#192820] pl-10 pr-4 text-sm outline-none focus:border-[#0B5D34] dark:focus:border-[#39C27A]"
            />
          </div>
          <button
            type="button"
            onClick={() => setQrModalOpen(true)}
            className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#0B5D34] dark:border-[#39C27A] px-4 py-2.5 text-sm font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC] dark:hover:bg-[#1B3326] whitespace-nowrap shrink-0"
          >
            <QrCode className="h-4 w-4" />
            Scan Patient QR
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between text-xs text-[#5D6E64] dark:text-[#98AEA1]">
          <span>
            {query.trim()
              ? `${results.length} matching ${results.length === 1 ? 'patient' : 'patients'} on this device`
              : `Patients indexed on this device (${state.patients.length})`}
          </span>
          {query && (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              className="font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:underline"
            >
              Clear search
            </button>
          )}
        </div>

        <div className="mt-3 space-y-2.5">
          {results.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#CBD7CF] dark:border-[#2C4235] p-6 text-center">
              <p className="text-sm font-medium text-[#5D6E64] dark:text-[#98AEA1]">
                No matching patient record found on this device.
              </p>
              <button
                type="button"
                onClick={onRegisterNew}
                className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0B5D34] px-4 py-2 text-sm font-bold text-white hover:bg-[#094D2B]"
              >
                <UserPlus className="h-4 w-4" />
                Register as New Patient
              </button>
            </div>
          ) : (
            results.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectPatient(p.id)}
                className="flex w-full min-h-[68px] items-center justify-between gap-3 rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#FAFDFB] dark:bg-[#192820] p-3.5 text-left hover:border-[#0B5D34] dark:hover:border-[#39C27A] transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#E6F3EC] dark:bg-[#1B3326] font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
                    {getInitials(p.name)}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                      {p.name}
                    </div>
                    <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                      {p.sex} · {p.age} ·{' '}
                      <span className="font-mono-tabular">
                        {state.ninGateEnabled
                          ? `NIN ${maskNin(p.nin)} · ID ${getDisplayPatientId(p)}`
                          : `ID ${getDisplayPatientId(p)}`}
                      </span>
                    </div>
                  </div>
                </div>
                <span className="text-xs font-bold text-[#0B5D34] dark:text-[#39C27A] whitespace-nowrap shrink-0">
                  Open ›
                </span>
              </button>
            ))
          )}
        </div>
      </div>

      {state.activePermissions.patients && (
        <button
          type="button"
          onClick={onRegisterNew}
          className="inline-flex w-full sm:w-auto min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-6 py-3 text-sm font-bold text-white hover:bg-[#094D2B] whitespace-nowrap"
        >
          <UserPlus className="h-4 w-4" />
          Register New Patient
        </button>
      )}

      {qrModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">Scan Patient QR Card</h3>
              <button
                type="button"
                onClick={() => setQrModalOpen(false)}
                aria-label="Close scanner"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-1 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              Point the device camera at a MaKSET patient card QR code, or select a sample QR card below to simulate scan:
            </p>
            <div className="mt-4 space-y-2">
              {state.patients.slice(0, 4).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setQrModalOpen(false);
                    onSelectPatient(p.id);
                  }}
                  className="flex w-full min-h-[48px] items-center justify-between rounded-xl border border-[#D9E3DD] dark:border-[#24352B] px-3.5 py-2.5 text-left hover:border-[#0B5D34]"
                >
                  <div>
                    <div className="text-sm font-bold">{p.name}</div>
                    <div className="text-xs font-mono-tabular text-[#5D6E64] dark:text-[#98AEA1]">
                      QR Payload: ID {getDisplayPatientId(p)}
                    </div>
                  </div>
                  <QrCode className="h-5 w-5 text-[#0B5D34] dark:text-[#39C27A]" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface RegisterPatientViewProps {
  existingPatients: Patient[];
  ninGateEnabled: boolean;
  states?: StateRecord[];
  lgas?: LgaRecord[];
  defaultFacilityConfig?: FacilityConfig;
  onSavePatient: (patient: Omit<Patient, 'id'>) => void;
  onSelectExisting: (patientId: string) => void;
  onCheckNinConflict?: (rawNin: string) => Promise<{
    conflict: boolean;
    source?: 'local' | 'cloud';
    match: NinConflictMatch | null;
    checkedCloud: boolean;
  }>;
  onOpenRemoteMatchedPatient?: (match: NinConflictMatch) => Promise<void> | void;
  onToast: (msg: string) => void;
}

export const RegisterPatientView: React.FC<RegisterPatientViewProps> = ({
  existingPatients,
  ninGateEnabled,
  states,
  lgas,
  defaultFacilityConfig,
  onSavePatient,
  onSelectExisting,
  onCheckNinConflict,
  onOpenRemoteMatchedPatient,
  onToast,
}) => {
  const availableStates = useMemo(
    () => (states && states.length > 0 ? states : NIGERIA_STATES),
    [states]
  );
  const availableLgas = useMemo(
    () => (lgas && lgas.length > 0 ? lgas : NIGERIA_LGAS),
    [lgas]
  );

  const initialGeo = useMemo(() => {
    const matchedState =
      (defaultFacilityConfig?.stateId &&
        availableStates.find((s) => s.id === defaultFacilityConfig.stateId)) ||
      (defaultFacilityConfig?.stateName &&
        availableStates.find(
          (s) => s.name.toLowerCase() === defaultFacilityConfig.stateName.trim().toLowerCase()
        )) ||
      availableStates[0];
    const stateId = matchedState?.id || 'state-bauchi';
    const stateLgas = availableLgas.filter((l) => l.stateId === stateId);
    const matchedLga =
      (defaultFacilityConfig?.lgaId &&
        stateLgas.find((l) => l.id === defaultFacilityConfig.lgaId)) ||
      (defaultFacilityConfig?.lga &&
        stateLgas.find(
          (l) => l.name.toLowerCase() === defaultFacilityConfig.lga.trim().toLowerCase()
        )) ||
      stateLgas[0];
    const lgaId = matchedLga?.id || '';
    const lgaWards = getWardsForLga(lgaId);
    const facWardClean = (defaultFacilityConfig?.ward || '').trim();
    const matchedWard = facWardClean
      ? lgaWards.find((w) => w.toLowerCase() === facWardClean.toLowerCase())
      : undefined;
    const wardOption = matchedWard || lgaWards[0] || CUSTOM_WARD_OPTION;
    return { stateId, lgaId, wardOption };
  }, [availableLgas, availableStates, defaultFacilityConfig]);

  const [firstName, setFirstName] = useState('');
  const [surname, setSurname] = useState('');
  const [sex, setSex] = useState<'Female' | 'Male'>('Female');
  const [dob, setDob] = useState('');
  const [phone, setPhone] = useState('');
  const [selectedStateId, setSelectedStateId] = useState(initialGeo.stateId);
  const [selectedLgaId, setSelectedLgaId] = useState(initialGeo.lgaId);
  const [selectedWardOption, setSelectedWardOption] = useState(initialGeo.wardOption);
  const [customWard, setCustomWard] = useState('');
  const [address, setAddress] = useState('');
  const [allergies, setAllergies] = useState('');
  const [bloodGroup, setBloodGroup] = useState('O+');

  const stateLgas = useMemo(
    () => availableLgas.filter((l) => l.stateId === selectedStateId),
    [availableLgas, selectedStateId]
  );

  const lgaWards = useMemo(
    () => getWardsForLga(selectedLgaId),
    [selectedLgaId]
  );

  const handleStateChange = (nextStateId: string) => {
    setSelectedStateId(nextStateId);
    const nextLgas = availableLgas.filter((l) => l.stateId === nextStateId);
    const nextLgaId = nextLgas[0]?.id || '';
    setSelectedLgaId(nextLgaId);
    const nextWards = getWardsForLga(nextLgaId);
    setSelectedWardOption(nextWards[0] || CUSTOM_WARD_OPTION);
    setCustomWard('');
  };

  const handleLgaChange = (nextLgaId: string) => {
    setSelectedLgaId(nextLgaId);
    const nextWards = getWardsForLga(nextLgaId);
    setSelectedWardOption(nextWards[0] || CUSTOM_WARD_OPTION);
    setCustomWard('');
  };

  // Optional NIN capture (11 digits; verification & biometrics remain pending future admin activation)
  const [nin, setNin] = useState('');
  const [pin, setPin] = useState('');
  const [biometricConsent, setBiometricConsent] = useState(false);
  const [checkingNin, setCheckingNin] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [ninConflict, setNinConflict] = useState<{
    source?: 'local' | 'cloud';
    match: NinConflictMatch | null;
  } | null>(null);

  const fullName = `${firstName.trim()} ${surname.trim()}`.trim();
  const cleanNin = normalizeNin(nin);

  useEffect(() => {
    if (!onCheckNinConflict || cleanNin.length !== 11) {
      setNinConflict(null);
      setCheckingNin(false);
      return;
    }

    let cancelled = false;
    setCheckingNin(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await onCheckNinConflict(cleanNin);
        if (cancelled) return;
        if (res.conflict) {
          setNinConflict({ source: res.source, match: res.match });
        } else {
          setNinConflict(null);
        }
      } catch {
        if (!cancelled) setNinConflict(null);
      } finally {
        if (!cancelled) setCheckingNin(false);
      }
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cleanNin, onCheckNinConflict]);

  const potentialDuplicate = useMemo(() => {
    if (!fullName && cleanNin.length !== 11) return null;
    const normName = fullName.toLowerCase();
    const normPhone = phone.replace(/\s+/g, '');
    return (
      existingPatients.find(
        (p) =>
          (normName && p.name.toLowerCase() === normName) ||
          (normPhone.length >= 8 && (p.phone || '').replace(/\s+/g, '') === normPhone) ||
          (cleanNin.length === 11 && p.nin === cleanNin)
      ) || null
    );
  }, [cleanNin, existingPatients, fullName, phone]);

  const computeAge = (dateStr: string): string => {
    if (!dateStr) return 'Unknown age';
    const birth = new Date(`${dateStr}T00:00:00`);
    if (Number.isNaN(birth.getTime())) return 'Unknown age';
    const now = new Date();
    const diffDays = Math.floor((now.getTime() - birth.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays < 0) return '0 days';
    if (diffDays < 28) return `${diffDays} ${diffDays === 1 ? 'day' : 'days'}`;
    if (diffDays < 112) {
      const weeks = Math.floor(diffDays / 7);
      return `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`;
    }
    if (diffDays < 730) {
      const months = Math.floor(diffDays / 30.4375);
      return `${months} ${months === 1 ? 'month' : 'months'}`;
    }
    const years = Math.floor(diffDays / 365.25);
    return `${years} ${years === 1 ? 'year' : 'years'}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    if (!firstName.trim() || !surname.trim()) {
      onToast('Enter both first name and surname');
      return;
    }
    if (!dob) {
      onToast('Enter the patient’s date of birth');
      return;
    }
    const parsedDob = new Date(`${dob}T00:00:00`);
    if (Number.isNaN(parsedDob.getTime()) || parsedDob.getTime() > Date.now()) {
      onToast('Enter a valid date of birth (cannot be in the future)');
      return;
    }
    if (cleanNin.length > 0 && !isValidNin(cleanNin)) {
      onToast('NIN must be exactly 11 digits, or leave it blank');
      return;
    }
    if (cleanNin.length === 11) {
      const existingWithNin = existingPatients.find((p) => p.nin === cleanNin);
      if (existingWithNin) {
        onToast(
          `This NIN is already associated with ${existingWithNin.name} (ID ${getDisplayPatientId(existingWithNin)}).`
        );
        return;
      }

      if (onCheckNinConflict) {
        setIsSaving(true);
        try {
          const check = await onCheckNinConflict(cleanNin);
          if (check.conflict) {
            setNinConflict({ source: check.source, match: check.match });
            onToast(
              check.match
                ? `This NIN is already registered to ${check.match.fullName} (ID ${check.match.shortId}) at ${check.match.originFacilityName}. Open the existing record or clear the NIN.`
                : 'This NIN is already registered to another MaKSET patient across facilities.'
            );
            setIsSaving(false);
            return;
          }
        } finally {
          setIsSaving(false);
        }
      }
    }

    const chosenState = availableStates.find((s) => s.id === selectedStateId);
    const chosenLga = availableLgas.find((l) => l.id === selectedLgaId);
    const resolvedWard =
      selectedWardOption === CUSTOM_WARD_OPTION
        ? customWard.trim()
        : selectedWardOption.trim();

    if (!chosenState || !chosenLga) {
      onToast('Select the patient’s State and Local Government Area');
      return;
    }
    if (!resolvedWard) {
      onToast('Select a ward or enter a new ward name');
      return;
    }

    const shortState = chosenState.name.replace(/\s+State$/i, '').trim();
    const formattedLocation = [shortState, chosenLga.name, resolvedWard]
      .filter(Boolean)
      .join(' / ');

    onSavePatient({
      name: fullName,
      sex,
      dob,
      age: computeAge(dob),
      phone: phone.trim(),
      ward: formattedLocation,
      address: address.trim(),
      allergies: allergies.trim(),
      bloodGroup,
      nin: cleanNin || undefined,
      pin: pin.trim() || '1234',
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5 max-w-3xl">
      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              First name
            </label>
            <input
              type="text"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              placeholder="e.g. Hauwa"
              className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34]"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Surname
            </label>
            <input
              type="text"
              value={surname}
              onChange={(e) => setSurname(e.target.value)}
              placeholder="e.g. Garba"
              className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <div className="mb-1.5 text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Sex
            </div>
            <div className="flex gap-2">
              {(['Female', 'Male'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setSex(option)}
                  className={`min-h-[44px] flex-1 rounded-xl border px-3 text-sm font-semibold transition ${
                    sex === option
                      ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                      : 'border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] hover:border-[#0B5D34]'
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Date of birth <span className="text-[#C62828] dark:text-rose-400">*</span>
            </label>
            <input
              type="date"
              required
              max={new Date().toISOString().slice(0, 10)}
              value={dob}
              onChange={(e) => setDob(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34] font-mono-tabular"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Phone number
            </label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="e.g. 0803 555 0142"
              className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34] font-mono-tabular"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Blood group
            </label>
            <select
              value={bloodGroup}
              onChange={(e) => setBloodGroup(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34]"
            >
              {['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'Unknown'].map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              State
            </label>
            <select
              value={selectedStateId}
              onChange={(e) => handleStateChange(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34]"
            >
              {availableStates.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Local Government Area
            </label>
            <select
              value={selectedLgaId}
              onChange={(e) => handleLgaChange(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34]"
            >
              {stateLgas.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Ward
            </label>
            <select
              value={selectedWardOption}
              onChange={(e) => {
                setSelectedWardOption(e.target.value);
                if (e.target.value !== CUSTOM_WARD_OPTION) {
                  setCustomWard('');
                }
              }}
              className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34]"
            >
              {lgaWards.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
              <option value={CUSTOM_WARD_OPTION}>+ Other / Enter new ward…</option>
            </select>
          </div>
        </div>

        {selectedWardOption === CUSTOM_WARD_OPTION && (
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Enter New / Unlisted Ward Name
            </label>
            <input
              type="text"
              value={customWard}
              onChange={(e) => setCustomWard(e.target.value)}
              placeholder="Type ward name (for newly created or unlisted wards)"
              className="w-full min-h-[44px] rounded-xl border border-[#0B5D34]/60 dark:border-[#39C27A]/50 bg-white dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34]"
            />
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Residential address
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Street, compound, or landmark"
              className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Known allergies (optional)
            </label>
            <input
              type="text"
              value={allergies}
              onChange={(e) => setAllergies(e.target.value)}
              placeholder="e.g. Penicillin allergy"
              className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34]"
            />
          </div>
        </div>

        <div className="border-t border-[#E3ECE6] dark:border-[#24352B] pt-4">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label
              htmlFor="patient-nin-input"
              className="text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]"
            >
              National Identification Number (NIN){' '}
              <span className="font-normal text-[#6B7C72] dark:text-[#84998D]">(optional)</span>
            </label>
            {cleanNin.length > 0 && (
              <span
                className={`text-xs font-mono-tabular font-semibold ${
                  cleanNin.length === 11
                    ? 'text-[#0B5D34] dark:text-[#39C27A]'
                    : 'text-[#8A5A00] dark:text-amber-300'
                }`}
              >
                {cleanNin.length}/11 digits
              </span>
            )}
          </div>
          <input
            id="patient-nin-input"
            type="text"
            inputMode="numeric"
            maxLength={11}
            value={nin}
            onChange={(e) => setNin(normalizeNin(e.target.value))}
            placeholder="Enter 11-digit NIN if available (optional)"
            className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm font-mono-tabular outline-none focus:border-[#0B5D34]"
          />
          <p className="mt-1.5 text-xs text-[#6B7C72] dark:text-[#84998D]">
            Optional. Patients can complete registration with or without a NIN; a unique MaKSET Patient ID is generated automatically.
          </p>
        </div>
      </div>

      {ninGateEnabled && (
        <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
          <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
            Additional Visit Verification Settings
          </h3>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Patient PIN for later visits (4 digits)
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={4}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              placeholder="e.g. 4821 (defaults to 1234)"
              className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm font-mono-tabular outline-none focus:border-[#0B5D34]"
            />
          </div>

          <button
            type="button"
            onClick={() => setBiometricConsent((v) => !v)}
            className={`w-full min-h-[44px] rounded-xl border px-3.5 py-2 text-left text-xs font-semibold transition ${
              biometricConsent
                ? 'border-[#0B5D34] bg-[#E6F3EC] text-[#0B5D34] dark:bg-[#1B3326] dark:text-[#39C27A]'
                : 'border-[#D9E3DD] dark:border-[#26382E]'
            }`}
          >
            {biometricConsent ? '✓ ' : ''}Patient consents to future verification (pending formal authorization)
          </button>
        </div>
      )}

      {checkingNin && cleanNin.length === 11 && (
        <div className="flex items-center gap-2 rounded-xl border border-[#D9E3DD] dark:border-[#24352B] bg-[#FAFDFB] dark:bg-[#192820] px-4 py-3 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
          <Loader2 className="h-4 w-4 animate-spin shrink-0 text-[#0B5D34] dark:text-[#39C27A]" />
          <span>Checking NIN blind hash across MaKSET facilities…</span>
        </div>
      )}

      {ninConflict ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-[#FDE4E4] dark:bg-[#381B1B] p-4 text-xs text-[#9B1C1C] dark:text-rose-200">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold">
                NIN already registered {ninConflict.source === 'cloud' ? 'in MaKSET cloud registry' : 'on this device'}
              </div>
              {ninConflict.match ? (
                <div>
                  Matched Patient: <strong>{ninConflict.match.fullName}</strong> (ID{' '}
                  <span className="font-mono-tabular font-semibold">{ninConflict.match.shortId}</span>) ·{' '}
                  {ninConflict.match.originFacilityName} · NIN {ninConflict.match.ninMasked || maskNin(cleanNin)}
                </div>
              ) : (
                <div>
                  Another MaKSET patient already owns this NIN. Search for the existing patient or clear the NIN field before saving.
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            {ninConflict.match && (
              <button
                type="button"
                onClick={() => {
                  if (ninConflict.source === 'cloud' && onOpenRemoteMatchedPatient) {
                    void onOpenRemoteMatchedPatient(ninConflict.match!);
                  } else {
                    onSelectExisting(ninConflict.match!.id);
                  }
                }}
                className="min-h-[38px] rounded-lg bg-[#9B1C1C] px-3 py-1.5 text-xs font-bold text-white whitespace-nowrap"
              >
                Open Existing Record
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setNin('');
                setNinConflict(null);
              }}
              className="min-h-[38px] rounded-lg border border-rose-400/70 bg-white/80 dark:bg-black/20 px-3 py-1.5 text-xs font-semibold whitespace-nowrap"
            >
              Clear NIN
            </button>
          </div>
        </div>
      ) : potentialDuplicate ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-[#FFF3D6] dark:bg-[#2F250D] p-4 text-xs text-[#7A5100] dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <strong>Possible duplicate found on device:</strong> {potentialDuplicate.name} (ID{' '}
              {getDisplayPatientId(potentialDuplicate)}). Avoid creating duplicate records unless this is a distinct person.
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSelectExisting(potentialDuplicate.id)}
            className="min-h-[38px] rounded-lg bg-[#7A5100] px-3 py-1.5 text-xs font-bold text-white whitespace-nowrap shrink-0"
          >
            Open Existing
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2.5 rounded-xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] p-3.5 text-xs font-medium text-[#0B5D34] dark:text-[#39C27A]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>Duplicate &amp; cross-facility NIN check passed.</span>
        </div>
      )}

      <button
        type="submit"
        disabled={isSaving || checkingNin}
        className="w-full sm:w-auto min-h-[48px] rounded-xl bg-[#0B5D34] px-8 py-3 text-sm font-bold text-white hover:bg-[#094D2B] transition disabled:opacity-60"
      >
        {isSaving ? 'Checking & Saving…' : 'Save patient'}
      </button>
    </form>
  );
};

interface PatientVerifyViewProps {
  patient: Patient;
  offline: boolean;
  onVerified: (method: string, emergencyReason?: string) => void;
  onToast: (msg: string) => void;
}

export const PatientVerifyView: React.FC<PatientVerifyViewProps> = ({
  patient,
  offline,
  onVerified,
  onToast,
}) => {
  const [conn, setConn] = useState<'USB cable' | 'Bluetooth'>('USB cable');
  const [finger, setFinger] = useState('Right thumb');
  const [simResult, setSimResult] = useState<'Match' | 'No match'>('Match');
  const [scanning, setScanning] = useState(false);
  const [scanFailMsg, setScanFailMsg] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [emergencyReason, setEmergencyReason] = useState('');

  const startThumbScan = () => {
    if (scanning) return;
    setScanning(true);
    setScanFailMsg('');
    window.setTimeout(() => {
      setScanning(false);
      if (simResult === 'Match') {
        onVerified(`thumb scan, ${finger}`);
      } else {
        setScanFailMsg(
          'No match. Clean the scanner and thumb, then try another finger or use another verification method below.'
        );
      }
    }, 1200);
  };

  return (
    <div className="space-y-5 max-w-2xl">
      <div className="flex items-center gap-3 rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#E6F3EC] dark:bg-[#1B3326] font-display font-bold text-[#0B5D34] dark:text-[#39C27A]">
          {getInitials(patient.name)}
        </div>
        <div>
          <div className="font-display text-base font-bold">{patient.name}</div>
          <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1] font-mono-tabular">
            NIN {maskNin(patient.nin)} · ID {getDisplayPatientId(patient)}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-4">
        <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
          1. Connect the scanner
        </h3>
        <div className="flex gap-2">
          {(['USB cable', 'Bluetooth'] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setConn(c)}
              className={`min-h-[42px] flex-1 rounded-xl border text-xs font-semibold ${
                conn === c
                  ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                  : 'border-[#D9E3DD] dark:border-[#26382E]'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
        <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
          Scanner connected ({conn}, simulated)
        </div>
      </div>

      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 text-center space-y-4">
        <h3 className="text-left font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
          2. Scan the patient thumb
        </h3>
        <div className="flex flex-wrap justify-center gap-2">
          {['Right thumb', 'Left thumb', 'Right index', 'Left index'].map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFinger(f)}
              className={`min-h-[38px] rounded-xl border px-3 text-xs font-semibold ${
                finger === f
                  ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                  : 'border-[#D9E3DD] dark:border-[#26382E]'
              }`}
            >
              {f}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={startThumbScan}
          className={`mx-auto flex h-28 w-28 items-center justify-center rounded-full border-4 transition ${
            scanFailMsg
              ? 'border-[#C62828] text-[#C62828]'
              : 'border-[#0B5D34] text-[#0B5D34] dark:border-[#39C27A] dark:text-[#39C27A]'
          }`}
        >
          <Fingerprint className="h-12 w-12" />
        </button>

        <div className="text-sm font-bold">
          {scanning ? 'Scanning… hold still' : 'Tap icon, then place thumb on scanner'}
        </div>
        {scanFailMsg && (
          <div className="text-xs font-semibold text-[#C62828] dark:text-rose-400">
            {scanFailMsg}
          </div>
        )}

        <div className="pt-2 border-t border-[#E3ECE6] dark:border-[#24352B]">
          <div className="mb-2 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            Prototype test simulation outcome
          </div>
          <div className="flex justify-center gap-2">
            {(['Match', 'No match'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSimResult(s)}
                className={`min-h-[36px] rounded-xl border px-4 text-xs font-semibold ${
                  simResult === s
                    ? 'border-[#0B5D34] bg-[#0B5D34] text-white'
                    : 'border-[#D9E3DD] dark:border-[#26382E]'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5 space-y-3">
        <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
          Other ways to confirm
        </h3>
        <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
          Patient PIN (demo PIN: <span className="font-mono-tabular">{patient.pin || '1234'}</span>)
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            inputMode="numeric"
            maxLength={4}
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
            placeholder="4-digit PIN"
            className="flex-1 min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm font-mono-tabular"
          />
          <button
            type="button"
            onClick={() => {
              if (pinInput === (patient.pin || '1234')) {
                onVerified('patient PIN');
              } else {
                onToast('Wrong PIN');
              }
            }}
            className="min-h-[44px] rounded-xl bg-[#0B5D34] px-5 text-sm font-bold text-white whitespace-nowrap shrink-0"
          >
            Confirm
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
          <button
            type="button"
            onClick={() => onVerified('QR card')}
            className="min-h-[44px] rounded-xl border border-[#0B5D34] px-4 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC]"
          >
            Scan patient QR card
          </button>
          <button
            type="button"
            onClick={() => {
              if (offline) {
                onToast('Needs internet. Use PIN or QR card offline.');
                return;
              }
              onToast('Verification code sent to patient phone (simulated)');
              window.setTimeout(() => onVerified('SMS code'), 900);
            }}
            className="min-h-[44px] rounded-xl border border-[#0B5D34] px-4 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC]"
          >
            Code by SMS (needs internet)
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-[#15221B] p-5 space-y-3">
        <div className="flex items-center gap-2 font-display text-sm font-bold text-[#C62828] dark:text-rose-400">
          <ShieldAlert className="h-4 w-4" />
          Emergency Access Override
        </div>
        <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
          Only when the patient cannot be verified (e.g. unconscious). Access is logged and flagged on the record.
        </p>
        <input
          type="text"
          value={emergencyReason}
          onChange={(e) => setEmergencyReason(e.target.value)}
          placeholder="Reason for emergency access (required)"
          className="w-full min-h-[44px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#192820] px-3.5 text-sm"
        />
        <button
          type="button"
          onClick={() => {
            if (!emergencyReason.trim()) {
              onToast('Give a reason for emergency access');
              return;
            }
            onVerified('emergency override', emergencyReason.trim());
          }}
          className="w-full min-h-[44px] rounded-xl bg-[#C62828] px-4 text-sm font-bold text-white hover:bg-[#A61E1E]"
        >
          Open record in emergency
        </button>
      </div>
    </div>
  );
};
