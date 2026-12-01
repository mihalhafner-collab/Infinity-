import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { InvoicePaperPreview } from '../common/InvoicePaperPreview.tsx';
import { CollapsibleCard } from '../common/CollapsibleCard.tsx';
import { CustomerSelectField } from '../common/CustomerSelectField.tsx';
import {
  DEFAULT_INVOICE_INTRO_BODY,
  DEFAULT_PAUSCHAL_INTRO_BODY,
  DEFAULT_SAMMEL_INTRO_BODY,
  HAFNER_LOGO_URL,
  ISSUER_CONTACT_PERSON,
  ResolvedInvoiceData,
  TAX_EXEMPTION_CLAUSE,
  addDaysIso,
  buildLineItemsFromRecords,
  buildPaymentTermsClause,
  buildSammelLineItemsFromRecords,
  computeNextCustomerNumber,
  computeNextInvoiceNumber,
  computeServicePeriod,
  detectRecipientSalutation,
  ensureHafnerLogoLoaded,
  formatDateDE,
  formatEuro,
  formatQtyTwoDecimals,
  getCustomerBillingRecipient,
  getEffectiveBillingCustomerId,
  getTodayLocalIso,
  replaceIntroSalutation,
  resolveCustomerNumber
} from '../../utils/invoicePdf.ts';
import {
  InvoiceLineItem,
  InvoiceTypeMode,
  SammelGroupMode,
  WorkRecord
} from '../../types/index.ts';
import {
  X,
  FileText,
  Mail,
  Receipt,
  Car,
  Plus,
  Minus,
  RotateCcw,
  AlertTriangle,
  User,
  Hash,
  Check,
  Pencil,
  Home,
  Layers,
  Trash2,
  Edit3,
  Copy,
  ArrowUp,
  ArrowDown,
  BookmarkPlus,
  Sliders,
  Sparkles,
  Calendar,
  FolderKanban
} from 'lucide-react';

type PaymentTermsChoice = '0' | '7' | '14' | '30' | 'skonto2' | 'skonto3' | 'cash' | 'transfer_paid';

interface SavedCustomSnippet {
  id: string;
  category: 'subject' | 'intro' | 'position' | 'payment' | 'closing';
  label: string;
  text: string;
  unit?: string;
  unitPrice?: number;
}

const CUSTOM_SNIPPETS_STORAGE_KEY = 'hafner_invoice_custom_snippets_v1';

function loadSavedSnippets(): SavedCustomSnippet[] {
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

function persistSavedSnippets(snippets: SavedCustomSnippet[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUSTOM_SNIPPETS_STORAGE_KEY, JSON.stringify(snippets));
  } catch {
    // Ignore storage quota errors
  }
}

function parseDecimalInput(val: string): number {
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

function parseSignedDecimalInput(val: string): number {
  const trimmed = val.trim();
  const isNeg = trimmed.startsWith('-');
  const abs = parseDecimalInput(trimmed);
  return isNeg ? -abs : abs;
}

function stepInvoiceCodeString(current: string, delta: number, fallbackYear: string): string {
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

function stepCustomerCodeString(current: string, delta: number): string {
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

const SUBJECT_TEMPLATES: ReadonlyArray<{
  key: string;
  label: string;
  template: string;
}> = [
  {
    key: 'standard',
    label: 'Standard Rechnung',
    template: 'Rechnungs Nr. {RECHNUNGSNUMMER}'
  },
  {
    key: 'sammel',
    label: 'Sammelrechnung',
    template: 'Sammelrechnung Nr. {RECHNUNGSNUMMER} – {ZEITRAUM}'
  },
  {
    key: 'monat',
    label: 'Monatsabrechnung',
    template: 'Monatsabrechnung {MONAT} – Nr. {RECHNUNGSNUMMER}'
  },
  {
    key: 'pauschal',
    label: 'Pauschalrechnung',
    template: 'Pauschalrechnung Nr. {RECHNUNGSNUMMER}'
  },
  {
    key: 'objekt',
    label: 'Objektbetreuung',
    template: 'Grünraumpflege & Objektbetreuung – Nr. {RECHNUNGSNUMMER}'
  },
  {
    key: 'winter',
    label: 'Winterdienst',
    template: 'Winterdienst & Schneeräumung – Nr. {RECHNUNGSNUMMER}'
  },
  {
    key: 'teil',
    label: 'Teilrechnung',
    template: 'Teilrechnung Nr. {RECHNUNGSNUMMER}'
  },
  {
    key: 'schluss',
    label: 'Schlussrechnung',
    template: 'Schlussrechnung Nr. {RECHNUNGSNUMMER}'
  }
];

const INTRO_TEMPLATES: ReadonlyArray<{
  key: string;
  label: string;
  text: string;
}> = [
  {
    key: 'standard',
    label: 'Standard',
    text: `Sehr geehrte Damen und Herren,\n${DEFAULT_INVOICE_INTRO_BODY}`
  },
  {
    key: 'sammel',
    label: 'Sammelrechnung',
    text: `Sehr geehrte Damen und Herren,\n${DEFAULT_SAMMEL_INTRO_BODY}`
  },
  {
    key: 'monat',
    label: 'Monatsabrechnung',
    text: 'Sehr geehrte Damen und Herren,\nvereinbarungsgemäß stelle ich Ihnen die im Leistungszeitraum {ZEITRAUM} durchgeführten Grünraum- und Pflegearbeiten wie folgt in Rechnung:'
  },
  {
    key: 'hausverwaltung',
    label: 'Hausverwaltung / Objekte',
    text: 'Sehr geehrte Damen und Herren,\nfür die laufende Grünraum- und Liegenschaftsbetreuung der betreuten Objekte im Zeitraum {ZEITRAUM} erlaube ich mir folgende Leistungen in Rechnung zu stellen:'
  },
  {
    key: 'pauschal',
    label: 'Pauschalvereinbarung',
    text: `Sehr geehrte Damen und Herren,\n${DEFAULT_PAUSCHAL_INTRO_BODY}`
  },
  {
    key: 'pflege',
    label: 'Laufende Gartenpflege',
    text: 'Sehr geehrte Damen und Herren,\nvielen Dank für die angenehme Zusammenarbeit! Für die durchgeführte Garten- und Grünraumpflege stelle ich Ihnen wie vereinbart folgende Leistungen in Rechnung:'
  },
  {
    key: 'angebot',
    label: 'Lt. Angebot / Vereinbarung',
    text: 'Sehr geehrte Damen und Herren,\nvielen Dank für Ihren Auftrag! Gemäß unserer Vereinbarung bzw. Besprechung vor Ort stelle ich Ihnen folgende Arbeiten in Rechnung:'
  },
  {
    key: 'winter',
    label: 'Winterdienst',
    text: 'Sehr geehrte Damen und Herren,\nfür den durchgeführten Winterdienst (Schneeräumung und Streudienst) im Zeitraum {ZEITRAUM} stelle ich Ihnen wie vereinbart in Rechnung:'
  },
  {
    key: 'kurz',
    label: 'Kurz & Direkt',
    text: 'Sehr geehrte Damen und Herren,\nfür die durchgeführten Arbeiten erlaube ich mir folgende Positionen in Rechnung zu stellen:'
  }
];

const POSITION_TEMPLATES: ReadonlyArray<{
  key: string;
  label: string;
  description: string;
  unit: string;
  defaultQty: number;
  defaultPrice: number;
}> = [
  {
    key: 'gartenpflege',
    label: 'Gartenpflege (Std)',
    description: 'Garten- und Grünraumpflege lt. Arbeitsnachweis',
    unit: 'Std',
    defaultQty: 1,
    defaultPrice: 50
  },
  {
    key: 'rasen',
    label: 'Rasenschnitt & Kanten',
    description: 'Rasenschnitt inkl. Kantenpflege und Flächenreinigung',
    unit: 'Std',
    defaultQty: 1,
    defaultPrice: 50
  },
  {
    key: 'hecke',
    label: 'Heckenschnitt',
    description: 'Heckenschnitt inkl. Formschnitt und Aufräumarbeiten',
    unit: 'Std',
    defaultQty: 1,
    defaultPrice: 50
  },
  {
    key: 'baumschnitt',
    label: 'Strauch- & Baumschnitt',
    description: 'Fachgerechter Strauch-, Obstbaum- und Gehölzschnitt',
    unit: 'Std',
    defaultQty: 1,
    defaultPrice: 55
  },
  {
    key: 'unkraut',
    label: 'Beetpflege & Unkraut',
    description: 'Unkrautentfernung, Beet- und Rabattenpflege',
    unit: 'Std',
    defaultQty: 1,
    defaultPrice: 50
  },
  {
    key: 'laub',
    label: 'Laubentfernung',
    description: 'Laubentfernung und Saisonpflege der Grünflächen',
    unit: 'Std',
    defaultQty: 1,
    defaultPrice: 50
  },
  {
    key: 'entsorgung',
    label: 'Grünschnitt-Entsorgung',
    description: 'Grünschnitt-Abtransport und fachgerechte Entsorgung',
    unit: 'Psch',
    defaultQty: 1,
    defaultPrice: 25
  },
  {
    key: 'anfahrt',
    label: 'Anfahrtspauschale',
    description: 'An- und Abfahrtspauschale Einsatzfahrzeug',
    unit: 'Psch',
    defaultQty: 1,
    defaultPrice: 25
  },
  {
    key: 'maschinen',
    label: 'Maschineneinsatz',
    description: 'Maschinen- und Spezialgeräteeinsatzpauschale',
    unit: 'Psch',
    defaultQty: 1,
    defaultPrice: 20
  },
  {
    key: 'kleinmaterial',
    label: 'Kleinmaterial',
    description: 'Klein- und Verbrauchsmaterial (Treibstoff, Faden, Befestigung)',
    unit: 'Psch',
    defaultQty: 1,
    defaultPrice: 15
  },
  {
    key: 'winterdienst',
    label: 'Winterdienst',
    description: 'Winterdienst: Schneeräumung und Streudienst',
    unit: 'Psch',
    defaultQty: 1,
    defaultPrice: 65
  },
  {
    key: 'objektpauschale',
    label: 'Monatspauschale Objekt',
    description: 'Pauschale Grünraum- und Objektbetreuung',
    unit: 'Psch',
    defaultQty: 1,
    defaultPrice: 250
  }
];

const UNIT_PRESETS = ['Std', 'Psch', 'm²', 'lfm', 'Stk', 'Fuhre', 'm³', 'Tag'] as const;

const PAYMENT_TERMS_TEMPLATES: ReadonlyArray<{
  key: PaymentTermsChoice;
  label: string;
  dueDays: number;
  isCash: boolean;
  text: string;
}> = [
  {
    key: '14',
    label: '14 Tage netto',
    dueDays: 14,
    isCash: false,
    text: 'Zahlungsbedingungen: Zahlung innerhalb von 14 Tagen ab Rechnungseingang ohne Abzüge.'
  },
  {
    key: '7',
    label: '7 Tage netto',
    dueDays: 7,
    isCash: false,
    text: 'Zahlungsbedingungen: Zahlung innerhalb von 7 Tagen ab Rechnungseingang ohne Abzüge.'
  },
  {
    key: '0',
    label: 'Sofort fällig',
    dueDays: 0,
    isCash: false,
    text: 'Zahlungsbedingungen: Sofort nach Rechnungseingang ohne Abzüge fällig.'
  },
  {
    key: '30',
    label: '30 Tage netto',
    dueDays: 30,
    isCash: false,
    text: 'Zahlungsbedingungen: Zahlung innerhalb von 30 Tagen ab Rechnungseingang ohne Abzüge.'
  },
  {
    key: 'skonto2',
    label: '2 % Skonto (7 T.)',
    dueDays: 14,
    isCash: false,
    text: 'Zahlungsbedingungen: 2 % Skonto bei Zahlung innerhalb von 7 Tagen, ansonsten 14 Tage netto ohne Abzüge.'
  },
  {
    key: 'skonto3',
    label: '3 % Skonto (7 T.)',
    dueDays: 14,
    isCash: false,
    text: 'Zahlungsbedingungen: 3 % Skonto bei Zahlung innerhalb von 7 Tagen, ansonsten 14 Tage netto ohne Abzüge.'
  },
  {
    key: 'cash',
    label: 'Bar erhalten',
    dueDays: 0,
    isCash: true,
    text: 'Zahlungsbedingungen: Rechnungsbetrag dankend bar erhalten.'
  },
  {
    key: 'transfer_paid',
    label: 'Bereits überwiesen',
    dueDays: 0,
    isCash: true,
    text: 'Zahlungsbedingungen: Rechnungsbetrag bereits dankend per Überweisung erhalten.'
  }
];

const CLOSING_TEMPLATES: ReadonlyArray<{
  key: string;
  label: string;
  text: string;
}> = [
  {
    key: 'standard',
    label: 'Standard Überweisung',
    text: 'Bitte überweisen Sie den Rechnungsbetrag unter Angabe der Rechnungsnummer {RECHNUNGSNUMMER} auf das unten angegebene Konto.\nDer Rechnungsbetrag ist bis zum {FAELLIGKEIT} fällig.'
  },
  {
    key: 'rueckfragen',
    label: 'Dank & Rückfragen',
    text: 'Bitte überweisen Sie den Betrag bis zum {FAELLIGKEIT} unter Angabe der Rechnungsnummer {RECHNUNGSNUMMER} auf das unten angegebene Konto. Bei Rückfragen zur Abrechnung stehe ich Ihnen jederzeit gerne zur Verfügung.'
  },
  {
    key: 'sammel_dank',
    label: 'Sammelrechnung Dank',
    text: 'Herzlichen Dank für die laufende Zusammenarbeit und Ihr Vertrauen! Bitte überweisen Sie den Gesamtbetrag unter Angabe der Rechnungsnummer {RECHNUNGSNUMMER} bis zum {FAELLIGKEIT}.'
  },
  {
    key: 'bar_dank',
    label: 'Bereits beglichen',
    text: 'Der Rechnungsbetrag wurde bereits vollständig beglichen. Vielen Dank für Ihren Auftrag!'
  },
  {
    key: 'keine',
    label: 'Ohne Schlusstext',
    text: 'KEINE'
  }
];

const TAX_NOTE_TEMPLATES: ReadonlyArray<{
  key: string;
  label: string;
  text: string;
}> = [
  {
    key: 'kleinunternehmer',
    label: '§ 6 UStG Kleinunternehmer (Standard)',
    text: TAX_EXEMPTION_CLAUSE
  },
  {
    key: 'reverse_charge',
    label: '§ 19 UStG Reverse Charge (Bauleistung)',
    text: 'Übergang der Steuerschuld gem. § 19 Abs. 1a UStG 1994 (Reverse Charge – Bauleistungen)'
  },
  {
    key: 'keine',
    label: 'Hinweis ausblenden',
    text: 'KEINE'
  }
];

const PAUSCHAL_TITLE_PRESETS: ReadonlyArray<string> = [
  'Garten- und Grünraumpflege pauschal lt. Vereinbarung',
  'Pauschalabrechnung Grünraum- und Objektbetreuung',
  'Saison- / Monatspauschale Gartenpflege',
  'Heckenschnitt, Rasenpflege & Grünschnitt-Entsorgung pauschal',
  'Winterdienst & Liegenschaftsbetreuung pauschal'
];

export const RechnungModal: React.FC = () => {
  const {
    activeModal,
    setActiveModal,
    customers,
    properties,
    workRecords,
    invoices,
    selectedCustomerId,
    setSelectedCustomerId,
    selectedInvoiceId,
    setSelectedInvoiceId,
    preselectedWorkRecordIds,
    setPreselectedWorkRecordIds,
    updateWorkRecord,
    deleteWorkRecord,
    createInvoiceFromRecords,
    updateInvoice,
    navigate,
    setSendingInvoiceId
  } = useApp();

  const isEditingExistingInvoice = activeModal === 'RECHNUNG_VOLL_BEARBEITEN';
  const existingInvoiceToEdit = isEditingExistingInvoice
    ? invoices.find((i) => i.id === selectedInvoiceId) || null
    : null;

  const isOpen =
    activeModal === 'RECHNUNG_VORBEREITEN' ||
    activeModal === 'PAUSCHALRECHNUNG_VORBEREITEN' ||
    activeModal === 'SAMMELRECHNUNG_VORBEREITEN' ||
    (isEditingExistingInvoice && Boolean(existingInvoiceToEdit));

  const todayIso = getTodayLocalIso();
  const [selectedRecordIds, setSelectedRecordIds] = useState<string[]>([]);
  const [issueDate, setIssueDate] = useState<string>(todayIso);
  const [customDueDateIso, setCustomDueDateIso] = useState<string>('');
  const [invoiceNumberStr, setInvoiceNumberStr] = useState<string>('');
  const [invoiceNumManuallyChanged, setInvoiceNumManuallyChanged] = useState<boolean>(false);
  const [customerNumberStr, setCustomerNumberStr] = useState<string>('');
  const [paymentChoice, setPaymentChoice] = useState<PaymentTermsChoice>('14');
  const [customServicePeriod, setCustomServicePeriod] = useState<string>('');

  // Rechnungsart (SevDesk 3-Stufen-Modus: Einzelrechnung | Sammelrechnung | Pauschalrechnung)
  const [invoiceTypeMode, setInvoiceTypeMode] = useState<InvoiceTypeMode>('standard');
  const [sammelGroupMode, setSammelGroupMode] = useState<SammelGroupMode>('chronological');

  // Textbausteine & Texte
  const [customSubjectText, setCustomSubjectText] = useState<string>('');
  const [customIntroText, setCustomIntroText] = useState<string>('');
  const [activeIntroTemplate, setActiveIntroTemplate] = useState<string>('standard');
  const [customPaymentTermsText, setCustomPaymentTermsText] = useState<string>('');
  const [customClosingText, setCustomClosingText] = useState<string>('');
  const [customTaxNoteText, setCustomTaxNoteText] = useState<string>(TAX_EXEMPTION_CLAUSE);
  const [customFooterGreetingText, setCustomFooterGreetingText] = useState<string>(
    `Mit freundlichen Grüßen\n${ISSUER_CONTACT_PERSON}`
  );

  // Eigene gespeicherte Textbausteine (localStorage)
  const [savedSnippets, setSavedSnippets] = useState<SavedCustomSnippet[]>(() =>
    loadSavedSnippets()
  );
  const [newSnippetLabel, setNewSnippetLabel] = useState<string>('');
  const [savingSnippetCategory, setSavingSnippetCategory] = useState<
    SavedCustomSnippet['category'] | null
  >(null);

  // Spezialfälle: Empfänger-Überschreibung & Belegkopf-Zusatzfelder
  const [customRecipientName, setCustomRecipientName] = useState<string>('');
  const [customRecipientAddition, setCustomRecipientAddition] = useState<string>('');
  const [customRecipientStreet, setCustomRecipientStreet] = useState<string>('');
  const [customRecipientZip, setCustomRecipientZip] = useState<string>('');
  const [customRecipientCity, setCustomRecipientCity] = useState<string>('');
  const [customRecipientCountry, setCustomRecipientCountry] = useState<string>('Österreich');
  const [customContactPerson, setCustomContactPerson] = useState<string>(ISSUER_CONTACT_PERSON);
  const [customReferenceText, setCustomReferenceText] = useState<string>('');

  // Pauschalrechnung & Rechnungen zusammenfassen
  const [pauschalAmountStr, setPauschalAmountStr] = useState<string>('');
  const [pauschalDescription, setPauschalDescription] = useState<string>(
    PAUSCHAL_TITLE_PRESETS[0]
  );
  const [pauschalAmountManuallyEdited, setPauschalAmountManuallyEdited] = useState<boolean>(false);
  const [selectedMergeInvoiceIds, setSelectedMergeInvoiceIds] = useState<string[]>([]);
  const [showAllInvoicesForMerge, setShowAllInvoicesForMerge] = useState<boolean>(false);
  const [pauschalSectionOpen, setPauschalSectionOpen] = useState<boolean>(false);

  // Positionstexte direkt überschreiben, umsortieren & zusätzliche freie Positionen
  const [lineItemOverrides, setLineItemOverrides] = useState<
    Record<string, Partial<InvoiceLineItem>>
  >({});
  const [customFreeItems, setCustomFreeItems] = useState<InvoiceLineItem[]>([]);
  const [orderedItemIds, setOrderedItemIds] = useState<string[]>([]);
  const [hiddenBaseItemIds, setHiddenBaseItemIds] = useState<string[]>([]);
  const [activePositionCalc, setActivePositionCalc] = useState<
    Record<string, { qty: string; unit: string; unitPrice: string }>
  >({});

  // Anfahrt, Pauschalen & Nachlass (% oder €)
  const [flatTravelEuro, setFlatTravelEuro] = useState<number>(0);
  const [travelHoursStr, setTravelHoursStr] = useState<string>('');
  const [travelRateStr, setTravelRateStr] = useState<string>('50');
  const [travelKmStr, setTravelKmStr] = useState<string>('');
  const [travelKmRateStr, setTravelKmRateStr] = useState<string>('0,60');
  const [disposalEnabled, setDisposalEnabled] = useState<boolean>(false);
  const [disposalEuroStr, setDisposalEuroStr] = useState<string>('25');
  const [smallMatEnabled, setSmallMatEnabled] = useState<boolean>(false);
  const [smallMatEuroStr, setSmallMatEuroStr] = useState<string>('15');
  const [discountMode, setDiscountMode] = useState<'percent' | 'euro'>('percent');
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [discountEuroStr, setDiscountEuroStr] = useState<string>('');
  const [discountLabelStr, setDiscountLabelStr] = useState<string>('Treuenachlass / Rabatt');

  // Bereiche auf-/zuklappen
  const [textOptionsOpen, setTextOptionsOpen] = useState<boolean>(false);
  const [positionsEditorOpen, setPositionsEditorOpen] = useState<boolean>(false);
  const [extrasOpen, setExtrasOpen] = useState<boolean>(false);
  const [specialOptionsOpen, setSpecialOptionsOpen] = useState<boolean>(false);
  const [showPdfPreview, setShowPdfPreview] = useState<boolean>(false);
  const [showAllOpenRecords, setShowAllOpenRecords] = useState<boolean>(false);
  const [autoRedirectedFromCustomerName, setAutoRedirectedFromCustomerName] = useState<
    string | null
  >(null);

  // Direkt-Bearbeitung einer offenen Arbeitsaufzeichnung durch Antippen
  const [editingWorkId, setEditingWorkId] = useState<string | null>(null);
  const [editWorkTitle, setEditWorkTitle] = useState<string>('');
  const [editWorkDate, setEditWorkDate] = useState<string>('');
  const [editWorkHoursStr, setEditWorkHoursStr] = useState<string>('');
  const [editWorkRateStr, setEditWorkRateStr] = useState<string>('');
  const [editWorkAmountStr, setEditWorkAmountStr] = useState<string>('');
  const [editWorkAmountManual, setEditWorkAmountManual] = useState<boolean>(false);

  const wasOpenRef = useRef(false);
  const textSectionRef = useRef<HTMLDivElement | null>(null);
  const positionsSectionRef = useRef<HTMLDivElement | null>(null);
  const specialSectionRef = useRef<HTMLDivElement | null>(null);

  const isPauschalMode = invoiceTypeMode === 'pauschal';
  const isSammelMode = invoiceTypeMode === 'sammel';

  const resolveCustomerDefaultNumber = (custId: string | null): string => {
    if (!custId) return computeNextCustomerNumber(customers);
    const cust = customers.find((c) => c.id === custId);
    if (cust?.customer_number?.trim()) {
      return cust.customer_number.trim();
    }
    return resolveCustomerNumber(custId, customers);
  };

  const syncRecipientFieldsFromCustomer = (custId: string | null) => {
    const cust = customers.find((c) => c.id === custId);
    setCustomRecipientName(cust?.name || '');
    setCustomRecipientAddition('');
    setCustomRecipientStreet(cust?.street || '');
    setCustomRecipientZip(cust?.zip || '');
    setCustomRecipientCity(cust?.city || '');
    setCustomRecipientCountry('Österreich');
  };

  const applyRecipientSelection = (
    targetCustomerId: string | null,
    resetRecordSelection: boolean
  ) => {
    if (!targetCustomerId) return;
    const rawCustomer = customers.find((c) => c.id === targetCustomerId);
    const divergent = getCustomerBillingRecipient(rawCustomer, customers);
    const effectiveRecipient = divergent || rawCustomer;
    const effectiveId = effectiveRecipient?.id || targetCustomerId;

    if (divergent && rawCustomer && divergent.id !== rawCustomer.id) {
      setAutoRedirectedFromCustomerName(rawCustomer.name);
    } else {
      setAutoRedirectedFromCustomerName(null);
    }

    setSelectedCustomerId(effectiveId);
    setCustomerNumberStr(resolveCustomerDefaultNumber(effectiveId));
    syncRecipientFieldsFromCustomer(effectiveId);

    const salutation = detectRecipientSalutation(
      effectiveRecipient?.name || '',
      effectiveRecipient
    ).salutationLine;
    setCustomIntroText((prev) => {
      if (!prev.trim()) {
        const tpl =
          INTRO_TEMPLATES.find((t) => t.key === activeIntroTemplate) || INTRO_TEMPLATES[0];
        return replaceIntroSalutation(tpl.text, salutation);
      }
      return replaceIntroSalutation(prev, salutation);
    });

    if (resetRecordSelection) {
      const openForRecipient = workRecords
        .filter(
          (w) =>
            getEffectiveBillingCustomerId(w, customers) === effectiveId &&
            !w.settlement_id &&
            !w.is_lcr
        )
        .map((w) => w.id);
      setSelectedRecordIds(openForRecipient);
      setEditingWorkId(null);
    }
  };

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      void ensureHafnerLogoLoaded();
      const today = getTodayLocalIso();
      setSavedSnippets(loadSavedSnippets());
      setSavingSnippetCategory(null);
      setNewSnippetLabel('');

      // FALL A: Bestehende Rechnung im vollen Baukasten bearbeiten
      if (isEditingExistingInvoice && existingInvoiceToEdit) {
        const inv = existingInvoiceToEdit;
        const cust = customers.find((c) => c.id === inv.customer_id);
        const boundIds = workRecords
          .filter((w) => w.settlement_id === inv.id || inv.work_record_ids.includes(w.id))
          .map((w) => w.id);

        setSelectedCustomerId(inv.customer_id);
        setSelectedRecordIds(boundIds);
        setIssueDate(inv.issue_date || today);
        setCustomDueDateIso(inv.due_date || addDaysIso(inv.issue_date || today, 14));
        setInvoiceNumberStr(inv.invoice_number);
        setInvoiceNumManuallyChanged(true);
        setCustomerNumberStr(
          inv.customer_number?.trim() || resolveCustomerDefaultNumber(inv.customer_id)
        );

        const resolvedMode: InvoiceTypeMode =
          inv.invoice_type ||
          (inv.is_pauschal
            ? 'pauschal'
            : (inv.merged_invoice_ids && inv.merged_invoice_ids.length > 0) || boundIds.length > 1
              ? 'sammel'
              : 'standard');
        setInvoiceTypeMode(resolvedMode);
        setSammelGroupMode(inv.sammel_group_mode || 'chronological');
        setPaymentChoice(inv.paid_in_cash ? 'cash' : '14');
        setCustomServicePeriod(inv.service_period || '');
        setCustomSubjectText(inv.subject_text || '');
        setCustomIntroText(
          inv.intro_text ||
            replaceIntroSalutation(
              INTRO_TEMPLATES[0].text,
              detectRecipientSalutation(inv.billing_customer_name, cust).salutationLine
            )
        );
        setCustomPaymentTermsText(inv.payment_terms_text || '');
        setCustomClosingText(inv.closing_text || '');
        setCustomTaxNoteText(
          inv.tax_note_text !== undefined ? inv.tax_note_text : TAX_EXEMPTION_CLAUSE
        );
        setCustomFooterGreetingText(
          inv.footer_greeting_text || `Mit freundlichen Grüßen\n${ISSUER_CONTACT_PERSON}`
        );

        setCustomRecipientName(inv.billing_customer_name || cust?.name || '');
        setCustomRecipientAddition(inv.recipient_addition || '');
        setCustomRecipientStreet(inv.recipient_street ?? cust?.street ?? '');
        setCustomRecipientZip(inv.recipient_zip ?? cust?.zip ?? '');
        setCustomRecipientCity(inv.recipient_city ?? cust?.city ?? '');
        setCustomRecipientCountry(inv.recipient_country || 'Österreich');
        setCustomContactPerson(inv.contact_person || ISSUER_CONTACT_PERSON);
        setCustomReferenceText(inv.reference_text || '');

        if (resolvedMode === 'pauschal') {
          setPauschalAmountStr(
            inv.total_amount.toLocaleString('de-DE', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2
            })
          );
          setPauschalAmountManuallyEdited(true);
          const firstDesc = inv.line_items?.[0]?.description || PAUSCHAL_TITLE_PRESETS[0];
          setPauschalDescription(firstDesc);
        } else {
          setPauschalAmountStr('');
          setPauschalAmountManuallyEdited(false);
        }

        // Übernehme bestehende Positionen in lineItemOverrides / customFreeItems
        const nextOverrides: Record<string, Partial<InvoiceLineItem>> = {};
        const nextFree: InvoiceLineItem[] = [];
        const nextOrder: string[] = [];
        for (const li of inv.line_items || []) {
          nextOrder.push(li.id);
          if (li.id.startsWith('free-')) {
            nextFree.push(li);
          } else {
            nextOverrides[li.id] = {
              description: li.description,
              quantity_label: li.quantity_label,
              unit_price_label: li.unit_price_label,
              amount: li.amount
            };
          }
        }
        setLineItemOverrides(nextOverrides);
        setCustomFreeItems(nextFree);
        setOrderedItemIds(nextOrder);
        setHiddenBaseItemIds([]);
        setSelectedMergeInvoiceIds([]);
        setFlatTravelEuro(0);
        setTravelHoursStr('');
        setTravelKmStr('');
        setDisposalEnabled(false);
        setSmallMatEnabled(false);
        setDiscountPercent(0);
        setDiscountEuroStr('');
        setTextOptionsOpen(true);
        setPositionsEditorOpen(true);
        setSpecialOptionsOpen(false);
        setShowPdfPreview(false);
        wasOpenRef.current = true;
        return;
      }

      // FALL B: Neue Einzelrechnung, Sammelrechnung oder Pauschalrechnung
      const openInPauschalMode = activeModal === 'PAUSCHALRECHNUNG_VORBEREITEN';
      const openInSammelMode = activeModal === 'SAMMELRECHNUNG_VORBEREITEN';
      setIssueDate(today);
      setCustomDueDateIso('');
      const nextInv = computeNextInvoiceNumber(invoices, today);
      setInvoiceNumberStr(nextInv.formatted);
      setInvoiceNumManuallyChanged(false);

      let initialCustId = selectedCustomerId;
      const validPreselected = preselectedWorkRecordIds.filter((id) =>
        workRecords.some((w) => w.id === id && !w.settlement_id && !w.is_lcr)
      );

      if (validPreselected.length > 0) {
        const firstRec = workRecords.find((w) => w.id === validPreselected[0]);
        if (firstRec) {
          initialCustId = getEffectiveBillingCustomerId(firstRec, customers);
        }
      }

      if (!initialCustId) {
        const firstWithOpen = customers.find((c) =>
          workRecords.some(
            (w) =>
              getEffectiveBillingCustomerId(w, customers) === c.id &&
              !w.settlement_id &&
              !w.is_lcr
          )
        );
        initialCustId = firstWithOpen?.id || customers[0]?.id || null;
      } else {
        const rawCust = customers.find((c) => c.id === initialCustId);
        const divergent = getCustomerBillingRecipient(rawCust, customers);
        if (divergent) {
          setAutoRedirectedFromCustomerName(rawCust?.name || null);
          initialCustId = divergent.id;
        } else {
          setAutoRedirectedFromCustomerName(null);
        }
      }

      if (initialCustId && initialCustId !== selectedCustomerId) {
        setSelectedCustomerId(initialCustId);
      }

      setCustomerNumberStr(resolveCustomerDefaultNumber(initialCustId));
      syncRecipientFieldsFromCustomer(initialCustId);

      const initialRecipient = customers.find((c) => c.id === initialCustId);
      const initialSalutation = detectRecipientSalutation(
        initialRecipient?.name || '',
        initialRecipient
      ).salutationLine;

      const openIdsForCustomer = initialCustId
        ? workRecords
            .filter(
              (w) =>
                getEffectiveBillingCustomerId(w, customers) === initialCustId &&
                !w.settlement_id &&
                !w.is_lcr
            )
            .map((w) => w.id)
        : [];

      const effectiveInitialRecordIds =
        validPreselected.length > 0 ? validPreselected : openIdsForCustomer;

      const initialMode: InvoiceTypeMode = openInPauschalMode
        ? 'pauschal'
        : openInSammelMode
          ? 'sammel'
          : 'standard';

      setInvoiceTypeMode(initialMode);
      setSammelGroupMode('chronological');

      const initialTplKey =
        initialMode === 'pauschal'
          ? 'pauschal'
          : initialMode === 'sammel'
            ? 'sammel'
            : 'standard';
      setActiveIntroTemplate(initialTplKey);
      const initialTpl =
        INTRO_TEMPLATES.find((t) => t.key === initialTplKey) || INTRO_TEMPLATES[0];
      setCustomIntroText(replaceIntroSalutation(initialTpl.text, initialSalutation));

      if (initialMode === 'sammel') {
        setCustomSubjectText(`Sammelrechnung Nr. ${nextInv.formatted}`);
      } else if (initialMode === 'pauschal') {
        setCustomSubjectText(`Pauschalrechnung Nr. ${nextInv.formatted}`);
      } else {
        setCustomSubjectText('');
      }

      setCustomPaymentTermsText('');
      setCustomClosingText('');
      setCustomTaxNoteText(TAX_EXEMPTION_CLAUSE);
      setCustomFooterGreetingText(`Mit freundlichen Grüßen\n${ISSUER_CONTACT_PERSON}`);
      setCustomContactPerson(ISSUER_CONTACT_PERSON);
      setCustomReferenceText('');
      setPauschalAmountStr('');
      setPauschalDescription(PAUSCHAL_TITLE_PRESETS[0]);
      setPauschalAmountManuallyEdited(false);
      setSelectedMergeInvoiceIds([]);
      setShowAllInvoicesForMerge(false);
      setPauschalSectionOpen(initialMode === 'pauschal' || initialMode === 'sammel');
      setLineItemOverrides({});
      setCustomFreeItems([]);
      setOrderedItemIds([]);
      setHiddenBaseItemIds([]);
      setActivePositionCalc({});
      setPaymentChoice('14');
      setCustomServicePeriod('');
      setFlatTravelEuro(0);
      setTravelHoursStr('');
      setTravelRateStr('50');
      setTravelKmStr('');
      setTravelKmRateStr('0,60');
      setDisposalEnabled(false);
      setDisposalEuroStr('25');
      setSmallMatEnabled(false);
      setSmallMatEuroStr('15');
      setDiscountMode('percent');
      setDiscountPercent(0);
      setDiscountEuroStr('');
      setDiscountLabelStr('Treuenachlass / Rabatt');
      setTextOptionsOpen(false);
      setPositionsEditorOpen(false);
      setExtrasOpen(false);
      setSpecialOptionsOpen(false);
      setShowPdfPreview(false);
      setShowAllOpenRecords(false);
      setEditingWorkId(null);

      if (validPreselected.length > 0) {
        setSelectedRecordIds(validPreselected);
        setPreselectedWorkRecordIds([]);
      } else {
        setSelectedRecordIds(openIdsForCustomer);
      }
    }
    wasOpenRef.current = isOpen;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isOpen,
    activeModal,
    customers,
    workRecords,
    invoices,
    selectedCustomerId,
    preselectedWorkRecordIds,
    setSelectedCustomerId,
    setPreselectedWorkRecordIds
  ]);

  if (!isOpen) return null;

  // Offene Arbeiten für den gewählten Rechnungsempfänger (inkl. Sub-Objekte)
  const customerOpenRecords = workRecords.filter(
    (w) =>
      getEffectiveBillingCustomerId(w, customers) === selectedCustomerId &&
      (!w.settlement_id ||
        (isEditingExistingInvoice && existingInvoiceToEdit && w.settlement_id === existingInvoiceToEdit.id)) &&
      !w.is_lcr
  );
  const allOpenNonLcrRecords = workRecords.filter(
    (w) =>
      (!w.settlement_id ||
        (isEditingExistingInvoice && existingInvoiceToEdit && w.settlement_id === existingInvoiceToEdit.id)) &&
      !w.is_lcr
  );
  const availableRecords = showAllOpenRecords ? allOpenNonLcrRecords : customerOpenRecords;
  const totalOpenNonLcrCount = allOpenNonLcrRecords.length;

  const selectedRecords = workRecords.filter((w) => selectedRecordIds.includes(w.id));
  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId);

  // Bestehende Rechnungen, die in eine Sammel- oder Pauschalrechnung zusammengefasst werden können
  const mergeableInvoices = invoices.filter(
    (inv) =>
      !inv.is_storno &&
      inv.status !== 'cancelled' &&
      (!existingInvoiceToEdit || inv.id !== existingInvoiceToEdit.id) &&
      (showAllInvoicesForMerge || !selectedCustomerId || inv.customer_id === selectedCustomerId)
  );
  const selectedMergeInvoices = invoices.filter((inv) =>
    selectedMergeInvoiceIds.includes(inv.id)
  );
  const mergedInvoiceRecords = workRecords.filter(
    (w) =>
      selectedMergeInvoices.some((inv) => inv.work_record_ids.includes(w.id)) ||
      (w.settlement_id !== null && selectedMergeInvoiceIds.includes(w.settlement_id))
  );
  const allCombinedRecords = Array.from(
    new Map([...selectedRecords, ...mergedInvoiceRecords].map((r) => [r.id, r])).values()
  );

  // Zusatzpositionen aus Anfahrt, Entsorgung & Kleinmaterial
  const preDiscountExtraItems: InvoiceLineItem[] = [];

  if (flatTravelEuro > 0) {
    preDiscountExtraItems.push({
      id: 'li-extra-flat-travel',
      description: 'Anfahrtspauschale',
      quantity_label: '1,00 Psch',
      unit_price_label: formatEuro(flatTravelEuro),
      amount: flatTravelEuro
    });
  }

  const travelHours = parseDecimalInput(travelHoursStr);
  const travelRate = parseDecimalInput(travelRateStr);
  if (travelHours > 0 && travelRate > 0) {
    const amt = Math.round(travelHours * travelRate * 100) / 100;
    preDiscountExtraItems.push({
      id: 'li-extra-travel-hours',
      description: 'An- und Abfahrtszeit',
      quantity_label: `${formatQtyTwoDecimals(travelHours)} Std`,
      unit_price_label: formatEuro(travelRate),
      amount: amt
    });
  }

  const travelKm = parseDecimalInput(travelKmStr);
  const travelKmRate = parseDecimalInput(travelKmRateStr);
  if (travelKm > 0 && travelKmRate > 0) {
    const amt = Math.round(travelKm * travelKmRate * 100) / 100;
    preDiscountExtraItems.push({
      id: 'li-extra-travel-km',
      description: 'Fahrtkosten / Kilometergeld',
      quantity_label: `${formatQtyTwoDecimals(travelKm)} km`,
      unit_price_label: formatEuro(travelKmRate),
      amount: amt
    });
  }

  const disposalEuro = parseDecimalInput(disposalEuroStr);
  if (disposalEnabled && disposalEuro > 0) {
    preDiscountExtraItems.push({
      id: 'li-extra-disposal',
      description: 'Grünschnitt-Abtransport & Entsorgung',
      quantity_label: '1,00 Psch',
      unit_price_label: formatEuro(disposalEuro),
      amount: disposalEuro
    });
  }

  const smallMatEuro = parseDecimalInput(smallMatEuroStr);
  if (smallMatEnabled && smallMatEuro > 0) {
    preDiscountExtraItems.push({
      id: 'li-extra-small-mat',
      description: 'Klein- und Verbrauchsmaterial',
      quantity_label: '1,00 Psch',
      unit_price_label: formatEuro(smallMatEuro),
      amount: smallMatEuro
    });
  }

  const rawWorkAndExtraItems = isSammelMode
    ? buildSammelLineItemsFromRecords(allCombinedRecords, preDiscountExtraItems, sammelGroupMode, {
        billingCustomerId: selectedCustomerId || undefined,
        customers,
        properties
      })
    : buildLineItemsFromRecords(allCombinedRecords, preDiscountExtraItems, {
        billingCustomerId: selectedCustomerId || undefined,
        customers,
        properties
      });

  const visibleRawItems = rawWorkAndExtraItems.filter(
    (item) => !hiddenBaseItemIds.includes(item.id)
  );
  const rawWorkSubtotal =
    Math.round(visibleRawItems.reduce((s, item) => s + item.amount, 0) * 100) / 100;
  const mergedInvoicesTotal =
    Math.round(selectedMergeInvoices.reduce((s, inv) => s + inv.total_amount, 0) * 100) / 100;
  const selectedOpenWorkSum =
    Math.round(selectedRecords.reduce((s, r) => s + (r.accounting_amount || 0), 0) * 100) / 100;
  const calculatedReferenceSum =
    selectedMergeInvoices.length > 0
      ? Math.round((mergedInvoicesTotal + selectedOpenWorkSum) * 100) / 100
      : rawWorkSubtotal;

  const parsedPauschalAmount = parseDecimalInput(pauschalAmountStr);
  const effectivePauschalBaseAmount =
    pauschalAmountStr.trim() !== '' ? parsedPauschalAmount : calculatedReferenceSum;

  const unOrderedBaseItems: InvoiceLineItem[] = isPauschalMode
    ? [
        {
          id: 'li-pauschal-main',
          description:
            pauschalDescription.trim() ||
            'Garten- und Grünraumpflege pauschal lt. Vereinbarung',
          quantity_label: '1,00 Psch',
          unit_price_label: formatEuro(effectivePauschalBaseAmount),
          amount: effectivePauschalBaseAmount
        },
        ...preDiscountExtraItems.filter((item) => !hiddenBaseItemIds.includes(item.id)),
        ...customFreeItems
      ].map((item) => {
        const ov = lineItemOverrides[item.id];
        return ov ? { ...item, ...ov } : item;
      })
    : [...visibleRawItems, ...customFreeItems].map((item) => {
        const ov = lineItemOverrides[item.id];
        return ov ? { ...item, ...ov } : item;
      });

  // Sortierung gemäß orderedItemIds (falls Positionen vom Nutzer verschoben wurden)
  const baseLineItems: InvoiceLineItem[] = [...unOrderedBaseItems].sort((a, b) => {
    const idxA = orderedItemIds.indexOf(a.id);
    const idxB = orderedItemIds.indexOf(b.id);
    if (idxA === -1 && idxB === -1) return 0;
    if (idxA === -1) return 1;
    if (idxB === -1) return -1;
    return idxA - idxB;
  });

  const subtotalBeforeDiscount =
    Math.round(baseLineItems.reduce((s, item) => s + item.amount, 0) * 100) / 100;

  // Rabatt / Nachlass (% oder €)
  const extraItems: InvoiceLineItem[] = [...preDiscountExtraItems];
  let discountItem: InvoiceLineItem | null = null;
  if (discountMode === 'percent' && discountPercent > 0 && subtotalBeforeDiscount > 0) {
    const discAmt = -Math.round(subtotalBeforeDiscount * (discountPercent / 100) * 100) / 100;
    discountItem = {
      id: 'li-discount-pct',
      description: `${discountLabelStr.trim() || 'Nachlass'} (${discountPercent} %)`,
      quantity_label: '1,00 Psch',
      unit_price_label: formatEuro(discAmt),
      amount: discAmt
    };
    extraItems.push(discountItem);
  } else if (discountMode === 'euro') {
    const discEuro = parseDecimalInput(discountEuroStr);
    if (discEuro > 0) {
      const discAmt = -Math.round(discEuro * 100) / 100;
      discountItem = {
        id: 'li-discount-eur',
        description: discountLabelStr.trim() || 'Pauschalnachlass / Rabatt',
        quantity_label: '1,00 Psch',
        unit_price_label: formatEuro(discAmt),
        amount: discAmt
      };
      extraItems.push(discountItem);
    }
  }

  const draftLineItems: InvoiceLineItem[] = discountItem
    ? [...baseLineItems, discountItem]
    : baseLineItems;

  const totalAmount =
    Math.round(draftLineItems.reduce((s, item) => s + item.amount, 0) * 100) / 100;

  const activeExtraCount =
    preDiscountExtraItems.length + (discountItem ? 1 : 0) + customFreeItems.length;
  const extraDeltaSum =
    Math.round(
      (preDiscountExtraItems.reduce((s, i) => s + i.amount, 0) +
        customFreeItems.reduce((s, i) => s + i.amount, 0) +
        (discountItem ? discountItem.amount : 0)) *
        100
    ) / 100;

  // Automatische nächste Rechnungsnummer und Duplikat-Prüfung
  const autoNextInvoice = computeNextInvoiceNumber(
    selectedMergeInvoiceIds.length > 0
      ? invoices.filter((i) => !selectedMergeInvoiceIds.includes(i.id))
      : invoices,
    issueDate
  );
  const effectiveInvoiceNumber = invoiceNumberStr.trim() || autoNextInvoice.formatted;
  const isDuplicateInvoiceNumber = invoices.some(
    (i) =>
      !i.is_storno &&
      (!existingInvoiceToEdit || i.id !== existingInvoiceToEdit.id) &&
      !selectedMergeInvoiceIds.includes(i.id) &&
      i.invoice_number.trim().toLowerCase() === effectiveInvoiceNumber.toLowerCase()
  );

  // Zahlungsziel & Fälligkeitsdatum
  const activePaymentTpl =
    PAYMENT_TERMS_TEMPLATES.find((t) => t.key === paymentChoice) || PAYMENT_TERMS_TEMPLATES[0];
  const isPaidInCash = activePaymentTpl.isCash;
  const dueDays = activePaymentTpl.dueDays;
  const dueIso = customDueDateIso.trim() || addDaysIso(issueDate, dueDays);
  const autoPaymentTermsClause = activePaymentTpl.text;
  const effectivePaymentTermsText = customPaymentTermsText.trim() || autoPaymentTermsClause;

  // Leistungszeitraum: Auto + Schnellwahl-Presets
  const autoServicePeriod = computeServicePeriod(allCombinedRecords, issueDate);
  const effectiveServicePeriod = customServicePeriod.trim() || autoServicePeriod;
  const issueDateFormatted = formatDateDE(issueDate);
  const issueDateObj = (() => {
    const m = issueDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
  })();
  const currentMonthLabel = issueDateObj.toLocaleDateString('de-DE', {
    month: 'long',
    year: 'numeric'
  });
  const prevMonthDate = new Date(issueDateObj.getFullYear(), issueDateObj.getMonth() - 1, 1);
  const prevMonthLabel = prevMonthDate.toLocaleDateString('de-DE', {
    month: 'long',
    year: 'numeric'
  });

  const effectiveCustomerNumber =
    customerNumberStr.trim() || resolveCustomerDefaultNumber(selectedCustomerId);

  const effectiveRecipientName =
    customRecipientName.trim() || selectedCustomer?.name || 'Kunde';

  // Platzhalter-Auflösung für Textbausteine ({RECHNUNGSNUMMER}, {ZEITRAUM}, {MONAT}, {KUNDENNAME}, {KUNDENNUMMER}, {FAELLIGKEIT}, {GESAMTBETRAG})
  const resolvePlaceholders = (rawText: string): string => {
    if (!rawText) return rawText;
    return rawText
      .replace(/\{RECHNUNGSNUMMER\}|\{RE\}/g, effectiveInvoiceNumber)
      .replace(/\{ZEITRAUM\}/g, effectiveServicePeriod)
      .replace(/\{MONAT\}/g, currentMonthLabel)
      .replace(/\{KUNDENNAME\}/g, effectiveRecipientName)
      .replace(/\{KUNDENNUMMER\}/g, effectiveCustomerNumber)
      .replace(/\{FAELLIGKEIT\}/g, formatDateDE(dueIso))
      .replace(/\{GESAMTBETRAG\}/g, formatEuro(totalAmount));
  };

  // Automatische Anrede-Erkennung aus Empfängername
  const detectedSalutation = detectRecipientSalutation(
    effectiveRecipientName,
    selectedCustomer
  );
  const currentIntroFirstLine = (customIntroText.split(/\r?\n/)[0] || '').trim();

  const defaultSubjectPlaceholder = isSammelMode
    ? `Sammelrechnung Nr. ${effectiveInvoiceNumber}`
    : isPauschalMode
      ? `Pauschalrechnung Nr. ${effectiveInvoiceNumber}`
      : `Rechnungs Nr. ${effectiveInvoiceNumber}`;

  const previewData: ResolvedInvoiceData = {
    invoiceNumber: effectiveInvoiceNumber,
    issueDateIso: issueDate,
    issueDateFormatted,
    dueDateIso: dueIso,
    dueDateFormatted: formatDateDE(dueIso),
    customerNumber: effectiveCustomerNumber,
    contactPerson: customContactPerson.trim() || ISSUER_CONTACT_PERSON,
    referenceText: customReferenceText.trim() || undefined,
    recipientName: effectiveRecipientName,
    recipientAddition: customRecipientAddition.trim() || undefined,
    recipientStreet: customRecipientStreet,
    recipientZip: customRecipientZip,
    recipientCity: customRecipientCity,
    recipientCountry: customRecipientCountry.trim() || 'Österreich',
    servicePeriod: effectiveServicePeriod,
    subjectText: resolvePlaceholders(customSubjectText.trim()) || undefined,
    introText: resolvePlaceholders(customIntroText.trim()) || undefined,
    closingText: resolvePlaceholders(customClosingText.trim()) || undefined,
    taxNoteText: customTaxNoteText,
    footerGreetingText: customFooterGreetingText.trim() || undefined,
    invoiceType: invoiceTypeMode,
    sammelGroupMode: isSammelMode ? sammelGroupMode : undefined,
    isPauschal: isPauschalMode,
    lineItems: draftLineItems,
    totalAmount,
    isStorno: false,
    stornoReason: null,
    paymentTermsText: resolvePlaceholders(effectivePaymentTermsText),
    isPaidInCash
  };

  const toggleRecord = (id: string) => {
    setSelectedRecordIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAll = () => {
    const allIds = availableRecords.map((r) => r.id);
    if (selectedRecordIds.length === allIds.length) {
      setSelectedRecordIds([]);
    } else {
      setSelectedRecordIds(allIds);
    }
  };

  const handleSelectByPeriodPreset = (preset: 'all' | 'cur_month' | 'prev_month' | 'all_objects') => {
    if (preset === 'all_objects') {
      const nextShowAll = !showAllOpenRecords;
      setShowAllOpenRecords(nextShowAll);
      const pool = nextShowAll ? allOpenNonLcrRecords : customerOpenRecords;
      setSelectedRecordIds(pool.map((r) => r.id));
      return;
    }
    const pool = showAllOpenRecords ? allOpenNonLcrRecords : customerOpenRecords;
    if (preset === 'all') {
      setSelectedRecordIds(pool.map((r) => r.id));
      setCustomServicePeriod('');
      return;
    }
    const targetYear =
      preset === 'cur_month' ? issueDateObj.getFullYear() : prevMonthDate.getFullYear();
    const targetMonth =
      preset === 'cur_month' ? issueDateObj.getMonth() + 1 : prevMonthDate.getMonth() + 1;
    const prefix = `${targetYear}-${String(targetMonth).padStart(2, '0')}`;
    const matching = pool.filter((r) => r.work_date.startsWith(prefix)).map((r) => r.id);
    setSelectedRecordIds(matching);
    setCustomServicePeriod(preset === 'cur_month' ? currentMonthLabel : prevMonthLabel);
  };

  const handleSwitchInvoiceTypeMode = (nextMode: InvoiceTypeMode) => {
    setInvoiceTypeMode(nextMode);
    const currentSalutation = currentIntroFirstLine || detectedSalutation.salutationLine;

    if (nextMode === 'pauschal') {
      setPauschalSectionOpen(true);
      if (!pauschalAmountManuallyEdited || !pauschalAmountStr.trim()) {
        const refVal = calculatedReferenceSum > 0 ? calculatedReferenceSum : 250;
        setPauschalAmountStr(
          refVal.toLocaleString('de-DE', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
          })
        );
      }
      setActiveIntroTemplate('pauschal');
      const pauschalTpl = INTRO_TEMPLATES.find((t) => t.key === 'pauschal') || INTRO_TEMPLATES[0];
      setCustomIntroText(replaceIntroSalutation(pauschalTpl.text, currentSalutation));
      if (
        !customSubjectText.trim() ||
        customSubjectText.startsWith('Rechnungs Nr.') ||
        customSubjectText.startsWith('Sammelrechnung')
      ) {
        setCustomSubjectText(`Pauschalrechnung Nr. ${effectiveInvoiceNumber}`);
      }
    } else if (nextMode === 'sammel') {
      setPauschalSectionOpen(true);
      setActiveIntroTemplate('sammel');
      const sammelTpl = INTRO_TEMPLATES.find((t) => t.key === 'sammel') || INTRO_TEMPLATES[1];
      setCustomIntroText(replaceIntroSalutation(sammelTpl.text, currentSalutation));
      if (
        !customSubjectText.trim() ||
        customSubjectText.startsWith('Rechnungs Nr.') ||
        customSubjectText.startsWith('Pauschalrechnung')
      ) {
        setCustomSubjectText(`Sammelrechnung Nr. ${effectiveInvoiceNumber} – {ZEITRAUM}`);
      }
    } else {
      setActiveIntroTemplate('standard');
      const stdTpl = INTRO_TEMPLATES[0];
      setCustomIntroText(replaceIntroSalutation(stdTpl.text, currentSalutation));
      if (
        customSubjectText.startsWith('Sammelrechnung') ||
        customSubjectText.startsWith('Pauschalrechnung')
      ) {
        setCustomSubjectText('');
      }
    }
  };

  const toggleMergeInvoice = (invId: string) => {
    setSelectedMergeInvoiceIds((prev) => {
      const exists = prev.includes(invId);
      const next = exists ? prev.filter((id) => id !== invId) : [...prev, invId];
      if (!pauschalAmountManuallyEdited && isPauschalMode) {
        const nextMerged = invoices.filter((i) => next.includes(i.id));
        const nextMergedSum = nextMerged.reduce((s, i) => s + i.total_amount, 0);
        const combinedSum = Math.round((nextMergedSum + selectedOpenWorkSum) * 100) / 100;
        if (combinedSum > 0) {
          setPauschalAmountStr(
            combinedSum.toLocaleString('de-DE', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2
            })
          );
        }
      }
      return next;
    });
  };

  const handleGeneratePauschalSummaryDescription = () => {
    const titles = Array.from(
      new Set(allCombinedRecords.map((r) => r.title.trim()).filter(Boolean))
    );
    if (titles.length > 0) {
      setPauschalDescription(`${titles.join(', ')} – Pauschalabrechnung lt. Vereinbarung`);
    } else {
      setPauschalDescription(PAUSCHAL_TITLE_PRESETS[0]);
    }
  };

  const handleUpdateLineItemOverride = (
    itemId: string,
    patch: Partial<InvoiceLineItem>
  ) => {
    if (itemId.startsWith('free-')) {
      setCustomFreeItems((prev) =>
        prev.map((fi) => (fi.id === itemId ? { ...fi, ...patch } : fi))
      );
      return;
    }
    setLineItemOverrides((prev) => ({
      ...prev,
      [itemId]: {
        ...(prev[itemId] || {}),
        ...patch
      }
    }));
  };

  const handlePositionQtyOrPriceCalc = (
    item: InvoiceLineItem,
    nextQtyStr: string,
    nextUnit: string,
    nextPriceStr: string
  ) => {
    setActivePositionCalc((prev) => ({
      ...prev,
      [item.id]: {
        qty: nextQtyStr,
        unit: nextUnit,
        unitPrice: nextPriceStr
      }
    }));
    const qty = parseDecimalInput(nextQtyStr);
    const price = parseSignedDecimalInput(nextPriceStr);
    const total = Math.round(qty * price * 100) / 100;
    handleUpdateLineItemOverride(item.id, {
      quantity_label: `${formatQtyTwoDecimals(qty)} ${nextUnit}`,
      unit_price_label: formatEuro(price),
      amount: total
    });
  };

  const getPositionCalcState = (
    item: InvoiceLineItem
  ): { qty: string; unit: string; unitPrice: string } => {
    if (activePositionCalc[item.id]) {
      return activePositionCalc[item.id];
    }
    const qMatch = item.quantity_label.trim().match(/^([0-9.,]+)\s*(.*)$/);
    const qty = qMatch ? qMatch[1] : '1,00';
    const unit = qMatch && qMatch[2] ? qMatch[2].trim() : 'Psch';
    const pMatch = item.unit_price_label.trim().match(/^(-?[0-9.,]+)/);
    const unitPrice = pMatch
      ? pMatch[1]
      : item.amount.toLocaleString('de-DE', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        });
    return { qty, unit, unitPrice };
  };

  const handleAddFreeLineItem = (template?: {
    description: string;
    unit: string;
    defaultQty: number;
    defaultPrice: number;
  }) => {
    const newId = `free-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const qty = template?.defaultQty ?? 1;
    const unit = template?.unit ?? 'Psch';
    const price = template?.defaultPrice ?? 0;
    const amount = Math.round(qty * price * 100) / 100;

    setCustomFreeItems((prev) => [
      ...prev,
      {
        id: newId,
        description: template?.description || 'Zusatzleistung Grünraumpflege',
        quantity_label: `${formatQtyTwoDecimals(qty)} ${unit}`,
        unit_price_label: formatEuro(price),
        amount
      }
    ]);
    setOrderedItemIds((prev) => [...prev, newId]);
    setPositionsEditorOpen(true);
  };

  const handleDuplicateLineItem = (item: InvoiceLineItem) => {
    const newId = `free-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const copyItem: InvoiceLineItem = {
      ...item,
      id: newId
    };
    setCustomFreeItems((prev) => [...prev, copyItem]);
    setOrderedItemIds((prev) => {
      const currentIds = baseLineItems.map((i) => i.id);
      const idx = currentIds.indexOf(item.id);
      if (idx === -1) return [...prev, newId];
      const next = [...currentIds];
      next.splice(idx + 1, 0, newId);
      return next;
    });
  };

  const handleMoveLineItem = (itemId: string, direction: -1 | 1) => {
    const currentIds = baseLineItems.map((i) => i.id);
    const idx = currentIds.indexOf(itemId);
    if (idx === -1) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= currentIds.length) return;
    const next = [...currentIds];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    setOrderedItemIds(next);
  };

  const handleRemoveLineItem = (itemId: string) => {
    if (itemId.startsWith('free-')) {
      setCustomFreeItems((prev) => prev.filter((fi) => fi.id !== itemId));
      return;
    }
    if (itemId.startsWith('li-w-') || itemId.startsWith('li-')) {
      const workId = itemId.replace(/^li-/, '');
      if (selectedRecordIds.includes(workId)) {
        setSelectedRecordIds((prev) => prev.filter((id) => id !== workId));
        return;
      }
    }
    setHiddenBaseItemIds((prev) => [...prev, itemId]);
  };

  const handleSaveCustomSnippet = (
    category: SavedCustomSnippet['category'],
    text: string,
    extra?: { unit?: string; unitPrice?: number }
  ) => {
    const cleanText = text.trim();
    if (!cleanText) return;
    const label =
      newSnippetLabel.trim() ||
      cleanText.replace(/\r?\n/g, ' ').slice(0, 26) + (cleanText.length > 26 ? '…' : '');
    const snippet: SavedCustomSnippet = {
      id: `snip-${Date.now()}`,
      category,
      label,
      text: cleanText,
      unit: extra?.unit,
      unitPrice: extra?.unitPrice
    };
    const next = [...savedSnippets, snippet];
    setSavedSnippets(next);
    persistSavedSnippets(next);
    setNewSnippetLabel('');
    setSavingSnippetCategory(null);
  };

  const handleDeleteCustomSnippet = (id: string) => {
    const next = savedSnippets.filter((s) => s.id !== id);
    setSavedSnippets(next);
    persistSavedSnippets(next);
  };

  const startInlineEditWork = (rec: WorkRecord) => {
    if (editingWorkId === rec.id) {
      setEditingWorkId(null);
      return;
    }
    const hrs = rec.hours ?? 0;
    const rate =
      rec.hourly_rate !== null && rec.hourly_rate > 0
        ? rec.hourly_rate
        : hrs > 0 && rec.accounting_amount
          ? Math.round((rec.accounting_amount / hrs) * 100) / 100
          : 50;
    const amt =
      rec.accounting_amount !== null
        ? rec.accounting_amount
        : Math.round(hrs * rate * 100) / 100;

    setEditingWorkId(rec.id);
    setEditWorkTitle(rec.title);
    setEditWorkDate(rec.work_date);
    setEditWorkHoursStr(String(hrs).replace('.', ','));
    setEditWorkRateStr(String(rate).replace('.', ','));
    setEditWorkAmountStr(String(amt).replace('.', ','));
    setEditWorkAmountManual(false);
  };

  const handleInlineWorkHoursOrRateChange = (
    rec: WorkRecord,
    nextHoursStr: string,
    nextRateStr: string
  ) => {
    setEditWorkHoursStr(nextHoursStr);
    setEditWorkRateStr(nextRateStr);
    const parsedH = parseDecimalInput(nextHoursStr);
    const parsedR = parseDecimalInput(nextRateStr);
    const matCost = rec.material_cost || 0;
    const nextAmt = Math.round((parsedH * parsedR + matCost) * 100) / 100;
    setEditWorkAmountStr(String(nextAmt).replace('.', ','));

    updateWorkRecord(rec.id, {
      title: editWorkTitle.trim() || rec.title,
      work_date: editWorkDate || rec.work_date,
      hours: parsedH,
      hourly_rate: parsedR > 0 ? parsedR : null,
      accounting_amount: nextAmt
    });
  };

  const handleInlineWorkAmountChange = (rec: WorkRecord, nextAmtStr: string) => {
    setEditWorkAmountStr(nextAmtStr);
    setEditWorkAmountManual(true);
    const parsedAmt = parseDecimalInput(nextAmtStr);
    const parsedH = parseDecimalInput(editWorkHoursStr);
    const parsedR = parseDecimalInput(editWorkRateStr);

    updateWorkRecord(rec.id, {
      title: editWorkTitle.trim() || rec.title,
      work_date: editWorkDate || rec.work_date,
      hours: parsedH,
      hourly_rate: parsedR > 0 ? parsedR : null,
      accounting_amount: parsedAmt
    });
  };

  const handleInlineWorkTitleChange = (rec: WorkRecord, nextTitle: string) => {
    setEditWorkTitle(nextTitle);
    if (nextTitle.trim()) {
      updateWorkRecord(rec.id, { title: nextTitle.trim() });
    }
  };

  const handleInlineWorkDateChange = (rec: WorkRecord, nextDate: string) => {
    setEditWorkDate(nextDate);
    if (nextDate) {
      updateWorkRecord(rec.id, { work_date: nextDate });
    }
  };

  const saveInlineEditWork = (rec: WorkRecord) => {
    const parsedH = parseDecimalInput(editWorkHoursStr);
    const parsedR = parseDecimalInput(editWorkRateStr);
    const parsedAmt = parseDecimalInput(editWorkAmountStr);
    const matCost = rec.material_cost || 0;
    const finalAmt = editWorkAmountManual
      ? parsedAmt
      : Math.round((parsedH * parsedR + matCost) * 100) / 100;

    updateWorkRecord(rec.id, {
      title: editWorkTitle.trim() || 'Gartenarbeit',
      work_date: editWorkDate || rec.work_date,
      hours: parsedH,
      hourly_rate: parsedR > 0 ? parsedR : null,
      accounting_amount: finalAmt
    });
    setEditingWorkId(null);
  };

  const handleIssueDateChange = (nextDate: string) => {
    setIssueDate(nextDate);
    if (!invoiceNumManuallyChanged && !isEditingExistingInvoice) {
      const nextInv = computeNextInvoiceNumber(invoices, nextDate);
      setInvoiceNumberStr(nextInv.formatted);
    }
  };

  const stepInvoiceNumber = (delta: number) => {
    const year = issueDate.slice(0, 4) || String(new Date().getFullYear());
    const nextCode = stepInvoiceCodeString(effectiveInvoiceNumber, delta, year);
    setInvoiceNumberStr(nextCode);
    setInvoiceNumManuallyChanged(true);
  };

  const stepCustomerNumber = (delta: number) => {
    const nextCode = stepCustomerCodeString(effectiveCustomerNumber, delta);
    setCustomerNumberStr(nextCode);
  };

  const handleSelectPaymentChoice = (choice: PaymentTermsChoice) => {
    setPaymentChoice(choice);
    const tpl = PAYMENT_TERMS_TEMPLATES.find((t) => t.key === choice);
    if (tpl) {
      setCustomPaymentTermsText(tpl.text);
      if (!tpl.isCash) {
        setCustomDueDateIso(addDaysIso(issueDate, tpl.dueDays));
      } else {
        setCustomDueDateIso(issueDate);
      }
    }
  };

  const handleCreateOrSaveInvoice = (openSendSheet = false) => {
    if (!selectedCustomerId) return;
    if (
      allCombinedRecords.length === 0 &&
      extraItems.length === 0 &&
      customFreeItems.length === 0 &&
      (!isPauschalMode || totalAmount <= 0)
    ) {
      return;
    }

    const resolvedSubject = resolvePlaceholders(customSubjectText.trim()) || undefined;
    const resolvedIntro = resolvePlaceholders(customIntroText.trim()) || undefined;
    const resolvedClosing = resolvePlaceholders(customClosingText.trim()) || undefined;
    const resolvedPaymentTerms = resolvePlaceholders(effectivePaymentTermsText);

    // FALL A: Bestehende Rechnung aktualisieren
    if (isEditingExistingInvoice && existingInvoiceToEdit) {
      updateInvoice(existingInvoiceToEdit.id, {
        invoice_number: effectiveInvoiceNumber,
        customer_id: selectedCustomerId,
        customer_number: effectiveCustomerNumber,
        billing_customer_name: effectiveRecipientName,
        recipient_addition: customRecipientAddition.trim() || undefined,
        recipient_street: customRecipientStreet.trim(),
        recipient_zip: customRecipientZip.trim(),
        recipient_city: customRecipientCity.trim(),
        recipient_country: customRecipientCountry.trim() || 'Österreich',
        contact_person: customContactPerson.trim() || ISSUER_CONTACT_PERSON,
        reference_text: customReferenceText.trim() || undefined,
        issue_date: issueDate,
        due_date: dueIso,
        service_period: effectiveServicePeriod,
        subject_text: resolvedSubject,
        intro_text: resolvedIntro,
        payment_terms_text: resolvedPaymentTerms,
        closing_text: resolvedClosing,
        tax_note_text: customTaxNoteText,
        footer_greeting_text: customFooterGreetingText.trim() || undefined,
        invoice_type: invoiceTypeMode,
        sammel_group_mode: isSammelMode ? sammelGroupMode : undefined,
        is_pauschal: isPauschalMode,
        paid_in_cash: isPaidInCash,
        work_record_ids: allCombinedRecords.map((r) => r.id),
        line_items: draftLineItems,
        total_amount: totalAmount
      });
      setActiveModal(null);
      setSelectedInvoiceId(existingInvoiceToEdit.id);
      if (openSendSheet) {
        setSendingInvoiceId(existingInvoiceToEdit.id);
      }
      return;
    }

    // FALL B: Neue Rechnung ausstellen
    const created = createInvoiceFromRecords(selectedCustomerId, selectedRecordIds, {
      extraItems,
      customLineItems: draftLineItems,
      issueDate,
      dueDate: dueIso,
      servicePeriod: effectiveServicePeriod,
      invoiceNumber: effectiveInvoiceNumber,
      dueDays,
      customerNumber: effectiveCustomerNumber,
      paymentTermsText: resolvedPaymentTerms,
      subjectText: resolvedSubject,
      introText: resolvedIntro,
      closingText: resolvedClosing,
      taxNoteText: customTaxNoteText,
      footerGreetingText: customFooterGreetingText.trim() || undefined,
      invoiceType: invoiceTypeMode,
      sammelGroupMode: isSammelMode ? sammelGroupMode : undefined,
      isPauschal: isPauschalMode,
      replaceInvoiceIds: selectedMergeInvoiceIds,
      paidInCash: isPaidInCash,
      recipientName: effectiveRecipientName,
      recipientAddition: customRecipientAddition.trim() || undefined,
      recipientStreet: customRecipientStreet.trim(),
      recipientZip: customRecipientZip.trim(),
      recipientCity: customRecipientCity.trim(),
      recipientCountry: customRecipientCountry.trim() || 'Österreich',
      contactPerson: customContactPerson.trim() || ISSUER_CONTACT_PERSON,
      referenceText: customReferenceText.trim() || undefined
    });
    setActiveModal(null);
    setSelectedInvoiceId(created.id);
    navigate('M04_ABRECHNUNG');
    if (openSendSheet) {
      setSendingInvoiceId(created.id);
    }
  };

  const canIssue =
    Boolean(selectedCustomerId) &&
    (allCombinedRecords.length > 0 ||
      preDiscountExtraItems.length > 0 ||
      customFreeItems.length > 0 ||
      (isPauschalMode && totalAmount > 0));

  const paymentSubtitle = isPaidInCash
    ? 'Bar / Bereits bezahlt'
    : dueDays === 0
      ? 'Sofort fällig'
      : `Ziel ${dueDays} Tage (${formatDateDE(dueIso)})`;

  const headerTitle = isEditingExistingInvoice
    ? 'Rechnung bearbeiten'
    : isSammelMode
      ? 'Sammelrechnung'
      : isPauschalMode
        ? 'Pauschalrechnung'
        : 'Rechnung erstellen';

  return (
    <div className="absolute inset-0 z-50 bg-black/40 backdrop-blur-2xs flex flex-col justify-end animate-fade-in">
      <div className="flex-1" onClick={() => setActiveModal(null)} />

      <div className="bg-white rounded-t-3xl border-t border-slate-200 shadow-2xl p-4 max-h-[93%] flex flex-col animate-slide-up">
        {/* Header mit Original-Logo + 1-Tipp A4-Live-Vorschau-Umschalter */}
        <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={HAFNER_LOGO_URL}
              alt="Hafner Grünraum Handwerk"
              className="w-10 h-10 object-contain shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="text-base font-bold text-slate-900 leading-tight truncate">
                  {headerTitle}
                </h2>
                <span className="px-1.5 py-0.5 rounded-md bg-indigo-50 text-[#3138A0] font-bold text-[10px] shrink-0">
                  {effectiveInvoiceNumber}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                Kd.-Nr. {effectiveCustomerNumber} · {paymentSubtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowPdfPreview((p) => !p)}
              className={`h-9 px-2.5 rounded-xl text-[11px] font-bold flex items-center gap-1 border transition-colors ${
                showPdfPreview
                  ? 'bg-[#3138A0] border-[#3138A0] text-white'
                  : 'bg-slate-50 border-slate-200 text-[#3138A0] hover:bg-indigo-50'
              }`}
            >
              <FileText size={13} />
              <span>{showPdfPreview ? 'Editor' : 'A4 Beleg'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveModal(null)}
              className="w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-800 rounded-full hover:bg-slate-100 transition-colors shrink-0"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Originalgetreue A4 PDF-Vorschau */}
        {showPdfPreview ? (
          <div className="flex-1 overflow-y-auto py-3 space-y-3 overscroll-contain">
            <InvoicePaperPreview data={previewData} isDraft={!isEditingExistingInvoice} />

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowPdfPreview(false)}
                className="h-11 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition-colors"
              >
                ← Zurück zum Baukasten
              </button>
              <button
                type="button"
                disabled={!canIssue}
                onClick={() => handleCreateOrSaveInvoice(true)}
                className="h-11 bg-[#3138A0] hover:bg-[#272d82] disabled:opacity-50 text-white font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors"
              >
                <Mail size={14} />
                <span>{isEditingExistingInvoice ? 'Speichern & Senden' : 'Ausstellen & Senden'}</span>
              </button>
            </div>
          </div>
        ) : (
          /* RECHNUNGS-BAUKASTEN (SEVDESK-STIL, PIXEL 10 PRO DESIGN) */
          <div className="flex-1 overflow-y-auto py-3 flex flex-col gap-3 text-xs text-slate-700 overscroll-contain">
            {/* OBEN: Gesamtbetrag, 3-Stufen-Rechnungsart & Schnell-Sprungleiste */}
            <div className="space-y-2">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-bold text-slate-900 block truncate">
                    {isSammelMode
                      ? `Sammelrechnung (${allCombinedRecords.length} Arbeiten · ${draftLineItems.length} Pos.)`
                      : isPauschalMode
                        ? 'Pauschalbetrag brutto:'
                        : `Gesamtbetrag brutto (${draftLineItems.length} Pos.):`}
                  </span>
                  <span className="text-[10px] text-slate-500 block truncate">
                    {customTaxNoteText === 'KEINE'
                      ? 'Ohne USt-Hinweis'
                      : 'Gem. §6 Abs. 1 Z 27 UStG'}
                    {' · '}
                    {isPaidInCash ? 'Bereits bezahlt' : `Fällig bis ${formatDateDE(dueIso)}`}
                  </span>
                </div>
                <span className="text-base font-bold text-[#B4470B] shrink-0 tabular-nums">
                  {formatEuro(totalAmount)}
                </span>
              </div>

              {/* 3-Wege Rechnungsart-Umschalter: Einzelrechnung · Sammelrechnung · Pauschalrechnung */}
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-2xl">
                <button
                  type="button"
                  onClick={() => handleSwitchInvoiceTypeMode('standard')}
                  className={`h-9 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 transition-all ${
                    invoiceTypeMode === 'standard'
                      ? 'bg-white text-[#3138A0] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Receipt size={13} />
                  <span>Einzel</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchInvoiceTypeMode('sammel')}
                  className={`h-9 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 transition-all ${
                    invoiceTypeMode === 'sammel'
                      ? 'bg-[#3138A0] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FolderKanban size={13} />
                  <span>Sammelrechnung</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchInvoiceTypeMode('pauschal')}
                  className={`h-9 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 transition-all ${
                    invoiceTypeMode === 'pauschal'
                      ? 'bg-[#3138A0] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Layers size={13} />
                  <span>Pauschal</span>
                </button>
              </div>

              {/* Schnell-Sprungleiste für Textbausteine, Positionen & Spezialfälle */}
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setTextOptionsOpen(true);
                    window.setTimeout(
                      () => textSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
                      60
                    );
                  }}
                  className={`h-8 px-2 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1 transition-colors ${
                    textOptionsOpen
                      ? 'bg-indigo-50 border-[#3138A0] text-[#3138A0]'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Edit3 size={12} />
                  <span>Textbausteine</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPositionsEditorOpen(true);
                    window.setTimeout(
                      () =>
                        positionsSectionRef.current?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'start'
                        }),
                      60
                    );
                  }}
                  className={`h-8 px-2 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1 transition-colors ${
                    positionsEditorOpen
                      ? 'bg-indigo-50 border-[#3138A0] text-[#3138A0]'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <FileText size={12} />
                  <span>Positionen ({draftLineItems.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSpecialOptionsOpen(true);
                    window.setTimeout(
                      () =>
                        specialSectionRef.current?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'start'
                        }),
                      60
                    );
                  }}
                  className={`h-8 px-2 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1 transition-colors ${
                    specialOptionsOpen
                      ? 'bg-indigo-50 border-[#3138A0] text-[#3138A0]'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Sliders size={12} />
                  <span>Spezialfälle</span>
                </button>
              </div>

              {/* SAMMELRECHNUNG & PAUSCHALRECHNUNG KONFIGURATION */}
              {(isSammelMode || isPauschalMode || selectedMergeInvoiceIds.length > 0) && (
                <CollapsibleCard
                  title={
                    isSammelMode
                      ? 'Sammelrechnung: Bündelung & Zeitraum'
                      : 'Pauschalrechnung & Rechnungen bündeln'
                  }
                  subtitle={
                    isSammelMode
                      ? `${allCombinedRecords.length} Einsätze → ${
                          sammelGroupMode === 'by_service'
                            ? 'Nach Tätigkeit gebündelt'
                            : sammelGroupMode === 'by_object'
                              ? 'Nach Objekt gebündelt'
                              : 'Chronologisch mit Datum'
                        }`
                      : selectedMergeInvoiceIds.length > 0
                        ? `${selectedMergeInvoiceIds.length} Rechnungen + ${selectedRecordIds.length} Arbeiten`
                        : 'Festpreis festlegen oder bestehende Rechnungen bündeln'
                  }
                  icon={isSammelMode ? <FolderKanban size={16} /> : <Layers size={16} />}
                  iconBgClassName="bg-indigo-50 text-[#3138A0] border-indigo-100"
                  open={pauschalSectionOpen}
                  onToggle={() => setPauschalSectionOpen((p) => !p)}
                >
                  <div className="space-y-3 text-xs">
                    {/* SAMMELRECHNUNG: Gruppierungs-Modus & Zeitraum-Schnellauswahl */}
                    {isSammelMode && (
                      <div className="space-y-2.5">
                        <div>
                          <label className="text-[11px] font-bold text-slate-700 block mb-1">
                            Darstellung der Positionen auf der Sammelrechnung
                          </label>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(
                              [
                                {
                                  id: 'chronological',
                                  title: 'Einzeln m. Datum',
                                  sub: '04.11. · Tätigkeit'
                                },
                                {
                                  id: 'by_service',
                                  title: 'Nach Tätigkeit',
                                  sub: 'Gleiche summiert'
                                },
                                {
                                  id: 'by_object',
                                  title: 'Nach Objekt',
                                  sub: 'Pro Liegenschaft'
                                }
                              ] as const
                            ).map((m) => {
                              const active = sammelGroupMode === m.id;
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() => setSammelGroupMode(m.id)}
                                  className={`p-2 rounded-xl border text-left transition-all ${
                                    active
                                      ? 'bg-[#3138A0] border-[#3138A0] text-white shadow-2xs'
                                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  <span className="font-bold text-[11px] block leading-tight">
                                    {m.title}
                                  </span>
                                  <span
                                    className={`text-[9.5px] block mt-0.5 ${
                                      active ? 'text-indigo-100' : 'text-slate-400'
                                    }`}
                                  >
                                    {m.sub}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Sammelrechnung: 1-Tipp Zeitraum-Filter für offene Arbeiten */}
                        <div>
                          <label className="text-[11px] font-bold text-slate-700 block mb-1">
                            Offene Arbeiten nach Zeitraum / Objekt bündeln
                          </label>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleSelectByPeriodPreset('all')}
                              className="px-2.5 h-7 rounded-lg bg-white border border-slate-200 hover:border-[#3138A0] text-[11px] font-semibold text-slate-700"
                            >
                              Alle offenen ({availableRecords.length})
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelectByPeriodPreset('cur_month')}
                              className="px-2.5 h-7 rounded-lg bg-white border border-slate-200 hover:border-[#3138A0] text-[11px] font-semibold text-slate-700"
                            >
                              {currentMonthLabel}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelectByPeriodPreset('prev_month')}
                              className="px-2.5 h-7 rounded-lg bg-white border border-slate-200 hover:border-[#3138A0] text-[11px] font-semibold text-slate-700"
                            >
                              {prevMonthLabel}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelectByPeriodPreset('all_objects')}
                              className={`px-2.5 h-7 rounded-lg border text-[11px] font-semibold transition-colors ${
                                showAllOpenRecords
                                  ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                  : 'bg-white border-slate-200 text-slate-700'
                              }`}
                            >
                              Alle Kunden / Sub-Objekte ({totalOpenNonLcrCount})
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* PAUSCHALRECHNUNG: Pauschalbetrag & Bezeichnung */}
                    {isPauschalMode && (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-12 gap-2 items-end">
                          <div className="col-span-7">
                            <label className="text-[11px] font-bold text-slate-700 block mb-1">
                              Pauschalbetrag (€)
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={pauschalAmountStr}
                              onChange={(e) => {
                                setPauschalAmountStr(e.target.value);
                                setPauschalAmountManuallyEdited(true);
                              }}
                              placeholder="250,00"
                              className="w-full h-10 px-3 bg-white border border-indigo-200 rounded-xl focus:border-[#3138A0] outline-hidden text-sm font-bold text-[#B4470B]"
                            />
                          </div>
                          <div className="col-span-5">
                            <button
                              type="button"
                              onClick={() => {
                                setPauschalAmountManuallyEdited(false);
                                setPauschalAmountStr(
                                  calculatedReferenceSum.toLocaleString('de-DE', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2
                                  })
                                );
                              }}
                              className="w-full h-10 px-2 bg-indigo-50 hover:bg-indigo-100 text-[#3138A0] font-bold text-[11px] rounded-xl border border-indigo-200 transition-colors"
                            >
                              Summe (
                              {calculatedReferenceSum.toLocaleString('de-DE', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2
                              })}{' '}
                              €)
                            </button>
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-[11px] font-bold text-slate-700">
                              Pauschal-Bezeichnung auf Rechnung
                            </label>
                            <button
                              type="button"
                              onClick={handleGeneratePauschalSummaryDescription}
                              className="text-[10px] font-bold text-[#3138A0] hover:underline"
                            >
                              Aus Auswahl erzeugen
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-1 mb-1.5">
                            {PAUSCHAL_TITLE_PRESETS.map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => setPauschalDescription(preset)}
                                className={`px-2 py-1 rounded-lg border text-[10px] font-semibold transition-colors ${
                                  pauschalDescription === preset
                                    ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                                }`}
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                          <textarea
                            rows={2}
                            value={pauschalDescription}
                            onChange={(e) => setPauschalDescription(e.target.value)}
                            className="w-full p-2.5 bg-white border border-slate-200 rounded-xl focus:border-[#3138A0] outline-hidden text-xs font-medium text-slate-900 resize-none"
                          />
                        </div>
                      </div>
                    )}

                    {/* Mehrere bestehende Rechnungen auswählen & zu einer Sammel-/Pauschalrechnung bündeln */}
                    {!isEditingExistingInvoice && (
                      <div className="pt-2 border-t border-slate-200/80 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="font-bold text-slate-800 block text-[11px]">
                              Bestehende Rechnungen einbeziehen ({selectedMergeInvoiceIds.length})
                            </span>
                            <span className="text-[10px] text-slate-500 block">
                              Gewählte Einzelrechnungen werden in dieser Rechnung zusammengefasst
                            </span>
                          </div>
                          {invoices.filter((i) => !i.is_storno && i.status !== 'cancelled').length >
                            mergeableInvoices.length || showAllInvoicesForMerge ? (
                            <button
                              type="button"
                              onClick={() => setShowAllInvoicesForMerge((p) => !p)}
                              className={`px-2 py-1 rounded-lg text-[10px] font-bold shrink-0 ${
                                showAllInvoicesForMerge
                                  ? 'bg-[#3138A0] text-white'
                                  : 'bg-white border border-slate-200 text-slate-700'
                              }`}
                            >
                              Alle Kunden
                            </button>
                          ) : null}
                        </div>

                        {mergeableInvoices.length === 0 ? (
                          <p className="text-[11px] text-slate-400 italic">
                            Keine bestehenden Rechnungen für diesen Kunden vorhanden.
                          </p>
                        ) : (
                          <div className="space-y-1.5 max-h-36 overflow-y-auto pr-0.5">
                            {mergeableInvoices.map((inv) => {
                              const isChecked = selectedMergeInvoiceIds.includes(inv.id);
                              const linkedCount = workRecords.filter(
                                (w) =>
                                  inv.work_record_ids.includes(w.id) || w.settlement_id === inv.id
                              ).length;
                              return (
                                <div
                                  key={inv.id}
                                  onClick={() => toggleMergeInvoice(inv.id)}
                                  className={`p-2 rounded-xl border cursor-pointer flex items-center justify-between gap-2 transition-colors ${
                                    isChecked
                                      ? 'bg-indigo-50/70 border-[#3138A0]'
                                      : 'bg-white border-slate-200 hover:border-slate-300'
                                  }`}
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <div
                                      className={`w-4.5 h-4.5 rounded-md flex items-center justify-center border shrink-0 ${
                                        isChecked
                                          ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                          : 'bg-white border-slate-300'
                                      }`}
                                    >
                                      {isChecked && <Check size={11} strokeWidth={3} />}
                                    </div>
                                    <div className="min-w-0">
                                      <span className="font-bold text-slate-900 block text-xs truncate">
                                        {inv.invoice_number} · {inv.billing_customer_name}
                                      </span>
                                      <span className="text-[10px] text-slate-500 block">
                                        {formatDateDE(inv.issue_date)} · {linkedCount}{' '}
                                        {linkedCount === 1 ? 'Arbeit' : 'Arbeiten'}
                                      </span>
                                    </div>
                                  </div>
                                  <span className="font-bold text-xs text-slate-900 shrink-0 tabular-nums">
                                    {formatEuro(inv.total_amount)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </CollapsibleCard>
              )}

              {/* Offene Arbeiten (Mehrfachauswahl + durch Tippen direkt bearbeitbar) */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div>
                    <label className="font-semibold text-slate-700 block">
                      {isEditingExistingInvoice
                        ? `Zugeordnete Arbeiten (${selectedRecordIds.length}/${availableRecords.length})`
                        : `Offene Arbeiten (${selectedRecordIds.length}/${availableRecords.length} gewählt)`}
                    </label>
                    <span className="text-[10px] text-slate-400">
                      Antippen zum direkten Bearbeiten · Checkbox für Auswahl
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {totalOpenNonLcrCount > availableRecords.length || showAllOpenRecords ? (
                      <button
                        type="button"
                        onClick={() => setShowAllOpenRecords((prev) => !prev)}
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-md transition-colors ${
                          showAllOpenRecords
                            ? 'bg-[#3138A0] text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        Alle Objekte
                      </button>
                    ) : null}
                    {availableRecords.length > 0 && (
                      <button
                        type="button"
                        onClick={handleSelectAll}
                        className="text-[11px] font-semibold text-[#3138A0] hover:underline"
                      >
                        {selectedRecordIds.length === availableRecords.length
                          ? 'Keine'
                          : 'Alle wählen'}
                      </button>
                    )}
                  </div>
                </div>

                {availableRecords.length === 0 ? (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-center text-slate-500">
                    <p className="text-xs">Keine offenen Arbeiten für diesen Kunden.</p>
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      Sie können oben eine Pauschalrechnung oder unten freie Positionen aus
                      Textbausteinen hinzufügen.
                    </p>
                  </div>
                ) : (
                  <div className="max-h-64 overflow-y-auto overscroll-contain space-y-2 pr-0.5">
                    {availableRecords.map((rec) => {
                      const isSelected = selectedRecordIds.includes(rec.id);
                      const isEditingThis = editingWorkId === rec.id;
                      const isSubWork = rec.customer_id !== selectedCustomerId;
                      const origCust = isSubWork
                        ? customers.find((c) => c.id === rec.customer_id)
                        : null;
                      const recProp = rec.property_id
                        ? properties.find((p) => p.id === rec.property_id)
                        : null;

                      return (
                        <div
                          key={rec.id}
                          className={`rounded-2xl border transition-all overflow-hidden ${
                            isEditingThis
                              ? 'bg-white border-[#3138A0] shadow-sm'
                              : isSelected
                                ? 'bg-indigo-50/50 border-[#3138A0]'
                                : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <div className="p-3 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={() => toggleRecord(rec.id)}
                                aria-label="Arbeit für Rechnung auswählen"
                                className={`w-6 h-6 rounded-lg flex items-center justify-center border shrink-0 transition-colors ${
                                  isSelected
                                    ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                    : 'bg-white border-slate-300'
                                }`}
                              >
                                {isSelected && <Check size={14} strokeWidth={3} />}
                              </button>

                              <div
                                onClick={() => startInlineEditWork(rec)}
                                className="min-w-0 flex-1 cursor-pointer"
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-slate-900 block text-xs truncate">
                                    {rec.title} · {formatDateDE(rec.work_date)}
                                  </span>
                                  <Pencil size={11} className="text-[#3138A0] shrink-0" />
                                </div>
                                {(isSubWork || recProp) && (
                                  <span className="text-[10px] font-semibold text-[#3138A0] flex items-center gap-1 truncate mt-0.5">
                                    <Home size={10} className="shrink-0" />
                                    <span className="truncate">
                                      {isSubWork && origCust ? `Sub: ${origCust.name}` : ''}
                                      {isSubWork && origCust && recProp ? ' · ' : ''}
                                      {recProp ? recProp.name : ''}
                                    </span>
                                  </span>
                                )}
                                <span className="text-[11px] text-slate-500 block">
                                  {formatQtyTwoDecimals(rec.hours)} Std{' '}
                                  {rec.hourly_rate !== null
                                    ? `· ${formatEuro(rec.hourly_rate)}`
                                    : '· Pauschal / Satz tippen'}
                                  {rec.materials.length > 0
                                    ? ` · +${rec.materials.length} Material`
                                    : ''}
                                </span>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => startInlineEditWork(rec)}
                              className={`px-2 py-1 rounded-lg font-bold text-xs shrink-0 border transition-colors ${
                                rec.accounting_amount !== null
                                  ? 'bg-white border-slate-200 text-slate-900 hover:border-[#3138A0]'
                                  : 'bg-red-50 border-red-200 text-[#B42318]'
                              }`}
                            >
                              {rec.accounting_amount !== null
                                ? formatEuro(rec.accounting_amount)
                                : 'Satz eingeben'}
                            </button>
                          </div>

                          {isEditingThis && (
                            <div className="px-3 pb-3 pt-2.5 border-t border-indigo-100 bg-indigo-50/30 space-y-2.5">
                              <div className="grid grid-cols-12 gap-2">
                                <div className="col-span-7">
                                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                                    Tätigkeit / Positionstext
                                  </label>
                                  <input
                                    type="text"
                                    value={editWorkTitle}
                                    onChange={(e) =>
                                      handleInlineWorkTitleChange(rec, e.target.value)
                                    }
                                    className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-hidden focus:border-[#3138A0]"
                                  />
                                </div>
                                <div className="col-span-5">
                                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                                    Datum
                                  </label>
                                  <input
                                    type="date"
                                    value={editWorkDate}
                                    onChange={(e) =>
                                      handleInlineWorkDateChange(rec, e.target.value)
                                    }
                                    className="w-full h-9 px-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-hidden focus:border-[#3138A0]"
                                  />
                                </div>
                              </div>

                              <div className="grid grid-cols-3 gap-2">
                                <div>
                                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                                    Stunden
                                  </label>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={editWorkHoursStr}
                                    onChange={(e) => {
                                      setEditWorkAmountManual(false);
                                      handleInlineWorkHoursOrRateChange(
                                        rec,
                                        e.target.value,
                                        editWorkRateStr
                                      );
                                    }}
                                    className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-hidden focus:border-[#3138A0]"
                                  />
                                </div>
                                <div>
                                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                                    Satz (€/Std.)
                                  </label>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={editWorkRateStr}
                                    onChange={(e) => {
                                      setEditWorkAmountManual(false);
                                      handleInlineWorkHoursOrRateChange(
                                        rec,
                                        editWorkHoursStr,
                                        e.target.value
                                      );
                                    }}
                                    placeholder="z.B. 50"
                                    className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-hidden focus:border-[#3138A0]"
                                  />
                                </div>
                                <div>
                                  <label className="text-[10px] font-bold text-slate-600 block mb-0.5">
                                    Betrag (€)
                                  </label>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={editWorkAmountStr}
                                    onChange={(e) =>
                                      handleInlineWorkAmountChange(rec, e.target.value)
                                    }
                                    placeholder="Gesamt €"
                                    className="w-full h-9 px-2.5 bg-white border border-indigo-200 rounded-xl text-xs font-bold text-[#B4470B] outline-hidden focus:border-[#3138A0]"
                                  />
                                </div>
                              </div>

                              <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                <div className="flex items-center gap-1 flex-wrap">
                                  {[45, 50, 55, 60, 70].map((rate) => (
                                    <button
                                      key={rate}
                                      type="button"
                                      onClick={() => {
                                        setEditWorkAmountManual(false);
                                        handleInlineWorkHoursOrRateChange(
                                          rec,
                                          editWorkHoursStr,
                                          String(rate)
                                        );
                                      }}
                                      className={`px-2 h-7 rounded-lg text-[10px] font-bold border transition-colors ${
                                        !editWorkAmountManual && editWorkRateStr === String(rate)
                                          ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                          : 'bg-white border-slate-200 text-slate-700'
                                      }`}
                                    >
                                      {rate} €/h
                                    </button>
                                  ))}
                                </div>

                                <div className="flex items-center gap-1.5 ml-auto">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingWorkId(null);
                                      setSelectedRecordIds((prev) =>
                                        prev.filter((id) => id !== rec.id)
                                      );
                                      deleteWorkRecord(rec.id);
                                    }}
                                    className="px-2.5 h-8 bg-red-50 border border-red-200 rounded-xl text-[11px] font-semibold text-red-600"
                                  >
                                    Löschen
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => saveInlineEditWork(rec)}
                                    className="px-3 h-8 bg-[#3138A0] hover:bg-[#272d82] text-white rounded-xl text-[11px] font-bold shadow-2xs"
                                  >
                                    Fertig
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* UNTERER BEREICH: Empfänger, Belegkopf & die 4 Baukasten-Karten */}
            <div className="mt-auto pt-2.5 border-t border-slate-100 space-y-3">
              {/* Empfänger & Kundennummer + Direkte Ansprache */}
              <div className="space-y-2">
                <div>
                  <label className="font-semibold text-slate-700 mb-1 flex items-center justify-between gap-1">
                    <span className="flex items-center gap-1">
                      <User size={13} className="text-[#3138A0]" />
                      <span>Rechnungsempfänger</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSpecialOptionsOpen((p) => !p)}
                      className="text-[10px] font-bold text-[#3138A0] hover:underline"
                    >
                      Adresse / Spezialfall anpassen →
                    </button>
                  </label>
                  <CustomerSelectField
                    customers={customers}
                    value={selectedCustomerId || ''}
                    onChange={(nextCustId) => applyRecipientSelection(nextCustId, true)}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl">
                  <span className="text-xs font-semibold text-slate-600">
                    Kunden-Nr. auf Rechnung
                  </span>
                  <div className="flex items-center h-9 w-36 bg-white border border-slate-200 rounded-xl overflow-hidden focus-within:border-[#3138A0]">
                    <button
                      type="button"
                      onClick={() => stepCustomerNumber(-1)}
                      aria-label="Kundennummer verringern"
                      className="w-8 h-full flex items-center justify-center text-slate-600 hover:bg-slate-100 active:bg-slate-200 shrink-0 border-r border-slate-200/80"
                    >
                      <Minus size={13} />
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={customerNumberStr}
                      onChange={(e) => setCustomerNumberStr(e.target.value)}
                      className="min-w-0 flex-1 h-full px-1 bg-transparent text-center font-bold text-xs text-slate-900 outline-hidden"
                    />
                    <button
                      type="button"
                      onClick={() => stepCustomerNumber(1)}
                      aria-label="Kundennummer erhöhen"
                      className="w-8 h-full flex items-center justify-center text-[#3138A0] hover:bg-indigo-50 active:bg-indigo-100 shrink-0 border-l border-slate-200/80"
                    >
                      <Plus size={13} />
                    </button>
                  </div>
                </div>

                {autoRedirectedFromCustomerName && (
                  <div className="px-2.5 py-1.5 bg-indigo-50 border border-indigo-100 rounded-xl text-[11px] text-[#3138A0] font-semibold">
                    Sub-Abrechnung erkannt: Objekt „{autoRedirectedFromCustomerName}“ wird direkt über{' '}
                    <span className="font-bold">{selectedCustomer?.name}</span> abgerechnet.
                  </div>
                )}

                {/* Direkte Ansprache auf Rechnung (1-Tipp Wahl) */}
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-600">
                      Direkte Ansprache:
                    </span>
                    <span className="text-[11px] font-bold text-[#3138A0] truncate">
                      {currentIntroFirstLine || detectedSalutation.salutationLine}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(detectedSalutation.lastName
                      ? [
                          {
                            key: 'frau',
                            label: `Frau ${detectedSalutation.title ? `${detectedSalutation.title} ` : ''}${detectedSalutation.lastName}`,
                            line: detectedSalutation.frauLine
                          },
                          {
                            key: 'herr',
                            label: `Herr ${detectedSalutation.title ? `${detectedSalutation.title} ` : ''}${detectedSalutation.lastName}`,
                            line: detectedSalutation.herrLine
                          },
                          ...(detectedSalutation.type !== 'company'
                            ? [
                                {
                                  key: 'fam',
                                  label: `Familie ${detectedSalutation.lastName}`,
                                  line: detectedSalutation.familyLine
                                }
                              ]
                            : []),
                          {
                            key: 'du',
                            label: 'Per Du',
                            line: detectedSalutation.duLine
                          },
                          {
                            key: 'firma',
                            label: 'Damen & Herren',
                            line: detectedSalutation.companyLine
                          }
                        ]
                      : [
                          {
                            key: 'firma',
                            label: 'Damen & Herren',
                            line: detectedSalutation.companyLine
                          },
                          {
                            key: 'du',
                            label: 'Guten Tag',
                            line: detectedSalutation.duLine
                          }
                        ]
                    ).map((opt) => {
                      const isActive = currentIntroFirstLine === opt.line;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() =>
                            setCustomIntroText((prev) => replaceIntroSalutation(prev, opt.line))
                          }
                          className={`px-2 py-1 rounded-lg border text-[10px] font-semibold transition-colors ${
                            isActive
                              ? 'bg-[#3138A0] border-[#3138A0] text-white'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Rechnungsnummer (+/- Stepper) & Rechnungsdatum */}
              <div className="grid grid-cols-12 gap-2">
                <div className="col-span-7">
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold text-slate-700 flex items-center gap-1">
                      <Hash size={12} className="text-[#3138A0]" />
                      <span>Rechnungs-Nr.</span>
                    </label>
                    {effectiveInvoiceNumber !== autoNextInvoice.formatted &&
                      !isEditingExistingInvoice && (
                        <button
                          type="button"
                          onClick={() => {
                            setInvoiceNumberStr(autoNextInvoice.formatted);
                            setInvoiceNumManuallyChanged(false);
                          }}
                          className="text-[10px] font-semibold text-[#3138A0] flex items-center gap-0.5 hover:underline"
                        >
                          <RotateCcw size={10} />
                          <span>Auto ({autoNextInvoice.formatted})</span>
                        </button>
                      )}
                  </div>

                  <div className="flex items-center h-11 bg-slate-50 border border-slate-200 rounded-xl overflow-hidden focus-within:bg-white focus-within:border-[#3138A0]">
                    <button
                      type="button"
                      onClick={() => stepInvoiceNumber(-1)}
                      aria-label="Vorherige Rechnungsnummer"
                      className="w-9 h-full flex items-center justify-center text-slate-600 hover:bg-slate-200/70 active:bg-slate-200 transition-colors shrink-0 border-r border-slate-200/80"
                    >
                      <Minus size={15} />
                    </button>
                    <input
                      type="text"
                      value={invoiceNumberStr}
                      onChange={(e) => {
                        setInvoiceNumberStr(e.target.value);
                        setInvoiceNumManuallyChanged(true);
                      }}
                      placeholder={autoNextInvoice.formatted}
                      className="min-w-0 flex-1 h-full px-1.5 bg-transparent text-center font-bold text-xs text-slate-900 outline-hidden"
                    />
                    <button
                      type="button"
                      onClick={() => stepInvoiceNumber(1)}
                      aria-label="Nächste Rechnungsnummer"
                      className="w-9 h-full flex items-center justify-center text-[#3138A0] hover:bg-indigo-50 active:bg-indigo-100 transition-colors shrink-0 border-l border-slate-200/80"
                    >
                      <Plus size={15} />
                    </button>
                  </div>

                  {isDuplicateInvoiceNumber && (
                    <p className="mt-1 text-[10px] font-semibold text-amber-700 flex items-center gap-1">
                      <AlertTriangle size={11} className="shrink-0" />
                      <span>Nummer bereits vergeben</span>
                    </p>
                  )}
                </div>

                <div className="col-span-5">
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold text-slate-700">Rechnungsdatum</label>
                    {issueDate !== todayIso && (
                      <button
                        type="button"
                        onClick={() => handleIssueDateChange(todayIso)}
                        className="text-[10px] font-semibold text-[#3138A0] hover:underline"
                      >
                        Heute
                      </button>
                    )}
                  </div>
                  <input
                    type="date"
                    value={issueDate}
                    onChange={(e) => handleIssueDateChange(e.target.value)}
                    className="w-full h-11 px-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-[#3138A0] outline-hidden text-xs text-slate-900 font-semibold"
                  />
                </div>
              </div>

              {/* Zahlungsziel / Zahlungsart (inkl. Skonto, Bar, Überwiesen) */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold text-slate-700">
                    Zahlungsziel & Zahlungsart
                  </label>
                  <span className="text-[10px] font-medium text-slate-500">
                    {isPaidInCash
                      ? 'Direkt als bezahlt verbucht'
                      : `Fällig am ${formatDateDE(dueIso)}`}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {PAYMENT_TERMS_TEMPLATES.map((opt) => {
                    const active = paymentChoice === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => handleSelectPaymentChoice(opt.key)}
                        className={`h-8.5 px-1.5 rounded-xl border text-[10.5px] font-semibold truncate transition-all active:scale-97 ${
                          active
                            ? 'bg-[#3138A0] border-[#3138A0] text-white shadow-2xs'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Leistungszeitraum per Schnellwahl-Chips + Feld */}
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Leistungszeitraum</label>
                <div className="flex flex-wrap gap-1.5 mb-1.5">
                  {[
                    {
                      key: 'auto',
                      label: `Aus Arbeiten (${autoServicePeriod})`,
                      val: '',
                      isActive:
                        customServicePeriod.trim() === '' ||
                        customServicePeriod.trim() === autoServicePeriod
                    },
                    {
                      key: 'issue',
                      label: `Tag (${issueDateFormatted})`,
                      val: issueDateFormatted,
                      isActive: customServicePeriod.trim() === issueDateFormatted
                    },
                    {
                      key: 'curMonth',
                      label: currentMonthLabel,
                      val: currentMonthLabel,
                      isActive: customServicePeriod.trim() === currentMonthLabel
                    },
                    {
                      key: 'prevMonth',
                      label: prevMonthLabel,
                      val: prevMonthLabel,
                      isActive: customServicePeriod.trim() === prevMonthLabel
                    }
                  ].map((chip) => (
                    <button
                      key={chip.key}
                      type="button"
                      onClick={() => setCustomServicePeriod(chip.val)}
                      className={`px-2.5 h-7 rounded-lg border text-[11px] font-semibold transition-colors ${
                        chip.isActive
                          ? 'bg-indigo-50 border-[#3138A0] text-[#3138A0]'
                          : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={customServicePeriod}
                  onChange={(e) => setCustomServicePeriod(e.target.value)}
                  placeholder={autoServicePeriod}
                  className="w-full h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-[#3138A0] outline-hidden text-xs text-slate-900 font-medium"
                />
              </div>

              {/* BAUKASTEN 1: TEXTBAUSTEINE (BETREFF, EINLEITUNG, ZAHLUNGSTEXT, SCHLUSSTEXT, STEUERHINWEIS) */}
              <div ref={textSectionRef}>
                <CollapsibleCard
                  title="Textbausteine & Rechnungstexte"
                  subtitle="Fertige & eigene Bausteine für Betreff, Einleitung & Fußtext"
                  icon={<Edit3 size={15} />}
                  iconBgClassName="bg-indigo-50 text-[#3138A0] border-indigo-100"
                  open={textOptionsOpen}
                  onToggle={() => setTextOptionsOpen((p) => !p)}
                >
                  <div className="space-y-3.5 text-xs">
                    {/* Platzhalter-Leiste */}
                    <div className="p-2 bg-indigo-50/60 border border-indigo-100 rounded-xl">
                      <span className="text-[10px] font-bold text-[#3138A0] flex items-center gap-1 mb-1">
                        <Sparkles size={11} />
                        <span>Automatische Platzhalter (werden auf der Rechnung eingesetzt):</span>
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {[
                          { tag: '{RECHNUNGSNUMMER}', label: 'Rechnungs-Nr.' },
                          { tag: '{ZEITRAUM}', label: 'Zeitraum' },
                          { tag: '{MONAT}', label: 'Monat' },
                          { tag: '{KUNDENNAME}', label: 'Kundenname' },
                          { tag: '{FAELLIGKEIT}', label: 'Fälligkeit' },
                          { tag: '{GESAMTBETRAG}', label: 'Gesamt €' }
                        ].map((ph) => (
                          <button
                            key={ph.tag}
                            type="button"
                            onClick={() =>
                              setCustomIntroText((prev) => `${prev.trimEnd()} ${ph.tag}`)
                            }
                            className="px-1.5 py-0.5 rounded bg-white border border-indigo-200 text-[9.5px] font-mono font-semibold text-[#3138A0] hover:bg-indigo-100"
                            title={`${ph.tag} in Einleitungstext einfügen`}
                          >
                            +{ph.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* 1. Betreff-Textbausteine */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-bold text-slate-700">
                          Betreffzeile / Überschrift
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            setSavingSnippetCategory((prev) =>
                              prev === 'subject' ? null : 'subject'
                            )
                          }
                          className="text-[10px] font-bold text-[#3138A0] flex items-center gap-0.5 hover:underline"
                        >
                          <BookmarkPlus size={11} />
                          <span>Als Baustein merken</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {SUBJECT_TEMPLATES.map((tpl) => {
                          const resolved = resolvePlaceholders(tpl.template);
                          const active =
                            customSubjectText === tpl.template || customSubjectText === resolved;
                          return (
                            <button
                              key={tpl.key}
                              type="button"
                              onClick={() => setCustomSubjectText(resolved)}
                              className={`px-2 py-1 rounded-lg border text-[10px] font-semibold transition-colors ${
                                active
                                  ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {tpl.label}
                            </button>
                          );
                        })}
                        {savedSnippets
                          .filter((s) => s.category === 'subject')
                          .map((snip) => (
                            <div key={snip.id} className="inline-flex items-center">
                              <button
                                type="button"
                                onClick={() => setCustomSubjectText(resolvePlaceholders(snip.text))}
                                className="px-2 py-1 rounded-l-lg border border-indigo-200 bg-indigo-50 text-[#3138A0] text-[10px] font-bold"
                              >
                                ★ {snip.label}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCustomSnippet(snip.id)}
                                className="px-1.5 py-1 rounded-r-lg border border-l-0 border-indigo-200 bg-indigo-50 text-red-600 text-[10px] font-bold"
                                title="Eigenen Baustein löschen"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                      </div>

                      {savingSnippetCategory === 'subject' && (
                        <div className="flex items-center gap-1.5 p-2 bg-indigo-50 rounded-xl border border-indigo-200">
                          <input
                            type="text"
                            value={newSnippetLabel}
                            onChange={(e) => setNewSnippetLabel(e.target.value)}
                            placeholder="Name des Betreff-Bausteins..."
                            className="flex-1 h-8 px-2.5 bg-white border border-slate-200 rounded-lg text-xs"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              handleSaveCustomSnippet(
                                'subject',
                                customSubjectText || defaultSubjectPlaceholder
                              )
                            }
                            className="px-2.5 h-8 bg-[#3138A0] text-white rounded-lg text-[11px] font-bold"
                          >
                            Speichern
                          </button>
                        </div>
                      )}

                      <input
                        type="text"
                        value={customSubjectText}
                        onChange={(e) => setCustomSubjectText(e.target.value)}
                        placeholder={defaultSubjectPlaceholder}
                        className="w-full h-10 px-3 bg-white border border-slate-200 rounded-xl focus:border-[#3138A0] outline-hidden text-xs font-bold text-slate-900"
                      />
                    </div>

                    {/* 2. Einleitungstext / Anschreiben-Textbausteine */}
                    <div className="space-y-1.5 pt-2 border-t border-slate-200/70">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-bold text-slate-700">
                          Einleitungstext / Anschreiben
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            setSavingSnippetCategory((prev) => (prev === 'intro' ? null : 'intro'))
                          }
                          className="text-[10px] font-bold text-[#3138A0] flex items-center gap-0.5 hover:underline"
                        >
                          <BookmarkPlus size={11} />
                          <span>Als Baustein merken</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {INTRO_TEMPLATES.map((tpl) => {
                          const active = activeIntroTemplate === tpl.key;
                          return (
                            <button
                              key={tpl.key}
                              type="button"
                              onClick={() => {
                                setActiveIntroTemplate(tpl.key);
                                const currentSalutation =
                                  currentIntroFirstLine || detectedSalutation.salutationLine;
                                setCustomIntroText(
                                  replaceIntroSalutation(
                                    resolvePlaceholders(tpl.text),
                                    currentSalutation
                                  )
                                );
                              }}
                              className={`px-2 py-1 rounded-lg border text-[10px] font-semibold transition-colors ${
                                active
                                  ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {tpl.label}
                            </button>
                          );
                        })}
                        {savedSnippets
                          .filter((s) => s.category === 'intro')
                          .map((snip) => (
                            <div key={snip.id} className="inline-flex items-center">
                              <button
                                type="button"
                                onClick={() => {
                                  const currentSalutation =
                                    currentIntroFirstLine || detectedSalutation.salutationLine;
                                  setCustomIntroText(
                                    replaceIntroSalutation(
                                      resolvePlaceholders(snip.text),
                                      currentSalutation
                                    )
                                  );
                                }}
                                className="px-2 py-1 rounded-l-lg border border-indigo-200 bg-indigo-50 text-[#3138A0] text-[10px] font-bold"
                              >
                                ★ {snip.label}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCustomSnippet(snip.id)}
                                className="px-1.5 py-1 rounded-r-lg border border-l-0 border-indigo-200 bg-indigo-50 text-red-600 text-[10px] font-bold"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                      </div>

                      {savingSnippetCategory === 'intro' && (
                        <div className="flex items-center gap-1.5 p-2 bg-indigo-50 rounded-xl border border-indigo-200">
                          <input
                            type="text"
                            value={newSnippetLabel}
                            onChange={(e) => setNewSnippetLabel(e.target.value)}
                            placeholder="Name des Einleitungs-Bausteins..."
                            className="flex-1 h-8 px-2.5 bg-white border border-slate-200 rounded-lg text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveCustomSnippet('intro', customIntroText)}
                            className="px-2.5 h-8 bg-[#3138A0] text-white rounded-lg text-[11px] font-bold"
                          >
                            Speichern
                          </button>
                        </div>
                      )}

                      <textarea
                        rows={3}
                        value={customIntroText}
                        onChange={(e) => setCustomIntroText(e.target.value)}
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl focus:border-[#3138A0] outline-hidden text-xs text-slate-900 leading-relaxed resize-none"
                      />
                    </div>

                    {/* 3. Zahlungsbedingungen-Textbausteine */}
                    <div className="space-y-1.5 pt-2 border-t border-slate-200/70">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-bold text-slate-700">
                          Zahlungsbedingungen (Fußtext Zeile 1)
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            setSavingSnippetCategory((prev) =>
                              prev === 'payment' ? null : 'payment'
                            )
                          }
                          className="text-[10px] font-bold text-[#3138A0] flex items-center gap-0.5 hover:underline"
                        >
                          <BookmarkPlus size={11} />
                          <span>Als Baustein merken</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {PAYMENT_TERMS_TEMPLATES.map((tpl) => {
                          const active = effectivePaymentTermsText === tpl.text;
                          return (
                            <button
                              key={tpl.key}
                              type="button"
                              onClick={() => handleSelectPaymentChoice(tpl.key)}
                              className={`px-2 py-1 rounded-lg border text-[10px] font-semibold transition-colors ${
                                active
                                  ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {tpl.label}
                            </button>
                          );
                        })}
                        {savedSnippets
                          .filter((s) => s.category === 'payment')
                          .map((snip) => (
                            <div key={snip.id} className="inline-flex items-center">
                              <button
                                type="button"
                                onClick={() =>
                                  setCustomPaymentTermsText(resolvePlaceholders(snip.text))
                                }
                                className="px-2 py-1 rounded-l-lg border border-indigo-200 bg-indigo-50 text-[#3138A0] text-[10px] font-bold"
                              >
                                ★ {snip.label}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCustomSnippet(snip.id)}
                                className="px-1.5 py-1 rounded-r-lg border border-l-0 border-indigo-200 bg-indigo-50 text-red-600 text-[10px] font-bold"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                      </div>

                      {savingSnippetCategory === 'payment' && (
                        <div className="flex items-center gap-1.5 p-2 bg-indigo-50 rounded-xl border border-indigo-200">
                          <input
                            type="text"
                            value={newSnippetLabel}
                            onChange={(e) => setNewSnippetLabel(e.target.value)}
                            placeholder="Name der Zahlungsbedingung..."
                            className="flex-1 h-8 px-2.5 bg-white border border-slate-200 rounded-lg text-xs"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              handleSaveCustomSnippet('payment', effectivePaymentTermsText)
                            }
                            className="px-2.5 h-8 bg-[#3138A0] text-white rounded-lg text-[11px] font-bold"
                          >
                            Speichern
                          </button>
                        </div>
                      )}

                      <input
                        type="text"
                        value={customPaymentTermsText}
                        onChange={(e) => setCustomPaymentTermsText(e.target.value)}
                        placeholder={autoPaymentTermsClause}
                        className="w-full h-10 px-3 bg-white border border-slate-200 rounded-xl focus:border-[#3138A0] outline-hidden text-xs text-slate-900"
                      />
                    </div>

                    {/* 4. Schlusstext / Überweisungshinweis-Textbausteine */}
                    <div className="space-y-1.5 pt-2 border-t border-slate-200/70">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-bold text-slate-700">
                          Schlusstext / Überweisungshinweis
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            setSavingSnippetCategory((prev) =>
                              prev === 'closing' ? null : 'closing'
                            )
                          }
                          className="text-[10px] font-bold text-[#3138A0] flex items-center gap-0.5 hover:underline"
                        >
                          <BookmarkPlus size={11} />
                          <span>Als Baustein merken</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {CLOSING_TEMPLATES.map((tpl) => {
                          const resolved = resolvePlaceholders(tpl.text);
                          const active =
                            customClosingText === tpl.text || customClosingText === resolved;
                          return (
                            <button
                              key={tpl.key}
                              type="button"
                              onClick={() => setCustomClosingText(resolved)}
                              className={`px-2 py-1 rounded-lg border text-[10px] font-semibold transition-colors ${
                                active
                                  ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {tpl.label}
                            </button>
                          );
                        })}
                        {savedSnippets
                          .filter((s) => s.category === 'closing')
                          .map((snip) => (
                            <div key={snip.id} className="inline-flex items-center">
                              <button
                                type="button"
                                onClick={() =>
                                  setCustomClosingText(resolvePlaceholders(snip.text))
                                }
                                className="px-2 py-1 rounded-l-lg border border-indigo-200 bg-indigo-50 text-[#3138A0] text-[10px] font-bold"
                              >
                                ★ {snip.label}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCustomSnippet(snip.id)}
                                className="px-1.5 py-1 rounded-r-lg border border-l-0 border-indigo-200 bg-indigo-50 text-red-600 text-[10px] font-bold"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                      </div>

                      {savingSnippetCategory === 'closing' && (
                        <div className="flex items-center gap-1.5 p-2 bg-indigo-50 rounded-xl border border-indigo-200">
                          <input
                            type="text"
                            value={newSnippetLabel}
                            onChange={(e) => setNewSnippetLabel(e.target.value)}
                            placeholder="Name des Schlusstext-Bausteins..."
                            className="flex-1 h-8 px-2.5 bg-white border border-slate-200 rounded-lg text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveCustomSnippet('closing', customClosingText)}
                            className="px-2.5 h-8 bg-[#3138A0] text-white rounded-lg text-[11px] font-bold"
                          >
                            Speichern
                          </button>
                        </div>
                      )}

                      <textarea
                        rows={2}
                        value={customClosingText === 'KEINE' ? '' : customClosingText}
                        onChange={(e) => setCustomClosingText(e.target.value)}
                        placeholder={
                          customClosingText === 'KEINE'
                            ? '(Schlusstext ausgeblendet)'
                            : `Bitte überweisen Sie den Rechnungsbetrag unter Angabe der Rechnungsnummer auf das unten angegebene Konto. Der Rechnungsbetrag ist bis zum ${formatDateDE(dueIso)} fällig.`
                        }
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-xl focus:border-[#3138A0] outline-hidden text-xs text-slate-900 resize-none"
                      />
                    </div>
                  </div>
                </CollapsibleCard>
              </div>

              {/* BAUKASTEN 2: RECHNUNGSPOSITIONEN & POSITIONS-TEXTBAUSTEINE (SEVDESK-STIL) */}
              <div ref={positionsSectionRef}>
                <CollapsibleCard
                  title="Positionen-Baukasten & Leistungsbausteine"
                  subtitle={`${draftLineItems.length} ${
                    draftLineItems.length === 1 ? 'Position' : 'Positionen'
                  } · Textbausteine, Einheiten & Reihenfolge`}
                  icon={<FileText size={15} />}
                  iconBgClassName="bg-slate-100 text-slate-700 border-slate-200"
                  open={positionsEditorOpen}
                  onToggle={() => setPositionsEditorOpen((p) => !p)}
                >
                  <div className="space-y-3 text-xs">
                    {/* Schnell-Einfügen: Fertige Positions-Textbausteine */}
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                      <span className="text-[11px] font-bold text-slate-700 block">
                        + Position aus Textbaustein hinzufügen (1-Tipp):
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {POSITION_TEMPLATES.map((pt) => (
                          <button
                            key={pt.key}
                            type="button"
                            onClick={() => handleAddFreeLineItem(pt)}
                            className="px-2 py-1 rounded-lg bg-white border border-slate-200 hover:border-[#3138A0] hover:bg-indigo-50/40 text-[10px] font-semibold text-slate-700 transition-colors"
                          >
                            + {pt.label}
                          </button>
                        ))}
                        {savedSnippets
                          .filter((s) => s.category === 'position')
                          .map((snip) => (
                            <div key={snip.id} className="inline-flex items-center">
                              <button
                                type="button"
                                onClick={() =>
                                  handleAddFreeLineItem({
                                    description: snip.text,
                                    unit: snip.unit || 'Psch',
                                    defaultQty: 1,
                                    defaultPrice: snip.unitPrice ?? 50
                                  })
                                }
                                className="px-2 py-1 rounded-l-lg border border-indigo-200 bg-indigo-50 text-[#3138A0] text-[10px] font-bold"
                              >
                                + ★ {snip.label}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCustomSnippet(snip.id)}
                                className="px-1.5 py-1 rounded-r-lg border border-l-0 border-indigo-200 bg-indigo-50 text-red-600 text-[10px] font-bold"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                      </div>
                    </div>

                    {/* Liste aller Positionen auf der Rechnung */}
                    {baseLineItems.map((item, idx) => {
                      const calc = getPositionCalcState(item);
                      return (
                        <div
                          key={item.id}
                          className="p-2.5 bg-white border border-slate-200 rounded-xl space-y-2 shadow-2xs"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-[10px] font-bold text-[#3138A0] uppercase">
                              Pos. {idx + 1}
                            </span>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveLineItem(item.id, -1)}
                                className="w-6 h-6 rounded-md bg-slate-50 border border-slate-200 disabled:opacity-35 flex items-center justify-center text-slate-600 hover:bg-slate-100"
                                title="Position nach oben"
                              >
                                <ArrowUp size={11} />
                              </button>
                              <button
                                type="button"
                                disabled={idx === baseLineItems.length - 1}
                                onClick={() => handleMoveLineItem(item.id, 1)}
                                className="w-6 h-6 rounded-md bg-slate-50 border border-slate-200 disabled:opacity-35 flex items-center justify-center text-slate-600 hover:bg-slate-100"
                                title="Position nach unten"
                              >
                                <ArrowDown size={11} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDuplicateLineItem(item)}
                                className="w-6 h-6 rounded-md bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100"
                                title="Position duplizieren"
                              >
                                <Copy size={11} />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleSaveCustomSnippet('position', item.description, {
                                    unit: calc.unit,
                                    unitPrice: parseSignedDecimalInput(calc.unitPrice)
                                  })
                                }
                                className="px-1.5 h-6 rounded-md bg-indigo-50 border border-indigo-200 flex items-center gap-0.5 text-[9.5px] font-bold text-[#3138A0]"
                                title="Diese Position als eigenen Baustein speichern"
                              >
                                <BookmarkPlus size={10} />
                                <span>Merken</span>
                              </button>
                              {baseLineItems.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveLineItem(item.id)}
                                  className="w-6 h-6 rounded-md bg-red-50 border border-red-200 flex items-center justify-center text-[#B42318]"
                                  title="Position aus Rechnung entfernen"
                                >
                                  <Trash2 size={11} />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Positionstext + 1-Tipp Textbaustein-Auswahl */}
                          <textarea
                            rows={2}
                            value={item.description}
                            onChange={(e) =>
                              handleUpdateLineItemOverride(item.id, {
                                description: e.target.value
                              })
                            }
                            placeholder="Beschreibung auf Rechnung..."
                            className="w-full p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-900 outline-hidden focus:bg-white focus:border-[#3138A0] resize-none"
                          />

                          {/* Einheit-Schnellwahl Chips */}
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className="text-[10px] text-slate-400 mr-0.5">Einheit:</span>
                            {UNIT_PRESETS.map((u) => {
                              const activeUnit = calc.unit === u;
                              return (
                                <button
                                  key={u}
                                  type="button"
                                  onClick={() =>
                                    handlePositionQtyOrPriceCalc(
                                      item,
                                      calc.qty,
                                      u,
                                      calc.unitPrice
                                    )
                                  }
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-colors ${
                                    activeUnit
                                      ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                      : 'bg-slate-50 border-slate-200 text-slate-600'
                                  }`}
                                >
                                  {u}
                                </button>
                              );
                            })}
                          </div>

                          {/* Menge × Einzelpreis = Gesamt (€) UND Freitext-Label */}
                          <div className="grid grid-cols-12 gap-1.5">
                            <div className="col-span-3">
                              <label className="text-[10px] text-slate-500 block">
                                Menge ({calc.unit})
                              </label>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={calc.qty}
                                onChange={(e) =>
                                  handlePositionQtyOrPriceCalc(
                                    item,
                                    e.target.value,
                                    calc.unit,
                                    calc.unitPrice
                                  )
                                }
                                className="w-full h-8 px-2 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-900"
                              />
                            </div>
                            <div className="col-span-4">
                              <label className="text-[10px] text-slate-500 block">
                                Einzelpreis (€)
                              </label>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={calc.unitPrice}
                                onChange={(e) =>
                                  handlePositionQtyOrPriceCalc(
                                    item,
                                    calc.qty,
                                    calc.unit,
                                    e.target.value
                                  )
                                }
                                className="w-full h-8 px-2 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-900"
                              />
                            </div>
                            <div className="col-span-5">
                              <label className="text-[10px] text-slate-500 block">
                                Gesamt (€)
                              </label>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={String(item.amount).replace('.', ',')}
                                onChange={(e) => {
                                  const parsed = parseSignedDecimalInput(e.target.value);
                                  handleUpdateLineItemOverride(item.id, {
                                    amount: parsed
                                  });
                                }}
                                className="w-full h-8 px-2 bg-slate-50 border border-indigo-200 rounded-lg text-[11px] font-bold text-[#B4470B]"
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleAddFreeLineItem()}
                        className="h-9 rounded-xl border border-dashed border-[#3138A0] bg-indigo-50/50 hover:bg-indigo-50 text-[#3138A0] font-bold text-xs flex items-center justify-center gap-1 transition-colors"
                      >
                        <Plus size={14} />
                        <span>Freie Position</span>
                      </button>
                      {hiddenBaseItemIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setHiddenBaseItemIds([])}
                          className="h-9 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold text-xs flex items-center justify-center gap-1 transition-colors"
                        >
                          <RotateCcw size={13} />
                          <span>Alle einblenden</span>
                        </button>
                      )}
                    </div>
                  </div>
                </CollapsibleCard>
              </div>

              {/* BAUKASTEN 3: ANFAHRT, PAUSCHALEN & RABATT (% ODER €) */}
              <CollapsibleCard
                title="Anfahrt, Pauschalen & Rabatt"
                subtitle={
                  activeExtraCount > 0
                    ? `${activeExtraCount} aktiv (${extraDeltaSum >= 0 ? '+' : ''}${formatEuro(extraDeltaSum)})`
                    : 'Anfahrtspauschale, Entsorgung, Kleinmaterial oder Nachlass'
                }
                icon={<Car size={15} />}
                iconBgClassName="bg-indigo-50 text-[#3138A0] border-indigo-100"
                open={extrasOpen}
                onToggle={() => setExtrasOpen((p) => !p)}
              >
                <div className="space-y-3 text-xs">
                  {/* Anfahrtspauschale Schnellwahl */}
                  <div>
                    <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                      Anfahrtspauschale (1-Tipp)
                    </label>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[0, 15, 25, 35].map((euro) => {
                        const active = flatTravelEuro === euro;
                        return (
                          <button
                            key={euro}
                            type="button"
                            onClick={() => setFlatTravelEuro(euro)}
                            className={`h-8.5 rounded-xl border text-[11px] font-semibold transition-colors ${
                              active
                                ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {euro === 0 ? 'Keine' : `${euro} €`}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Schnell-Pauschalen: Grünschnitt & Kleinmaterial */}
                  <div className="space-y-2 pt-1 border-t border-slate-200/80">
                    <label className="text-[11px] font-semibold text-slate-700 block">
                      Häufige Pauschalen
                    </label>

                    <div className="p-2 rounded-xl border border-slate-200 bg-white space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setDisposalEnabled((p) => !p)}
                          className="flex items-center gap-2 text-left min-w-0 flex-1"
                        >
                          <span
                            className={`w-4.5 h-4.5 rounded-md flex items-center justify-center border shrink-0 ${
                              disposalEnabled
                                ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                : 'bg-white border-slate-300'
                            }`}
                          >
                            {disposalEnabled && <Check size={12} strokeWidth={3} />}
                          </span>
                          <span className="font-semibold text-slate-800 text-xs truncate">
                            Grünschnitt-Entsorgung
                          </span>
                        </button>
                        <div className="flex items-center gap-1">
                          {['15', '25', '45'].map((val) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => {
                                setDisposalEuroStr(val);
                                setDisposalEnabled(true);
                              }}
                              className={`px-2 h-7 rounded-lg text-[10px] font-bold border transition-colors ${
                                disposalEnabled && disposalEuroStr === val
                                  ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                  : 'bg-slate-50 border-slate-200 text-slate-700'
                              }`}
                            >
                              {val} €
                            </button>
                          ))}
                          <input
                            type="text"
                            inputMode="decimal"
                            value={disposalEuroStr}
                            onChange={(e) => {
                              setDisposalEuroStr(e.target.value);
                              setDisposalEnabled(true);
                            }}
                            aria-label="Betrag Grünschnitt-Entsorgung"
                            className="w-14 h-7 px-1.5 bg-slate-50 border border-slate-200 rounded-lg text-right text-[11px] font-bold text-slate-900"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="p-2 rounded-xl border border-slate-200 bg-white space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSmallMatEnabled((p) => !p)}
                          className="flex items-center gap-2 text-left min-w-0 flex-1"
                        >
                          <span
                            className={`w-4.5 h-4.5 rounded-md flex items-center justify-center border shrink-0 ${
                              smallMatEnabled
                                ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                : 'bg-white border-slate-300'
                            }`}
                          >
                            {smallMatEnabled && <Check size={12} strokeWidth={3} />}
                          </span>
                          <span className="font-semibold text-slate-800 text-xs truncate">
                            Kleinmaterial-Pauschale
                          </span>
                        </button>
                        <div className="flex items-center gap-1">
                          {['10', '15', '30'].map((val) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => {
                                setSmallMatEuroStr(val);
                                setSmallMatEnabled(true);
                              }}
                              className={`px-2 h-7 rounded-lg text-[10px] font-bold border transition-colors ${
                                smallMatEnabled && smallMatEuroStr === val
                                  ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                  : 'bg-slate-50 border-slate-200 text-slate-700'
                              }`}
                            >
                              {val} €
                            </button>
                          ))}
                          <input
                            type="text"
                            inputMode="decimal"
                            value={smallMatEuroStr}
                            onChange={(e) => {
                              setSmallMatEuroStr(e.target.value);
                              setSmallMatEnabled(true);
                            }}
                            aria-label="Betrag Kleinmaterial"
                            className="w-14 h-7 px-1.5 bg-slate-50 border border-slate-200 rounded-lg text-right text-[11px] font-bold text-slate-900"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Flexibler Nachlass / Rabatt (% oder €) */}
                  <div className="pt-2 border-t border-slate-200/80 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-semibold text-slate-700">
                        Nachlass / Rabatt
                      </label>
                      <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                        <button
                          type="button"
                          onClick={() => setDiscountMode('percent')}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            discountMode === 'percent'
                              ? 'bg-white text-[#3138A0] shadow-2xs'
                              : 'text-slate-600'
                          }`}
                        >
                          Prozent (%)
                        </button>
                        <button
                          type="button"
                          onClick={() => setDiscountMode('euro')}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            discountMode === 'euro'
                              ? 'bg-white text-[#3138A0] shadow-2xs'
                              : 'text-slate-600'
                          }`}
                        >
                          Betrag (€)
                        </button>
                      </div>
                    </div>

                    {discountMode === 'percent' ? (
                      <div className="grid grid-cols-5 gap-1.5">
                        {[0, 3, 5, 10, 15].map((pct) => {
                          const active = discountPercent === pct;
                          return (
                            <button
                              key={pct}
                              type="button"
                              onClick={() => setDiscountPercent(pct)}
                              className={`h-8.5 rounded-xl border text-[11px] font-semibold transition-colors ${
                                active
                                  ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {pct === 0 ? 'Kein' : `−${pct} %`}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="grid grid-cols-12 gap-2">
                        <div className="col-span-5">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={discountEuroStr}
                            onChange={(e) => setDiscountEuroStr(e.target.value)}
                            placeholder="Rabatt in € (z.B. 20)"
                            className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-[#B4470B]"
                          />
                        </div>
                        <div className="col-span-7">
                          <input
                            type="text"
                            value={discountLabelStr}
                            onChange={(e) => setDiscountLabelStr(e.target.value)}
                            placeholder="Text auf Rechnung (z.B. Sondernachlass)"
                            className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-900"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Detaillierte Anfahrtszeit / Kilometer */}
                  <div className="pt-1 border-t border-slate-200/80 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                          Anfahrtszeit (Std)
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={travelHoursStr}
                          onChange={(e) => setTravelHoursStr(e.target.value)}
                          placeholder="z.B. 0,5"
                          className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                          Satz Anfahrt (EUR/Std)
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={travelRateStr}
                          onChange={(e) => setTravelRateStr(e.target.value)}
                          placeholder="50,00"
                          className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                          Fahrtkosten (km)
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={travelKmStr}
                          onChange={(e) => setTravelKmStr(e.target.value)}
                          placeholder="z.B. 35"
                          className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                          Kilometersatz (EUR/km)
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={travelKmRateStr}
                          onChange={(e) => setTravelKmRateStr(e.target.value)}
                          placeholder="0,60"
                          className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </CollapsibleCard>

              {/* BAUKASTEN 4: SPEZIALFÄLLE & ALLE BELEGOPTIONEN FREI GESTALTBAR */}
              <div ref={specialSectionRef}>
                <CollapsibleCard
                  title="Spezialfälle: Empfänger, Belegkopf & Steuer"
                  subtitle="Adresse, z.Hd./Objekt, Referenz-Nr., Fälligkeit & Steuerhinweis frei anpassen"
                  icon={<Sliders size={15} />}
                  iconBgClassName="bg-amber-50 text-[#B4470B] border-amber-100"
                  open={specialOptionsOpen}
                  onToggle={() => setSpecialOptionsOpen((p) => !p)}
                >
                  <div className="space-y-3 text-xs">
                    {/* Empfängername & Adressfenster nur für diese Rechnung überschreiben */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-slate-700">
                          Empfänger & Anschrift auf Beleg (für Spezialfälle)
                        </span>
                        <button
                          type="button"
                          onClick={() => syncRecipientFieldsFromCustomer(selectedCustomerId)}
                          className="text-[10px] font-bold text-[#3138A0] hover:underline"
                        >
                          Aus Kundenstamm laden
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2">
                        <div>
                          <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                            Empfängername / Firma auf Rechnung
                          </label>
                          <input
                            type="text"
                            value={customRecipientName}
                            onChange={(e) => setCustomRecipientName(e.target.value)}
                            placeholder={selectedCustomer?.name || 'Name / Firma'}
                            className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                            Adress-Zusatzzeile (z.B. z.Hd., Hausverwaltung, Objektname)
                          </label>
                          <input
                            type="text"
                            value={customRecipientAddition}
                            onChange={(e) => setCustomRecipientAddition(e.target.value)}
                            placeholder="z.B. z.Hd. Herrn Mag. Huber / Objekt Hauptplatz 4"
                            className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-12 gap-2">
                        <div className="col-span-6">
                          <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                            Straße & Haus-Nr.
                          </label>
                          <input
                            type="text"
                            value={customRecipientStreet}
                            onChange={(e) => setCustomRecipientStreet(e.target.value)}
                            placeholder="Straße..."
                            className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900"
                          />
                        </div>
                        <div className="col-span-2">
                          <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                            PLZ
                          </label>
                          <input
                            type="text"
                            value={customRecipientZip}
                            onChange={(e) => setCustomRecipientZip(e.target.value)}
                            placeholder="9560"
                            className="w-full h-9 px-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-900"
                          />
                        </div>
                        <div className="col-span-4">
                          <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                            Ort
                          </label>
                          <input
                            type="text"
                            value={customRecipientCity}
                            onChange={(e) => setCustomRecipientCity(e.target.value)}
                            placeholder="Feldkirchen"
                            className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Referenz / Projekt / Bestell-Nr., Ansprechpartner, Land & Exaktes Fälligkeitsdatum */}
                    <div className="pt-2 border-t border-slate-200/70 grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                          Referenz / Objekt / Bestell-Nr.
                        </label>
                        <input
                          type="text"
                          value={customReferenceText}
                          onChange={(e) => setCustomReferenceText(e.target.value)}
                          placeholder="z.B. Auftrag #42 / Objekt Süd"
                          className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                          Exaktes Fälligkeitsdatum
                        </label>
                        <div className="relative">
                          <input
                            type="date"
                            value={dueIso}
                            onChange={(e) => setCustomDueDateIso(e.target.value)}
                            className="w-full h-9 px-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                          Ihr Ansprechpartner
                        </label>
                        <input
                          type="text"
                          value={customContactPerson}
                          onChange={(e) => setCustomContactPerson(e.target.value)}
                          placeholder={ISSUER_CONTACT_PERSON}
                          className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-semibold text-slate-500 block mb-0.5">
                          Land im Adressfeld
                        </label>
                        <input
                          type="text"
                          value={customRecipientCountry}
                          onChange={(e) => setCustomRecipientCountry(e.target.value)}
                          placeholder="Österreich"
                          className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900"
                        />
                      </div>
                    </div>

                    {/* Steuerhinweis-Textbaustein (§ 6 UStG, Reverse Charge § 19 UStG, oder Frei) */}
                    <div className="pt-2 border-t border-slate-200/70 space-y-1.5">
                      <label className="text-[11px] font-bold text-slate-700 block">
                        Steuerhinweis im Summenblock
                      </label>
                      <div className="flex flex-wrap gap-1">
                        {TAX_NOTE_TEMPLATES.map((tpl) => {
                          const active = customTaxNoteText === tpl.text;
                          return (
                            <button
                              key={tpl.key}
                              type="button"
                              onClick={() => setCustomTaxNoteText(tpl.text)}
                              className={`px-2 py-1 rounded-lg border text-[10px] font-semibold transition-colors ${
                                active
                                  ? 'bg-[#3138A0] border-[#3138A0] text-white'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {tpl.label}
                            </button>
                          );
                        })}
                      </div>
                      {customTaxNoteText !== 'KEINE' && (
                        <input
                          type="text"
                          value={customTaxNoteText}
                          onChange={(e) => setCustomTaxNoteText(e.target.value)}
                          placeholder={TAX_EXEMPTION_CLAUSE}
                          className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900"
                        />
                      )}
                    </div>

                    {/* Grußformel & Unterzeichner */}
                    <div className="pt-2 border-t border-slate-200/70 space-y-1">
                      <label className="text-[11px] font-bold text-slate-700 block">
                        Grußformel & Unterzeichner
                      </label>
                      <textarea
                        rows={2}
                        value={customFooterGreetingText}
                        onChange={(e) => setCustomFooterGreetingText(e.target.value)}
                        className="w-full p-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 resize-none"
                      />
                    </div>
                  </div>
                </CollapsibleCard>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        {!showPdfPreview && (
          <div className="pt-3 border-t border-slate-100 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowPdfPreview(true)}
              disabled={!canIssue}
              className="px-3 h-12 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 transition-all shrink-0"
            >
              <FileText size={15} className="text-[#3138A0]" />
              <span>Vorschau</span>
            </button>
            <button
              type="button"
              onClick={() => handleCreateOrSaveInvoice(false)}
              disabled={!canIssue}
              className="px-3 h-12 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-50 text-slate-800 font-semibold rounded-xl text-xs flex items-center justify-center gap-1.5 transition-all shrink-0"
            >
              <Receipt size={15} className="text-[#3138A0]" />
              <span>{isEditingExistingInvoice ? 'Speichern' : 'Ausstellen'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleCreateOrSaveInvoice(true)}
              disabled={!canIssue}
              className="flex-1 h-12 bg-[#3138A0] hover:bg-[#272d82] disabled:opacity-50 active:scale-98 text-white font-semibold rounded-xl text-xs transition-all shadow-xs flex items-center justify-center gap-1.5"
            >
              <Mail size={15} />
              <span>
                {isEditingExistingInvoice ? 'Speichern & Senden' : 'Ausstellen & Senden'}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
