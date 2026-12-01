import {
  DEFAULT_INVOICE_INTRO_BODY,
  DEFAULT_PAUSCHAL_INTRO_BODY,
  DEFAULT_SAMMEL_INTRO_BODY,
  TAX_EXEMPTION_CLAUSE
} from './invoicePdf.ts';

export type PaymentTermsChoice =
  | '0'
  | '7'
  | '14'
  | '30'
  | 'skonto2'
  | 'skonto3'
  | 'cash'
  | 'transfer_paid';

export type TemplateCategory =
  | 'subject'
  | 'intro'
  | 'position'
  | 'payment'
  | 'closing'
  | 'tax';

export interface SavedCustomSnippet {
  id: string;
  category: TemplateCategory;
  label: string;
  text: string;
  unit?: string;
  unitPrice?: number;
}

export interface BuiltinTextTemplate {
  key: string;
  label: string;
  subtitle?: string;
  text: string;
}

export interface PositionCatalogItem {
  key: string;
  label: string;
  description: string;
  unit: string;
  unitPrice: number;
}

export const CUSTOM_SNIPPETS_STORAGE_KEY = 'hafner_invoice_custom_snippets_v1';

export function loadSavedSnippets(): SavedCustomSnippet[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_SNIPPETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function persistSavedSnippets(snippets: SavedCustomSnippet[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUSTOM_SNIPPETS_STORAGE_KEY, JSON.stringify(snippets));
  } catch {
    // Ignore storage quota errors
  }
}

export const UNIT_OPTIONS = ['Std', 'Psch', 'm²', 'lfm', 'Stk', 'Fuhre', 'm³', 'Tag'] as const;

export const PLACEHOLDER_HELPERS: ReadonlyArray<{ tag: string; label: string }> = [
  { tag: '{RECHNUNGSNUMMER}', label: 'Rechnungs-Nr.' },
  { tag: '{ZEITRAUM}', label: 'Zeitraum' },
  { tag: '{MONAT}', label: 'Monat' },
  { tag: '{KUNDENNAME}', label: 'Kundenname' },
  { tag: '{FAELLIGKEIT}', label: 'Fälligkeit' },
  { tag: '{GESAMTBETRAG}', label: 'Gesamtbetrag' }
];

export const SUBJECT_TEMPLATES: ReadonlyArray<BuiltinTextTemplate> = [
  {
    key: 'standard',
    label: 'Standard Rechnung',
    text: 'Rechnungs Nr. {RECHNUNGSNUMMER}'
  },
  {
    key: 'sammel',
    label: 'Sammelrechnung',
    text: 'Sammelrechnung Nr. {RECHNUNGSNUMMER} – {ZEITRAUM}'
  },
  {
    key: 'monat',
    label: 'Monatsabrechnung',
    text: 'Monatsabrechnung {MONAT} – Nr. {RECHNUNGSNUMMER}'
  },
  {
    key: 'pauschal',
    label: 'Pauschalrechnung',
    text: 'Pauschalrechnung Nr. {RECHNUNGSNUMMER}'
  },
  {
    key: 'objekt',
    label: 'Grünraumpflege & Objektbetreuung',
    text: 'Grünraumpflege & Objektbetreuung – Nr. {RECHNUNGSNUMMER}'
  },
  {
    key: 'winter',
    label: 'Winterdienst',
    text: 'Winterdienst & Schneeräumung – Nr. {RECHNUNGSNUMMER}'
  },
  {
    key: 'teil',
    label: 'Teilrechnung',
    text: 'Teilrechnung Nr. {RECHNUNGSNUMMER}'
  },
  {
    key: 'schluss',
    label: 'Schlussrechnung',
    text: 'Schlussrechnung Nr. {RECHNUNGSNUMMER}'
  }
];

export const INTRO_TEMPLATES: ReadonlyArray<BuiltinTextTemplate> = [
  {
    key: 'standard',
    label: 'Standard (Höflich)',
    text: `Sehr geehrte Damen und Herren,\n${DEFAULT_INVOICE_INTRO_BODY}`
  },
  {
    key: 'sammel',
    label: 'Sammelrechnung Zeitraum',
    text: `Sehr geehrte Damen und Herren,\n${DEFAULT_SAMMEL_INTRO_BODY}`
  },
  {
    key: 'monat',
    label: 'Monatliche Pflege',
    text: 'Sehr geehrte Damen und Herren,\nfür die im Monat {MONAT} laufend durchgeführten Garten- und Grünraumpflegearbeiten erlauben wir uns folgende Sammelrechnung zu legen:'
  },
  {
    key: 'pauschal',
    label: 'Pauschale wie vereinbart',
    text: `Sehr geehrte Damen und Herren,\n${DEFAULT_PAUSCHAL_INTRO_BODY}`
  },
  {
    key: 'stammkunde',
    label: 'Stammkunde (Persönlich)',
    text: 'Sehr geehrte Damen und Herren,\nherzlichen Dank für Ihr fortlaufendes Vertrauen und die angenehme Zusammenarbeit! Nachfolgend übersende ich Ihnen die Abrechnung der ausgeführten Leistungen:'
  },
  {
    key: 'kurz',
    label: 'Kurz & sachlich',
    text: 'Sehr geehrte Damen und Herren,\nfür die im Zeitraum {ZEITRAUM} erbrachten Leistungen stellen wir vereinbarungsgemäß in Rechnung:'
  },
  {
    key: 'angebot',
    label: 'Bezug auf Angebot',
    text: 'Sehr geehrte Damen und Herren,\ngemäß unserem Angebot und dem erteilten Auftrag stellen wir Ihnen die fachgerecht ausgeführten Arbeiten wie folgt in Rechnung:'
  },
  {
    key: 'hausverwaltung',
    label: 'Hausverwaltung / Objekt',
    text: 'Sehr geehrte Damen und Herren,\nanbei erhalten Sie die übersichtliche Abrechnung für die durchgeführte Grünraum- und Anlagenbetreuung im Zeitraum {ZEITRAUM}:'
  }
];

export const PAYMENT_TERMS_TEMPLATES: ReadonlyArray<{
  key: PaymentTermsChoice;
  label: string;
  shortLabel: string;
  dueDays: number;
  paidInCash: boolean;
  text: string;
}> = [
  {
    key: '14',
    label: '14 Tage netto',
    shortLabel: '14 Tage',
    dueDays: 14,
    paidInCash: false,
    text: 'Zahlungsbedingungen: Zahlung innerhalb von 14 Tagen ab Rechnungseingang ohne Abzüge.'
  },
  {
    key: '7',
    label: '7 Tage netto',
    shortLabel: '7 Tage',
    dueDays: 7,
    paidInCash: false,
    text: 'Zahlungsbedingungen: Zahlung innerhalb von 7 Tagen ab Rechnungseingang ohne Abzüge.'
  },
  {
    key: '0',
    label: 'Sofort fällig',
    shortLabel: 'Sofort',
    dueDays: 0,
    paidInCash: false,
    text: 'Zahlungsbedingungen: Sofort nach Rechnungseingang ohne Abzüge fällig.'
  },
  {
    key: 'cash',
    label: 'Bar bezahlt',
    shortLabel: 'Bar',
    dueDays: 0,
    paidInCash: true,
    text: 'Zahlungsbedingungen: Rechnungsbetrag dankend bar erhalten.'
  },
  {
    key: '30',
    label: '30 Tage netto',
    shortLabel: '30 Tage',
    dueDays: 30,
    paidInCash: false,
    text: 'Zahlungsbedingungen: Zahlung innerhalb von 30 Tagen ab Rechnungseingang ohne Abzüge.'
  },
  {
    key: 'skonto2',
    label: '2 % Skonto (7 T.) / 14 T.',
    shortLabel: '2 % Skonto',
    dueDays: 14,
    paidInCash: false,
    text: 'Zahlungsbedingungen: Zahlung innerhalb von 7 Tagen abzüglich 2 % Skonto oder innerhalb von 14 Tagen rein netto ohne Abzüge.'
  },
  {
    key: 'skonto3',
    label: '3 % Skonto (7 T.) / 30 T.',
    shortLabel: '3 % Skonto',
    dueDays: 30,
    paidInCash: false,
    text: 'Zahlungsbedingungen: Zahlung innerhalb von 7 Tagen abzüglich 3 % Skonto oder innerhalb von 30 Tagen rein netto ohne Abzüge.'
  },
  {
    key: 'transfer_paid',
    label: 'Bereits überwiesen',
    shortLabel: 'Überwiesen',
    dueDays: 0,
    paidInCash: true,
    text: 'Zahlungsbedingungen: Rechnungsbetrag bereits dankend per Überweisung erhalten.'
  }
];

export const CLOSING_TEMPLATES: ReadonlyArray<BuiltinTextTemplate> = [
  {
    key: 'standard',
    label: 'Standard Überweisungshinweis',
    text: 'Bitte überweisen Sie den Gesamtbetrag von {GESAMTBETRAG} unter Angabe der Rechnungsnummer {RECHNUNGSNUMMER} bis spätestens {FAELLIGKEIT} auf das unten angeführte Konto.'
  },
  {
    key: 'dank',
    label: 'Freundlicher Dank',
    text: 'Herzlichen Dank für Ihren geschätzten Auftrag! Bei Rückfragen zu dieser Abrechnung stehe ich Ihnen jederzeit gerne telefonisch oder per E-Mail zur Verfügung.'
  },
  {
    key: 'sammel',
    label: 'Sammelrechnung Hinweis',
    text: 'Alle im Zeitraum {ZEITRAUM} erbrachten Leistungen sind in dieser Sammelrechnung zusammengefasst. Vielen Dank für die laufende Zusammenarbeit!'
  },
  {
    key: 'bar',
    label: 'Quittung / Bar erhalten',
    text: 'Der Rechnungsbetrag von {GESAMTBETRAG} wurde bereits dankend entgegengenommen. Es ist keine weitere Zahlung erforderlich.'
  },
  {
    key: 'leer',
    label: 'Kein Zusatztext',
    text: ''
  }
];

export const TAX_NOTE_TEMPLATES: ReadonlyArray<BuiltinTextTemplate> = [
  {
    key: 'kleinunternehmer',
    label: 'Kleinunternehmer (§ 6 Abs. 1 Z 27 UStG)',
    subtitle: 'Standard Österreich (keine USt)',
    text: TAX_EXEMPTION_CLAUSE
  },
  {
    key: 'reverse_charge',
    label: 'Reverse Charge Bauleistung (§ 19 Abs. 1a UStG)',
    subtitle: 'Übergang der Steuerschuld auf Leistungsempfänger',
    text: 'Übergang der Steuerschuld gemäß § 19 Abs. 1a UStG 1994 (Bauleistungen).'
  },
  {
    key: 'none',
    label: 'Steuerhinweis ausblenden',
    subtitle: 'Kein Hinweis auf dem Beleg',
    text: 'KEINE'
  }
];

export const POSITION_CATALOG: ReadonlyArray<PositionCatalogItem> = [
  {
    key: 'rasen',
    label: 'Rasenmähen & Kanten',
    description: 'Rasenmähen inkl. Ausputzen der Rasenkanten und Schnittgut-Aufnahme',
    unit: 'Std',
    unitPrice: 45
  },
  {
    key: 'hecke',
    label: 'Heckenschnitt',
    description: 'Fachgerechter Heckenschnitt inkl. Ausputzen und Zusammenräumen',
    unit: 'Std',
    unitPrice: 48
  },
  {
    key: 'baum',
    label: 'Baum- & Strauchschnitt',
    description: 'Baum-, Obstbaum- und Strauchschnitt inkl. Schnittführung',
    unit: 'Std',
    unitPrice: 52
  },
  {
    key: 'pflege',
    label: 'Beet- & Grünraumpflege',
    description: 'Unkrautentfernung, Beetpflege und allgemeine Gartenarbeiten',
    unit: 'Std',
    unitPrice: 45
  },
  {
    key: 'laub',
    label: 'Laubentfernung',
    description: 'Laubblasen, Zusammenrechen und Reinigung der Grün- und Wegeflächen',
    unit: 'Std',
    unitPrice: 45
  },
  {
    key: 'entsorgung',
    label: 'Grünschnitt-Entsorgung',
    description: 'Abtransport und fachgerechte Entsorgung von Grünschnitt / Astmaterial',
    unit: 'Psch',
    unitPrice: 35
  },
  {
    key: 'anfahrt',
    label: 'Anfahrt & Rüstzeit',
    description: 'Anfahrtspauschale inkl. Fahrzeug- und Gerätebereitstellung',
    unit: 'Psch',
    unitPrice: 25
  },
  {
    key: 'kleinmat',
    label: 'Kleinmaterial & Betriebsstoffe',
    description: 'Verbrauchs-, Kleinmaterial und Maschinenbetriebsstoffe',
    unit: 'Psch',
    unitPrice: 15
  },
  {
    key: 'mulch',
    label: 'Rindenmulch / Erde',
    description: 'Rindenmulch bzw. Pflanzerde liefern und einarbeiten',
    unit: 'm³',
    unitPrice: 65
  },
  {
    key: 'winter',
    label: 'Winterdienst / Schneeräumung',
    description: 'Schneeräumung und Streudienst inkl. Streugut',
    unit: 'Std',
    unitPrice: 55
  }
];

export const PAUSCHAL_TITLE_PRESETS: ReadonlyArray<string> = [
  'Garten- & Grünraumpflege pauschal laut Vereinbarung',
  'Monatspauschale Grünraumpflege & Objektbetreuung',
  'Saisonpauschale Rasen- & Gartenpflege',
  'Heckenschnitt & Grünschnitt-Entsorgung pauschal',
  'Frühjahrs- / Herbstpflege pauschal laut Vereinbarung'
];

export function parseDecimalInput(val: string): number {
  const cleaned = val.trim().replace(/\s+/g, '');
  if (!cleaned) return 0;
  let normalized = '';
  if (cleaned.includes(',')) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.').replace(/[^0-9.]/g, '');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(cleaned) || (cleaned.match(/\./g) || []).length > 1) {
    normalized = cleaned.replace(/\./g, '').replace(/[^0-9]/g, '');
  } else {
    normalized = cleaned.replace(/[^0-9.]/g, '');
  }
  const n = parseFloat(normalized);
  return Number.isNaN(n) || n < 0 ? 0 : n;
}

export function parseSignedDecimalInput(val: string): number {
  const trimmed = val.trim();
  const isNeg = trimmed.startsWith('-');
  const abs = parseDecimalInput(trimmed);
  return isNeg ? -abs : abs;
}

export function stepInvoiceCodeString(current: string, delta: number, fallbackYear: string): string {
  const trimmed = current.trim();
  const reSlash = trimmed.match(/^(RE-)(\d+)(\/\d{4})$/i);
  if (reSlash) {
    const nextNum = Math.max(1, parseInt(reSlash[2], 10) + delta);
    return `${reSlash[1].toUpperCase()}${nextNum}${reSlash[3]}`;
  }
  const reYearDash = trimmed.match(/^(RE-\d{4}-)(\d+)$/i);
  if (reYearDash) {
    const rawNum = reYearDash[2];
    const nextNum = Math.max(1, parseInt(rawNum, 10) + delta);
    const padded = String(nextNum).padStart(rawNum.length, '0');
    return `${reYearDash[1].toUpperCase()}${padded}`;
  }
  const genericTrailing = trimmed.match(/^(.*?)(\d+)([^0-9]*)$/);
  if (genericTrailing) {
    const rawNum = genericTrailing[2];
    const nextNum = Math.max(1, parseInt(rawNum, 10) + delta);
    return `${genericTrailing[1]}${nextNum}${genericTrailing[3]}`;
  }
  const baseSeq = Math.max(1, 75 + delta);
  return `RE-${baseSeq}/${fallbackYear}`;
}

export function stepCustomerCodeString(current: string, delta: number): string {
  const trimmed = current.trim();
  const m = trimmed.match(/^(.*?)(\d+)$/);
  if (m) {
    const rawDigits = m[2];
    const nextVal = Math.max(1, parseInt(rawDigits, 10) + delta);
    const padded =
      rawDigits.startsWith('0') && String(nextVal).length < rawDigits.length
        ? String(nextVal).padStart(rawDigits.length, '0')
        : String(nextVal);
    return `${m[1]}${padded}`;
  }
  return String(Math.max(1, 1001 + delta));
}
