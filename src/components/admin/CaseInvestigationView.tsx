import React, { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileSearch,
  MapPin,
  X,
} from 'lucide-react';
import {
  CareSyncState,
  InvestigationStatus,
  SurveillanceCaseClassification,
  SurveillanceNotification,
} from '../../types/caresync';
import {
  getFacilityById,
  getLgaById,
  getStateById,
} from '../../utils/adminSelectors';

interface CaseInvestigationViewProps {
  state: CareSyncState;
  notification: SurveillanceNotification;
  canOpenFacility?: boolean;
  onOpenOriginatingFacility?: (facilityId: string) => void;
  onUpdateCase: (
    notificationId: string,
    updates: {
      caseClassification?: SurveillanceCaseClassification;
      investigationStatus?: InvestigationStatus;
      confirmationStatus?: SurveillanceNotification['confirmationStatus'];
      note?: string;
    }
  ) => void;
  onClose: () => void;
}

export const CaseInvestigationView: React.FC<CaseInvestigationViewProps> = ({
  state,
  notification,
  canOpenFacility = false,
  onOpenOriginatingFacility,
  onUpdateCase,
  onClose,
}) => {
  const [classification, setClassification] = useState<SurveillanceCaseClassification>(
    notification.caseClassification
  );
  const [invStatus, setInvStatus] = useState<InvestigationStatus>(
    notification.investigationStatus
  );
  const [confStatus, setConfStatus] = useState<SurveillanceNotification['confirmationStatus']>(
    notification.confirmationStatus
  );
  const [note, setNote] = useState('');

  const facility = getFacilityById(state, notification.facilityId);
  const lga = getLgaById(state, notification.lgaId);
  const st = getStateById(state, notification.stateId);

  const isConfirmed = notification.caseClassification === 'Confirmed';
  const isSuspected = notification.caseClassification === 'Suspected';

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateCase(notification.id, {
      caseClassification: classification,
      investigationStatus: invStatus,
      confirmationStatus: confStatus,
      note: note.trim() || undefined,
    });
    setNote('');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
      <div className="w-full max-w-2xl rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs text-[#5D6E64] dark:text-[#98AEA1]">
              <FileSearch className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
              <span>Surveillance Case Investigation</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular font-semibold">{notification.id}</span>
            </div>
            <h3 className="mt-1 font-display text-xl font-bold text-[#13221A] dark:text-[#EAF2ED]">
              {notification.disease}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close case investigation"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-[#F2F6F3] dark:hover:bg-[#1C2D23]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div
          className={`flex flex-col gap-2 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
            isConfirmed
              ? 'border-rose-300 bg-[#FDE4E4] text-[#C62828] dark:border-rose-900 dark:bg-[#381B1B] dark:text-rose-200'
              : isSuspected
                ? 'border-amber-300 bg-[#FFF3D6] text-[#8A5A00] dark:border-amber-900 dark:bg-[#2F250D] dark:text-amber-200'
                : 'border-[#C6DED0] bg-[#E6F3EC] text-[#0B5D34] dark:border-[#254434] dark:bg-[#152A1F] dark:text-[#39C27A]'
          }`}
        >
          <div className="flex items-center gap-2.5 text-sm font-bold">
            {isConfirmed || isSuspected ? (
              <AlertTriangle className="h-5 w-5 shrink-0" />
            ) : (
              <CheckCircle2 className="h-5 w-5 shrink-0" />
            )}
            <span>
              Classification: {notification.caseClassification} · Confirmation:{' '}
              {notification.confirmationStatus}
            </span>
          </div>
          <span className="text-xs font-semibold">{notification.investigationStatus}</span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
          <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-3.5 space-y-1.5">
            <div className="font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Originating Location
            </div>
            <div className="flex items-center gap-1.5 font-bold text-sm text-[#13221A] dark:text-[#EAF2ED]">
              <Building2 className="h-4 w-4 text-[#0B5D34] dark:text-[#39C27A]" />
              <span>{facility?.name || notification.reportedBy}</span>
            </div>
            <div className="flex items-center gap-1.5 text-[#5D6E64] dark:text-[#98AEA1]">
              <MapPin className="h-3.5 w-3.5" />
              <span>
                {lga?.name || 'Unknown'} LGA · {st?.name || 'Unknown'}
              </span>
            </div>
            {canOpenFacility && facility && onOpenOriginatingFacility && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenOriginatingFacility(facility.id);
                }}
                className="mt-1 inline-flex min-h-[34px] items-center rounded-lg border border-[#0B5D34] px-3 text-xs font-semibold text-[#0B5D34] dark:text-[#39C27A] hover:bg-[#E6F3EC] dark:hover:bg-[#1B3326]"
              >
                Trace to Originating Facility
              </button>
            )}
          </div>

          <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-3.5 space-y-1">
            <div className="font-semibold text-[#5D6E64] dark:text-[#98AEA1]">Case Summary</div>
            <div>
              <strong>Case Reference:</strong> {notification.patientLabel} ({notification.sex},{' '}
              {notification.ageGroup})
            </div>
            <div>
              <strong>Date Reported:</strong>{' '}
              <span className="font-mono-tabular">{notification.reportedAt}</span> ·{' '}
              <strong>Onset:</strong>{' '}
              <span className="font-mono-tabular">{notification.onsetDate}</span>
            </div>
            <div>
              <strong>Symptoms:</strong> {notification.symptoms.join(', ') || 'Not specified'}
            </div>
            <div>
              <strong>Specimen / Lab:</strong> {notification.sampleTaken}
              {notification.labResult ? ` · ${notification.labResult}` : ''}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#D9E3DD] dark:border-[#24352B] p-4 space-y-2">
          <div className="text-xs font-bold text-[#0B5D34] dark:text-[#39C27A]">
            Reporting &amp; Investigation History
          </div>
          <p className="text-xs text-[#394A40] dark:text-[#C8DAD0]">{notification.notes}</p>
          <div className="divide-y divide-[#EEF3F0] dark:divide-[#223229] pt-1">
            {notification.history.map((h, i) => (
              <div key={i} className="py-2 text-xs">
                <span className="font-mono-tabular font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  {h.time}
                </span>{' '}
                <span aria-hidden="true">·</span> <strong>{h.actor}:</strong> {h.action}
              </div>
            ))}
          </div>
        </div>

        <form
          onSubmit={handleSave}
          className="rounded-xl border border-[#D9E3DD] dark:border-[#24352B] bg-[#FAFDFB] dark:bg-[#192820] p-4 space-y-3"
        >
          <div className="text-xs font-bold text-[#13221A] dark:text-[#EAF2ED]">
            Update Investigation Record (Frontend Demonstration)
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Case Classification
              </label>
              <select
                value={classification}
                onChange={(e) =>
                  setClassification(e.target.value as SurveillanceCaseClassification)
                }
                className="w-full min-h-[38px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-2.5 text-xs"
              >
                <option value="Suspected">Suspected</option>
                <option value="Probable">Probable</option>
                <option value="Confirmed">Confirmed</option>
                <option value="Ruled Out">Ruled Out</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Investigation Status
              </label>
              <select
                value={invStatus}
                onChange={(e) => setInvStatus(e.target.value as InvestigationStatus)}
                className="w-full min-h-[38px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-2.5 text-xs"
              >
                <option value="Pending Investigation">Pending Investigation</option>
                <option value="Under Investigation">Under Investigation</option>
                <option value="Sample Collected">Sample Collected</option>
                <option value="Closed">Closed</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Confirmation Status
              </label>
              <select
                value={confStatus}
                onChange={(e) =>
                  setConfStatus(
                    e.target.value as SurveillanceNotification['confirmationStatus']
                  )
                }
                className="w-full min-h-[38px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-2.5 text-xs"
              >
                <option value="Pending Lab">Pending Lab</option>
                <option value="Confirmed Positive">Confirmed Positive</option>
                <option value="Negative">Negative</option>
                <option value="Clinical Match">Clinical Match</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
              Investigation Note
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Record field investigation, contact tracing, or lab follow-up note"
              className="w-full min-h-[38px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] px-3 text-xs"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-[#5D6E64] dark:text-[#98AEA1]">
              Record-level access permissions will be enforced via MTN Cloud RBAC.
            </span>
            <button
              type="submit"
              className="min-h-[38px] rounded-xl bg-[#0B5D34] px-4 text-xs font-bold text-white hover:bg-[#094D2B] whitespace-nowrap shrink-0"
            >
              Save Investigation Update
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
