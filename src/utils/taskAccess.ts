import { CareSyncState } from '../types/caresync';

export interface TaskCenterAccess {
  /** Only Laboratory staff can open lab orders and enter/submit values */
  canFulfillLab: boolean;
  /** Only Pharmacy staff can open pharmacy orders and dispense medicines */
  canFulfillPharm: boolean;
  /** Laboratory staff see actionable queue; nurses/CHEWs/OIC see read-only lab queue */
  canViewLabQueue: boolean;
  /** Only Pharmacy staff see the pharmacy queue (nurses/CHEWs do not see pharmacy queue) */
  canViewPharmQueue: boolean;
  /** Whether the user can open the Tasks / Lab Queue screen */
  canOpenTaskScreen: boolean;
  /** Red badge & audio chime for incoming lab orders (Laboratory staff only) */
  showLabAlarm: boolean;
  /** Red badge & audio chime for incoming pharmacy orders (Pharmacy staff only) */
  showPharmAlarm: boolean;
}

export function getTaskCenterAccess(
  state: Pick<CareSyncState, 'position' | 'effectiveRole' | 'activePermissions'>
): TaskCenterAccess {
  const perms = state.activePermissions;
  const isLabStaff =
    (state.position === 'lab' || state.effectiveRole === 'lab') && perms.laboratory;
  const isPharmStaff =
    (state.position === 'pharm' || state.effectiveRole === 'pharm') && perms.pharmacy;
  const isClinicianLabViewer =
    !isLabStaff &&
    !isPharmStaff &&
    (state.position === 'nurse' || state.position === 'oc' || perms.clinicalEncounters);

  const canFulfillLab = isLabStaff;
  const canFulfillPharm = isPharmStaff;
  const canViewLabQueue = isLabStaff || isClinicianLabViewer;
  const canViewPharmQueue = isPharmStaff;

  return {
    canFulfillLab,
    canFulfillPharm,
    canViewLabQueue,
    canViewPharmQueue,
    canOpenTaskScreen: canViewLabQueue || canViewPharmQueue,
    showLabAlarm: canFulfillLab,
    showPharmAlarm: canFulfillPharm,
  };
}
