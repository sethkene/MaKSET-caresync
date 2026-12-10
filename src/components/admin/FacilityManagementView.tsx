import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  Edit3,
  Eye,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { getWardsForLga } from '../../data/nigeriaGeoData';
import {
  CareSyncState,
  Facility,
  FacilityStatus,
  FacilityType,
} from '../../types/caresync';
import {
  getFacilityMetrics,
  getFacilityTypeDisplay,
} from '../../utils/adminSelectors';

const CUSTOM_WARD_OPTION = '__custom__';

type CreateFacilityOutcome =
  | { ok: true }
  | { ok: false; error: string }
  | void;

interface FacilityManagementViewProps {
  state: CareSyncState;
  onCreateFacility: (
    payload: Omit<Facility, 'id' | 'isSample'>
  ) => Promise<CreateFacilityOutcome> | CreateFacilityOutcome;
  onUpdateFacility: (
    facilityId: string,
    updates: Partial<Facility>
  ) => Promise<CreateFacilityOutcome> | CreateFacilityOutcome;
  onChangeFacilityStatus: (
    facilityId: string,
    status: FacilityStatus
  ) => Promise<CreateFacilityOutcome> | CreateFacilityOutcome;
  onDeleteFacility?: (
    facilityId: string
  ) => Promise<CreateFacilityOutcome> | CreateFacilityOutcome;
  onOpenFacilityDashboard: (facilityId: string) => void;
  onToast: (msg: string) => void;
}

export const FacilityManagementView: React.FC<FacilityManagementViewProps> = ({
  state,
  onCreateFacility,
  onUpdateFacility,
  onChangeFacilityStatus,
  onDeleteFacility,
  onOpenFacilityDashboard,
  onToast,
}) => {
  const [search, setSearch] = useState('');
  const [filterStateId, setFilterStateId] = useState<string>('All');
  const [filterLgaId, setFilterLgaId] = useState<string>('All');
  const [filterType, setFilterType] = useState<string>('All');
  const [filterStatus, setFilterStatus] = useState<string>('All');
  const [groupMode, setGroupMode] = useState<'list' | 'state' | 'lga'>('list');

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteFac, setConfirmDeleteFac] = useState<Facility | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [facName, setFacName] = useState('');
  const [facType, setFacType] = useState<FacilityType>('PHC');
  const [customTypeLabel, setCustomTypeLabel] = useState('');
  const [facStateId, setFacStateId] = useState(state.states[0]?.id || 'state-bauchi');
  const [facLgaId, setFacLgaId] = useState(
    state.lgas.find((l) => l.stateId === (state.states[0]?.id || 'state-bauchi'))?.id || ''
  );
  const [facWardSelect, setFacWardSelect] = useState(() => {
    const initialLga =
      state.lgas.find((l) => l.stateId === (state.states[0]?.id || 'state-bauchi'))?.id || '';
    return getWardsForLga(initialLga)[0] || CUSTOM_WARD_OPTION;
  });
  const [facCustomWard, setFacCustomWard] = useState('');
  const [facAddress, setFacAddress] = useState('');
  const [facCode, setFacCode] = useState('');
  const [facStatus, setFacStatus] = useState<FacilityStatus>('Active');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');

  const filterLgas = useMemo(() => {
    if (filterStateId === 'All') return state.lgas;
    return state.lgas.filter((l) => l.stateId === filterStateId);
  }, [filterStateId, state.lgas]);

  const formLgas = useMemo(
    () => state.lgas.filter((l) => l.stateId === facStateId),
    [facStateId, state.lgas]
  );

  const formWards = useMemo(() => getWardsForLga(facLgaId), [facLgaId]);

  const filteredFacilities = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.facilities.filter((f) => {
      if (filterStateId !== 'All' && f.stateId !== filterStateId) return false;
      if (filterLgaId !== 'All' && f.lgaId !== filterLgaId) return false;
      if (filterType !== 'All' && f.type !== filterType) return false;
      if (filterStatus !== 'All' && f.status !== filterStatus) return false;
      if (q) {
        const hay = `${f.name} ${f.code} ${f.ward} ${f.lga} ${f.stateName} ${f.address}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [filterLgaId, filterStateId, filterStatus, filterType, search, state.facilities]);

  const openCreateForm = () => {
    setEditingId(null);
    setFormError(null);
    setIsSubmitting(false);
    const defaultStateId = state.states[0]?.id || 'state-bauchi';
    const firstLga = state.lgas.find((l) => l.stateId === defaultStateId)?.id || '';
    const firstWards = getWardsForLga(firstLga);
    setFacName('');
    setFacType('PHC');
    setCustomTypeLabel('');
    setFacStateId(defaultStateId);
    setFacLgaId(firstLga);
    setFacWardSelect(firstWards[0] || CUSTOM_WARD_OPTION);
    setFacCustomWard('');
    setFacAddress('');
    setFacCode('');
    setFacStatus('Active');
    setAdminName('');
    setAdminEmail('');
    setFormOpen(true);
  };

  const openEditForm = (fac: Facility) => {
    setEditingId(fac.id);
    setFormError(null);
    setIsSubmitting(false);
    const lgaWards = getWardsForLga(fac.lgaId);
    const cleanFacWard = (fac.ward || '').trim();
    const matchedOfficialWard = cleanFacWard
      ? lgaWards.find((w) => w.toLowerCase() === cleanFacWard.toLowerCase())
      : undefined;
    setFacName(fac.name);
    setFacType(fac.type);
    setCustomTypeLabel(fac.customTypeLabel || '');
    setFacStateId(fac.stateId);
    setFacLgaId(fac.lgaId);
    if (matchedOfficialWard) {
      setFacWardSelect(matchedOfficialWard);
      setFacCustomWard('');
    } else if (!cleanFacWard && lgaWards.length > 0) {
      setFacWardSelect(lgaWards[0]);
      setFacCustomWard('');
    } else {
      setFacWardSelect(CUSTOM_WARD_OPTION);
      setFacCustomWard(cleanFacWard);
    }
    setFacAddress(fac.address);
    setFacCode(fac.code);
    setFacStatus(fac.status);
    setAdminName(fac.adminName || '');
    setAdminEmail(fac.adminEmail || '');
    setFormOpen(true);
  };

  const handleStateChangeInForm = (nextStateId: string) => {
    setFacStateId(nextStateId);
    const available = state.lgas.filter((l) => l.stateId === nextStateId);
    const nextLgaId = available[0]?.id || '';
    setFacLgaId(nextLgaId);
    const nextWards = getWardsForLga(nextLgaId);
    setFacWardSelect(nextWards[0] || CUSTOM_WARD_OPTION);
    setFacCustomWard('');
  };

  const handleLgaChangeInForm = (nextLgaId: string) => {
    setFacLgaId(nextLgaId);
    const nextWards = getWardsForLga(nextLgaId);
    setFacWardSelect(nextWards[0] || CUSTOM_WARD_OPTION);
    setFacCustomWard('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setFormError(null);

    if (!facName.trim()) {
      setFormError('Enter the healthcare facility name.');
      onToast('Enter the healthcare facility name');
      return;
    }
    const chosenState = state.states.find((s) => s.id === facStateId);
    const chosenLga = state.lgas.find((l) => l.id === facLgaId);
    if (!chosenState || !chosenLga) {
      setFormError('Select a valid State and Local Government Area.');
      onToast('Select a valid State and Local Government Area');
      return;
    }

    const cleanAdminName = adminName.trim();
    const cleanAdminEmail = adminEmail.trim();
    if (!editingId && (!cleanAdminName || !cleanAdminEmail)) {
      const msg = 'Enter the Administrator / Officer-in-Charge full name and email address.';
      setFormError(msg);
      onToast(msg);
      return;
    }
    if (editingId && ((cleanAdminName && !cleanAdminEmail) || (!cleanAdminName && cleanAdminEmail))) {
      const msg = 'Enter both Administrator / OC full name and email address.';
      setFormError(msg);
      onToast(msg);
      return;
    }

    let generatedCode = facCode.trim();
    if (!generatedCode) {
      const existingCodes = new Set(state.facilities.map((f) => f.code.trim().toUpperCase()));
      let seq = 1;
      let candidate = `MAK-${chosenState.code}-${chosenLga.code}-${String(seq).padStart(3, '0')}`;
      while (existingCodes.has(candidate.toUpperCase())) {
        seq += 1;
        candidate = `MAK-${chosenState.code}-${chosenLga.code}-${String(seq).padStart(3, '0')}`;
      }
      generatedCode = candidate;
    }

    const resolvedWard =
      facWardSelect === CUSTOM_WARD_OPTION
        ? facCustomWard.trim()
        : facWardSelect.trim();
    if (facWardSelect === CUSTOM_WARD_OPTION && !resolvedWard) {
      const msg = 'Enter the ward name or select an official ward from the list.';
      setFormError(msg);
      onToast(msg);
      return;
    }

    const payload: Omit<Facility, 'id' | 'isSample'> = {
      name: facName.trim(),
      type: facType,
      customTypeLabel: facType === 'Other' ? customTypeLabel.trim() || 'Health Clinic' : undefined,
      stateId: chosenState.id,
      stateName: chosenState.name,
      lgaId: chosenLga.id,
      lga: chosenLga.name,
      ward: resolvedWard || 'Central Ward',
      address: facAddress.trim() || `${chosenLga.name}, ${chosenState.name}`,
      code: generatedCode,
      status: facStatus,
      adminName: cleanAdminName || undefined,
      adminEmail: cleanAdminEmail || undefined,
    };

    setIsSubmitting(true);
    try {
      const outcome = editingId
        ? await onUpdateFacility(editingId, payload)
        : await onCreateFacility(payload);
      if (outcome && !outcome.ok) {
        setFormError(outcome.error);
        onToast(outcome.error);
        return;
      }
      setFormOpen(false);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : editingId
            ? 'Unable to save facility changes.'
            : 'Unable to register facility and send OC invitation.';
      setFormError(msg);
      onToast(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const groupedEntries = useMemo(() => {
    if (groupMode === 'list') return null;
    const map = new Map<string, Facility[]>();
    filteredFacilities.forEach((f) => {
      const key =
        groupMode === 'state' ? f.stateName : `${f.lga} LGA · ${f.stateName}`;
      const list = map.get(key) || [];
      list.push(f);
      map.set(key, list);
    });
    return Array.from(map.entries());
  }, [filteredFacilities, groupMode]);

  const renderFacilityCard = (fac: Facility) => {
    const metrics = getFacilityMetrics(state, fac);
    const staffCount = state.staffList.filter(
      (s) => s.facilityId === fac.id || s.fac === fac.name
    ).length;
    const ocStaff =
      state.staffList.find((s) => s.facilityId === fac.id && s.role === 'oc') ||
      state.staffList.find((s) => s.fac === fac.name && s.role === 'oc');

    return (
      <div
        key={fac.id}
        className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 space-y-3"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 shrink-0 text-[#0B5D34] dark:text-[#39C27A]" />
              <h3 className="truncate font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                {fac.name}
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              <span>{getFacilityTypeDisplay(fac)}</span>
              <span aria-hidden="true">·</span>
              <span>
                {fac.lga} LGA, {fac.stateName}
              </span>
              <span aria-hidden="true">·</span>
              <span>{fac.ward}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{fac.code}</span>
            </div>
            <div className="text-xs text-[#6B7C72] dark:text-[#84998D]">
              Address: {fac.address} · {staffCount} assigned staff ·{' '}
              <span className="tabular-nums font-medium">
                {metrics.opdVisits.toLocaleString()} OPD · {metrics.patientsRegistered.toLocaleString()} patients
              </span>
            </div>
            {fac.adminName && (
              <div className="text-xs text-[#0B5D34] dark:text-[#39C27A] font-medium space-y-0.5">
                <div>
                  Facility Admin / OC: {fac.adminName}
                  {fac.adminEmail ? ` (${fac.adminEmail})` : ''}
                </div>
                {ocStaff && (
                  <div className="text-[11px] font-mono-tabular text-[#4C6155] dark:text-[#98AEA1]">
                    OC Username: {ocStaff.username} · Staff ID: {ocStaff.id}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label={`Operational status for ${fac.name}`}
              value={fac.status}
              onChange={(e) => {
                void onChangeFacilityStatus(fac.id, e.target.value as FacilityStatus);
              }}
              className={`min-h-[38px] rounded-xl border px-3 text-xs font-bold outline-none ${
                fac.status === 'Active'
                  ? 'border-[#C6DED0] bg-[#E6F3EC] text-[#0B5D34] dark:border-[#254434] dark:bg-[#152A1F] dark:text-[#39C27A]'
                  : fac.status === 'Maintenance'
                    ? 'border-amber-300 bg-[#FFF3D6] text-[#8A5A00] dark:border-amber-800 dark:bg-[#2F250D] dark:text-amber-300'
                    : 'border-rose-300 bg-[#FDE4E4] text-[#C62828] dark:border-rose-900 dark:bg-[#381B1B] dark:text-rose-300'
              }`}
            >
              <option value="Active">Active</option>
              <option value="Maintenance">Maintenance</option>
              <option value="Inactive">Inactive</option>
              <option value="Suspended">Suspended</option>
            </select>

            <button
              type="button"
              onClick={() => openEditForm(fac)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-3 text-xs font-semibold hover:border-[#0B5D34] whitespace-nowrap shrink-0"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Edit
            </button>

            {onDeleteFacility && (
              <button
                type="button"
                onClick={() => {
                  setDeleteError(null);
                  setConfirmDeleteFac(fac);
                }}
                aria-label={`Archive ${fac.name}`}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900/60 px-3 text-xs font-semibold text-[#C62828] dark:text-rose-300 hover:bg-[#FDE4E4] dark:hover:bg-[#381B1B] whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Archive
              </button>
            )}

            <button
              type="button"
              onClick={() => onOpenFacilityDashboard(fac.id)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#0B5D34] px-3.5 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
            >
              <Eye className="h-3.5 w-3.5" />
              Open Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-bold text-[#13221A] dark:text-[#EAF2ED]">
            Facility Registration &amp; Directory
          </h2>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            Register, edit, filter, and preview Primary Healthcare Centres, General Hospitals, and
            other facilities across Nigeria.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateForm}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0B5D34] px-4 text-sm font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          Register New Facility
        </button>
      </div>

      <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-4 space-y-3">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
          <div className="relative md:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7C72]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, code, ward, or address"
              className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] pl-9 pr-3 text-sm outline-none focus:border-[#0B5D34]"
            />
          </div>

          <select
            aria-label="Filter by State"
            value={filterStateId}
            onChange={(e) => {
              setFilterStateId(e.target.value);
              setFilterLgaId('All');
            }}
            className="min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-medium"
          >
            <option value="All">All States</option>
            {state.states.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by LGA"
            value={filterLgaId}
            onChange={(e) => setFilterLgaId(e.target.value)}
            className="min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-medium"
          >
            <option value="All">All LGAs</option>
            {filterLgas.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Facility Type"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-xs font-medium"
          >
            <option value="All">All Facility Types</option>
            <option value="PHC">Primary Healthcare Centre</option>
            <option value="Hospital">General Hospital</option>
            <option value="Other">Other Healthcare Facility</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#5D6E64] dark:text-[#98AEA1]">Status:</span>
            {(['All', 'Active', 'Maintenance', 'Inactive', 'Suspended'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setFilterStatus(st)}
                className={`min-h-[32px] rounded-lg px-2.5 text-xs font-semibold transition ${
                  filterStatus === st
                    ? 'bg-[#0B5D34] text-white'
                    : 'bg-[#F2F6F3] dark:bg-[#192820] text-[#5D6E64] dark:text-[#98AEA1]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] p-1 text-xs">
            {(
              [
                ['list', 'All List'],
                ['state', 'By State'],
                ['lga', 'By LGA'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setGroupMode(mode)}
                className={`min-h-[30px] rounded-lg px-2.5 font-semibold transition ${
                  groupMode === mode
                    ? 'bg-[#E6F3EC] text-[#0B5D34] dark:bg-[#1B3326] dark:text-[#39C27A]'
                    : 'text-[#5D6E64] dark:text-[#98AEA1]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="text-xs text-[#5D6E64] dark:text-[#98AEA1] tabular-nums">
        Showing {filteredFacilities.length} of {state.facilities.length} registered facilities
      </div>

      {filteredFacilities.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#CBD7CF] dark:border-[#2C4235] bg-white dark:bg-[#15221B] p-8 text-center space-y-3">
          <div className="text-sm font-semibold text-[#13221A] dark:text-[#EAF2ED]">
            No facilities match the active filters.
          </div>
          <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
            Clear your filters or register a new facility for this State and LGA.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setFilterStateId('All');
              setFilterLgaId('All');
              setFilterType('All');
              setFilterStatus('All');
            }}
            className="inline-flex min-h-[40px] items-center rounded-xl border border-[#0B5D34] px-4 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A]"
          >
            Reset Filters
          </button>
        </div>
      ) : groupedEntries ? (
        <div className="space-y-5">
          {groupedEntries.map(([groupLabel, list]) => (
            <div key={groupLabel} className="space-y-2.5">
              <div className="flex items-center justify-between border-b border-[#D9E3DD] dark:border-[#24352B] pb-1.5">
                <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
                  {groupLabel}
                </h3>
                <span className="text-xs text-[#5D6E64] dark:text-[#98AEA1] tabular-nums">
                  {list.length} {list.length === 1 ? 'facility' : 'facilities'}
                </span>
              </div>
              <div className="space-y-2.5">{list.map(renderFacilityCard)}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2.5">{filteredFacilities.map(renderFacilityCard)}</div>
      )}

      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-xl rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-bold text-[#13221A] dark:text-[#EAF2ED]">
                  {editingId ? 'Edit Facility Details' : 'Register Healthcare Facility'}
                </h3>
                <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                  Saving registers the facility and sends the Officer-in-Charge invitation link
                  when online.
                </p>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setFormOpen(false)}
                aria-label="Close facility form"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23] disabled:opacity-50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-300 dark:border-rose-900/60 bg-[#FDE4E4] dark:bg-[#381B1B] p-3 text-xs font-medium text-[#C62828] dark:text-rose-200"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Facility Name
                </label>
                <input
                  type="text"
                  value={facName}
                  onChange={(e) => setFacName(e.target.value)}
                  placeholder="e.g. Jama’are Primary Health Centre"
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                    Facility Type
                  </label>
                  <select
                    value={facType}
                    onChange={(e) => setFacType(e.target.value as FacilityType)}
                    className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
                  >
                    <option value="PHC">Primary Healthcare Centre</option>
                    <option value="Hospital">General Hospital</option>
                    <option value="Other">Other Healthcare Facility</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                    Operational Status
                  </label>
                  <select
                    value={facStatus}
                    onChange={(e) => setFacStatus(e.target.value as FacilityStatus)}
                    className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
                  >
                    <option value="Active">Active</option>
                    <option value="Maintenance">Maintenance</option>
                    <option value="Inactive">Inactive</option>
                    <option value="Suspended">Suspended</option>
                  </select>
                </div>
              </div>

              {facType === 'Other' && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                    Specify Facility Category
                  </label>
                  <input
                    type="text"
                    value={customTypeLabel}
                    onChange={(e) => setCustomTypeLabel(e.target.value)}
                    placeholder="e.g. Maternal & Child Clinic, Cottage Hospital, Health Post"
                    className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                    State
                  </label>
                  <select
                    value={facStateId}
                    onChange={(e) => handleStateChangeInForm(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
                  >
                    {state.states.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                    Local Government Area
                  </label>
                  <select
                    value={facLgaId}
                    onChange={(e) => handleLgaChangeInForm(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
                  >
                    {formLgas.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                    Ward
                  </label>
                  <select
                    value={facWardSelect}
                    onChange={(e) => {
                      setFacWardSelect(e.target.value);
                      if (e.target.value !== CUSTOM_WARD_OPTION) {
                        setFacCustomWard('');
                      }
                    }}
                    className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
                  >
                    {formWards.map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                    <option value={CUSTOM_WARD_OPTION}>+ Other / Enter new ward…</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                    Facility Identification Code
                  </label>
                  <input
                    type="text"
                    value={facCode}
                    onChange={(e) => setFacCode(e.target.value)}
                    placeholder="Auto-generated if blank"
                    className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm font-mono-tabular"
                  />
                </div>
              </div>

              {facWardSelect === CUSTOM_WARD_OPTION && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                    Enter New / Unlisted Ward Name
                  </label>
                  <input
                    type="text"
                    value={facCustomWard}
                    onChange={(e) => setFacCustomWard(e.target.value)}
                    placeholder="Type ward name (for newly created or unlisted wards)"
                    className="w-full min-h-[42px] rounded-xl border border-[#0B5D34]/60 dark:border-[#39C27A]/50 bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Facility Address
                </label>
                <input
                  type="text"
                  value={facAddress}
                  onChange={(e) => setFacAddress(e.target.value)}
                  placeholder="Street, community, or landmark"
                  className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3 text-sm"
                />
              </div>

              <div className="rounded-xl border border-[#D9E3DD] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-3.5 space-y-3">
                <div>
                  <div className="text-xs font-bold text-[#0B5D34] dark:text-[#39C27A]">
                    Facility Administrator / Officer-in-Charge (OC)
                  </div>
                  <p className="text-[11px] text-[#5D6E64] dark:text-[#98AEA1]">
                    Designated person in charge of this facility who can manage staff registration
                    for the facility.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="fac_admin_name"
                      className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]"
                    >
                      Administrator / OC Full Name
                    </label>
                    <input
                      id="fac_admin_name"
                      type="text"
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder="e.g. Dr. Musa Abdullahi"
                      className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3 text-sm"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="fac_admin_email"
                      className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]"
                    >
                      Administrator / OC Email Address
                    </label>
                    <input
                      id="fac_admin_email"
                      type="email"
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      placeholder="e.g. oc@facility.ng"
                      className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3 text-sm"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setFormOpen(false)}
                  className="min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-4 text-xs font-semibold disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0B5D34] px-5 text-xs font-bold text-white hover:bg-[#094D2B] disabled:opacity-60"
                >
                  <Check className="h-4 w-4" />
                  {isSubmitting
                    ? editingId
                      ? 'Saving Changes…'
                      : 'Registering & Sending Invite…'
                    : editingId
                      ? 'Save Changes'
                      : 'Register Facility'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDeleteFac && onDeleteFacility && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#13221A] dark:text-[#EAF2ED]">
                  Archive Facility Record?
                </h3>
                <p className="mt-1 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
                  <strong>{confirmDeleteFac.name}</strong> ({confirmDeleteFac.code}) will be soft-archived
                  from active directories in SQLite and Supabase while preserving historical clinical audit trails.
                </p>
              </div>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setConfirmDeleteFac(null)}
                aria-label="Close confirmation"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {deleteError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-300 dark:border-rose-900/60 bg-[#FDE4E4] dark:bg-[#381B1B] p-3 text-xs font-medium text-[#C62828] dark:text-rose-200"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setConfirmDeleteFac(null)}
                className="min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] px-4 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={async () => {
                  if (isDeleting) return;
                  setIsDeleting(true);
                  setDeleteError(null);
                  try {
                    const res = await onDeleteFacility(confirmDeleteFac.id);
                    if (res && !res.ok) {
                      setDeleteError(res.error);
                      onToast(res.error);
                      return;
                    }
                    setConfirmDeleteFac(null);
                  } catch (err) {
                    const msg =
                      err instanceof Error ? err.message : 'Unable to archive facility.';
                    setDeleteError(msg);
                    onToast(msg);
                  } finally {
                    setIsDeleting(false);
                  }
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#C62828] px-4 text-xs font-bold text-white hover:bg-[#A61E1E] disabled:opacity-60"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {isDeleting ? 'Archiving…' : 'Archive Facility'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
