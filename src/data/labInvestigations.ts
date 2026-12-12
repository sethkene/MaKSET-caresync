export type InvestigationCategoryId =
  | 'haematology'
  | 'serology'
  | 'chemistry'
  | 'imaging';

export type InvestigationResultMode =
  | 'binary'
  | 'quantitative'
  | 'imaging'
  | 'descriptive';

export interface InvestigationDefinition {
  name: string;
  category: InvestigationCategoryId;
  resultMode: InvestigationResultMode;
  placeholder: string;
  quickStatuses?: string[];
  isImaging?: boolean;
}

export interface InvestigationGroup {
  id: InvestigationCategoryId;
  label: string;
  shortLabel: string;
  description: string;
  items: InvestigationDefinition[];
}

export const LAB_INVESTIGATION_GROUPS: InvestigationGroup[] = [
  {
    id: 'haematology',
    label: 'Haematology & Blood Bank',
    shortLabel: 'Haematology',
    description: 'Malaria, blood counts, haemoglobin, grouping & genotype',
    items: [
      {
        name: 'Malaria RDT',
        category: 'haematology',
        resultMode: 'binary',
        placeholder: 'Optional note (e.g. Pf positive, faint band)',
        quickStatuses: ['Negative', 'Positive'],
      },
      {
        name: 'Malaria Microscopy (MP)',
        category: 'haematology',
        resultMode: 'binary',
        placeholder: 'Parasite density (e.g. ++ / 120 trophozoites/µL)',
        quickStatuses: ['Negative', 'Positive'],
      },
      {
        name: 'Hb/PCV',
        category: 'haematology',
        resultMode: 'quantitative',
        placeholder: 'e.g. PCV 34% · Hb 11.3 g/dL',
        quickStatuses: ['Normal', 'Low', 'High'],
      },
      {
        name: 'Full Blood Count (FBC)',
        category: 'haematology',
        resultMode: 'quantitative',
        placeholder: 'e.g. WBC 7.4, Hb 11.8 g/dL, Plt 245',
        quickStatuses: ['Normal', 'Abnormal'],
      },
      {
        name: 'Blood Group & Rh',
        category: 'haematology',
        resultMode: 'descriptive',
        placeholder: 'e.g. O Positive (O+)',
        quickStatuses: ['Recorded'],
      },
      {
        name: 'Genotype (Hb Electrophoresis)',
        category: 'haematology',
        resultMode: 'descriptive',
        placeholder: 'e.g. AA, AS, SS, AC',
        quickStatuses: ['Recorded'],
      },
      {
        name: 'ESR',
        category: 'haematology',
        resultMode: 'quantitative',
        placeholder: 'e.g. 18 mm/hr',
        quickStatuses: ['Normal', 'Elevated'],
      },
    ],
  },
  {
    id: 'serology',
    label: 'Serology & Microbiology',
    shortLabel: 'Serology & Micro',
    description: 'Infectious disease screening, TB, stool, urine & swab studies',
    items: [
      {
        name: 'HIV screen',
        category: 'serology',
        resultMode: 'binary',
        placeholder: 'Kit / confirmatory note (e.g. Determine + Uni-Gold)',
        quickStatuses: ['Negative', 'Positive'],
      },
      {
        name: 'Hepatitis B (HBsAg)',
        category: 'serology',
        resultMode: 'binary',
        placeholder: 'Optional remark',
        quickStatuses: ['Negative', 'Positive'],
      },
      {
        name: 'Hepatitis C (HCV)',
        category: 'serology',
        resultMode: 'binary',
        placeholder: 'Optional remark',
        quickStatuses: ['Negative', 'Positive'],
      },
      {
        name: 'Syphilis (VDRL/RPR)',
        category: 'serology',
        resultMode: 'binary',
        placeholder: 'Optional titre or note',
        quickStatuses: ['Negative', 'Positive'],
      },
      {
        name: 'Widal / Typhoid',
        category: 'serology',
        resultMode: 'binary',
        placeholder: 'e.g. O 1:160, H 1:160 (significant)',
        quickStatuses: ['Negative', 'Positive'],
      },
      {
        name: 'Sputum AFB / GeneXpert (TB)',
        category: 'serology',
        resultMode: 'binary',
        placeholder: 'e.g. MTB detected, Rifampicin sensitive',
        quickStatuses: ['Negative', 'Positive'],
      },
      {
        name: 'Stool microscopy',
        category: 'serology',
        resultMode: 'descriptive',
        placeholder: 'e.g. No ova/cysts seen, or E. histolytica trophozoites',
        quickStatuses: ['Negative', 'Positive'],
      },
      {
        name: 'Urine M/C/S',
        category: 'serology',
        resultMode: 'descriptive',
        placeholder: 'e.g. Pus cells 6-8/hpf, E. coli sensitive to Cipro',
        quickStatuses: ['No growth', 'Significant growth'],
      },
      {
        name: 'High Vaginal Swab (HVS)',
        category: 'serology',
        resultMode: 'descriptive',
        placeholder: 'e.g. Candida albicans isolated / Normal flora',
        quickStatuses: ['Normal', 'Abnormal'],
      },
    ],
  },
  {
    id: 'chemistry',
    label: 'Clinical Chemistry & Urinalysis',
    shortLabel: 'Chemistry & Urine',
    description: 'Blood sugar, urinalysis, pregnancy test, liver & kidney panels',
    items: [
      {
        name: 'Urinalysis',
        category: 'chemistry',
        resultMode: 'descriptive',
        placeholder: 'e.g. Glucose Neg, Protein +1, Leukocytes Trace',
        quickStatuses: ['Normal', 'Abnormal'],
      },
      {
        name: 'Blood glucose',
        category: 'chemistry',
        resultMode: 'quantitative',
        placeholder: 'e.g. RBS 5.6 mmol/L (101 mg/dL) or FBG 4.9 mmol/L',
        quickStatuses: ['Normal', 'Low', 'High'],
      },
      {
        name: 'Pregnancy Test (uCG / PT)',
        category: 'chemistry',
        resultMode: 'binary',
        placeholder: 'Urine / serum β-hCG remark',
        quickStatuses: ['Negative', 'Positive'],
      },
      {
        name: 'Liver Function Test (LFT)',
        category: 'chemistry',
        resultMode: 'quantitative',
        placeholder: 'e.g. AST 28, ALT 31, Total Bilirubin 0.9 mg/dL',
        quickStatuses: ['Normal', 'Abnormal'],
      },
      {
        name: 'Renal Function Test (E/U/Cr)',
        category: 'chemistry',
        resultMode: 'quantitative',
        placeholder: 'e.g. Na 138, K 4.1, Urea 4.2, Cr 84 µmol/L',
        quickStatuses: ['Normal', 'Abnormal'],
      },
      {
        name: 'Lipid Profile',
        category: 'chemistry',
        resultMode: 'quantitative',
        placeholder: 'e.g. Total Chol 4.8, LDL 2.6, HDL 1.4, TG 1.5 mmol/L',
        quickStatuses: ['Normal', 'Elevated'],
      },
    ],
  },
  {
    id: 'imaging',
    label: 'Imaging & Scans',
    shortLabel: 'Imaging & Scans',
    description: 'Ultrasound scans, X-rays & ECG (supports scan photo upload)',
    items: [
      {
        name: 'Obstetric Ultrasound',
        category: 'imaging',
        resultMode: 'imaging',
        placeholder: 'e.g. Single live intrauterine gestation, EGA 24w3d, FHR 144 bpm, placenta anterior',
        quickStatuses: ['Normal', 'Abnormal', 'Follow-up needed'],
        isImaging: true,
      },
      {
        name: 'Abdominal / Pelvic Ultrasound',
        category: 'imaging',
        resultMode: 'imaging',
        placeholder: 'e.g. Normal liver, kidneys & spleen; no free fluid or mass seen',
        quickStatuses: ['Normal', 'Abnormal', 'Follow-up needed'],
        isImaging: true,
      },
      {
        name: 'Chest X-Ray',
        category: 'imaging',
        resultMode: 'imaging',
        placeholder: 'e.g. Clear lung fields, normal cardiothoracic ratio, no consolidation',
        quickStatuses: ['Normal', 'Abnormal', 'Follow-up needed'],
        isImaging: true,
      },
      {
        name: 'Skeletal / Limb X-Ray',
        category: 'imaging',
        resultMode: 'imaging',
        placeholder: 'e.g. Undisplaced distal radius fracture / No fracture seen',
        quickStatuses: ['Normal', 'Abnormal', 'Follow-up needed'],
        isImaging: true,
      },
      {
        name: 'ECG',
        category: 'imaging',
        resultMode: 'imaging',
        placeholder: 'e.g. Normal sinus rhythm, rate 76 bpm, no ST-T wave changes',
        quickStatuses: ['Normal', 'Abnormal', 'Follow-up needed'],
        isImaging: true,
      },
    ],
  },
];

export const ALL_LAB_INVESTIGATIONS: InvestigationDefinition[] =
  LAB_INVESTIGATION_GROUPS.flatMap((g) => g.items);

export const ALL_LAB_INVESTIGATION_NAMES: string[] = ALL_LAB_INVESTIGATIONS.map(
  (i) => i.name
);

export function getInvestigationMeta(testName: string): InvestigationDefinition {
  const clean = testName.trim().toLowerCase();
  const exact = ALL_LAB_INVESTIGATIONS.find(
    (item) => item.name.toLowerCase() === clean
  );
  if (exact) return exact;

  const looksLikeImaging =
    /ultrasound|uss|scan|x-?ray|radiograph|ct\b|mri\b|ecg|ekg|echo|mammogram/i.test(
      testName
    );
  if (looksLikeImaging) {
    return {
      name: testName,
      category: 'imaging',
      resultMode: 'imaging',
      placeholder: 'Enter scan/imaging findings and impression…',
      quickStatuses: ['Normal', 'Abnormal', 'Follow-up needed'],
      isImaging: true,
    };
  }

  return {
    name: testName,
    category: 'chemistry',
    resultMode: 'descriptive',
    placeholder: 'Enter measurement, value, or lab comment…',
    quickStatuses: ['Negative', 'Positive', 'Normal', 'Abnormal'],
  };
}
